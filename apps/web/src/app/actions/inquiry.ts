"use server";

import { systemNow, systemTime } from "@/lib/clock";
import { syncClock } from "@/lib/clock-server";
import { auditChanges, auditFacts } from "@/lib/audit";
import { auditEntry, audited, systemEntry } from "@/lib/audit-server";
import { formatPHDate } from "@/lib/ph-date";
import { requireSelf, requireStaffAny } from "@/lib/action-guard";
import { prisma } from "@srmall/database";
import { safeUserSelect } from "@/lib/user-select";
import { signalChat } from "@/lib/chat-signal";
import { revalidatePath } from "next/cache";
import { cleanCategory } from "@/lib/shop-categories";

export async function submitInquiryAction(data: {
  userId: string;
  eventType: string;
  eventDate: Date;
  eventTime: string;
  message?: string;
  imageUrl?: string;
  storageKey?: string;
}) {
  try {
    await requireSelf(data.userId);
    const inquiry = await prisma.eventInquiry.create({
      data: {
        userId: data.userId,
        eventType: cleanCategory(data.eventType, "Others"),
        eventDate: data.eventDate,
        eventTime: data.eventTime,
        message: data.message,
        imageUrl: data.imageUrl,
        storageKey: data.storageKey,
        status: "PENDING",
        createdAt: systemNow(), // The 72 hours to review count from here.
      },
    });

    const user = await prisma.user.findUnique({
      where: { id: data.userId },
    });

    if (user && user.email) {
      try {
        const { sendMessage } = await import("./chat");
        await sendMessage({
          userId: user.email,
          recipientType: "admin",
          content: `I have submitted a new Event Inquiry for: ${data.eventType} on ${new Date(data.eventDate).toLocaleDateString()} at ${data.eventTime}.`,
        });
      } catch (err) {
        console.error("Failed to send notification message for inquiry:", err);
      }
    }

    // ⚡ New inquiry → every admin, routed through notify() so each admin's
    // own alert preferences (and in-app / email channels) are honoured.
    const { notify } = await import("@/lib/notify");
    await notify("NEW_BOOKING_INQUIRY", {
      title: "Strategic Project Inquiry",
      message: `New inquiry: ${data.eventType} planned for ${new Date(
        data.eventDate,
      ).toLocaleDateString()} at ${data.eventTime}.${
        data.message ? ` Message: ${data.message}` : ""
      }`,
      link: "/admindashboard/bookings?tab=event",
    });

    // Bell notice for the person who submitted it (the email below is the bespoke one).
    await notify("EVENT_INQUIRY_UPDATE", {
      recipients: [data.userId],
      title: `Event inquiry received · ${data.eventType}`,
      message: `We got your inquiry for ${new Date(data.eventDate).toLocaleDateString()} at ${data.eventTime}. The events team replies within 12–24 hours.`,
      link: "/?chat=open&recipient=admin",
      email: false,
    });

    // Transactional confirmation to the person who submitted the inquiry
    if (user && user.email) {
      try {
        const { sendMallEmail } = await import("@/lib/mall-email");
        await sendMallEmail(user.email, "We received your event inquiry", {
          eyebrow: "Event inquiry",
          title: "We received your inquiry",
          message: `Hello ${user.name || "there"}, the events team will review it and reply within 12 to 24 hours.`,
          details: [
            ["Event", data.eventType],
            ["Date", formatPHDate(data.eventDate)],
            ["Time", data.eventTime],
          ],
          link: "/?chat=open&recipient=admin",
          ctaLabel: "Message the mall office",
        });
      } catch (err) {
        console.error("Failed to send User Gmail notification for inquiry:", err);
      }
    }

    revalidatePath("/admindashboard/requests");
    revalidatePath("/");
    return { success: true, data: inquiry };
  } catch (error) {
    console.error("Failed to submit inquiry:", error);
    return { success: false, error: "Failed to submit inquiry" };
  }
}

export async function getInquiriesAction() {
  try {
    await requireStaffAny("bookings");
    // Expiry sweeps run in the background after this response (throttled),
    // so the admin never waits on auto-reject writes and emails.
    const { scheduleSweeps } = await import("@/lib/sweeps");
    scheduleSweeps();

    const inquiries = await prisma.eventInquiry.findMany({
      include: {
        user: { select: safeUserSelect },
      },
      orderBy: {
        createdAt: "desc",
      },
    });
    return { success: true, data: inquiries };
  } catch (error) {
    console.error("Failed to get inquiries:", error);
    return { success: false, data: [] };
  }
}

export async function updateInquiryStatusAction(
  id: string,
  status: "ACCEPTED" | "REJECTED",
  feedback?: string,
) {
  try {
    const staff = await requireStaffAny("bookings");
    const before = await prisma.eventInquiry.findUnique({
      where: { id },
      select: { status: true, eventType: true, eventName: true, eventDate: true, user: { select: { name: true, email: true } } },
    });
    // The 72 hour job rejects first and records it as the system, so nothing changes here for it.
    const entry =
      before && before.status !== status
        ? await auditEntry(staff.id, {
            area: "BOOKINGS",
            action: status === "ACCEPTED" ? "APPROVED" : "REJECTED",
            targetId: id,
            summary: `${status === "ACCEPTED" ? "Approved" : "Rejected"} the event booking "${before.eventName || before.eventType}" of ${before.user?.name || before.user?.email || "a customer"}`,
            changes: auditFacts("after", [["Event date", formatPHDate(before.eventDate)]]),
            reason: feedback?.trim(),
          })
        : null;
    const [inquiry] = await prisma.$transaction([
      prisma.eventInquiry.update({
        where: { id },
        data: { status },
        include: { user: { select: safeUserSelect } },
      }),
      ...(entry ? [prisma.auditLog.create({ data: entry })] : []),
    ]);

    // Create a message from Admin to User. With no admin account the chat message
    // is skipped; the notice and email below still go out.
    const admin = await prisma.user.findFirst({ where: { role: "ADMIN" } });

    if (admin && inquiry.user) {
      let conversation = await prisma.conversation.findFirst({
        where: {
          type: "ADMIN",
          userId: inquiry.user.id,
        },
      });

      if (!conversation) {
        conversation = await prisma.conversation.create({
          data: {
            type: "ADMIN",
            userId: inquiry.user.id,
            targetId: admin.id,
          },
        });
      }

      const messageContent = `[Inquiry Status: ${status}] Your event: ${inquiry.eventType} on ${new Date(inquiry.eventDate).toLocaleDateString()} at ${inquiry.eventTime}. \n\n${feedback ? `Feedback from Admin: ${feedback}` : ""}`;

      const message = await prisma.message.create({
        data: {
          content: messageContent,
          conversationId: conversation.id,
          senderId: admin.id,
        },
      });
      await signalChat({ id: message.id, conversationId: message.conversationId });
    }

    // Bell notice for the customer (approved / declined / expired after 72h).
    if (inquiry.user) {
      const { notify } = await import("@/lib/notify");
      const when = new Date(inquiry.eventDate).toLocaleDateString();
      const expired = feedback === AUTO_REJECT_REASON;
      await notify("EVENT_INQUIRY_UPDATE", {
        recipients: [inquiry.user.id],
        title:
          status === "ACCEPTED"
            ? `Event inquiry approved ✅ · ${inquiry.eventType}`
            : expired
              ? `Event inquiry expired · ${inquiry.eventType}`
              : `Event inquiry declined · ${inquiry.eventType}`,
        message:
          status === "ACCEPTED"
            ? `Your ${inquiry.eventType} on ${when} was approved. Our team will contact you to finalize the details.`
            : expired
              ? `Your ${inquiry.eventType} inquiry for ${when} wasn't reviewed within 3 days and was closed. You're welcome to submit a new one.`
              : `Your ${inquiry.eventType} inquiry for ${when} was declined.${feedback ? ` Admin note: ${feedback}` : ""}`,
        link: "/?chat=open&recipient=admin",
        email: false,
      });
    }

    // Gmail Notification to User about Approval/Rejection
    if (inquiry.user && inquiry.user.email) {
      try {
        const { sendMallEmail } = await import("@/lib/mall-email");
        
        const approved = status === "ACCEPTED";
        await sendMallEmail(inquiry.user.email, `Your event booking was ${approved ? "approved" : "declined"}`, {
          eyebrow: "Event booking",
          title: `Your event booking was ${approved ? "approved" : "declined"}`,
          message: approved
            ? "The mall office will contact you to arrange the details."
            : "If you have questions about this decision, send the mall office a message.",
          details: [
            ["Event", inquiry.eventType],
            ["Date", formatPHDate(inquiry.eventDate)],
            ["Time", inquiry.eventTime],
          ],
          note: { label: "Note from the mall office", text: feedback },
          link: "/?chat=open&recipient=admin",
          ctaLabel: "Open the conversation",
        });
      } catch (err) {
        console.error("Failed to send status update email:", err);
      }
    }

    revalidatePath("/admin/inquiry");
    return { success: true, data: inquiry };
  } catch (error) {
    console.error("Failed to update inquiry status:", error);
    return { success: false, error: "Failed to update inquiry" };
  }
}

/**
 * Auto-reject rule: an Event Booking that is still PENDING 72 hours (3 days)
 * after submission is rejected automatically.
 *
 * - The countdown uses the submission timestamp (`createdAt`), so eligibility
 *   is `createdAt <= now - 72h`, a record is never rejected before 72h.
 * - Only `PENDING` rows are touched; Approved / Rejected / Cancelled /
 *   completed records are never affected.
 * - The flip is guarded with `updateMany({ status: "PENDING" })`, so a record
 *   an admin decided on between the scan and the write is left alone.
 * - Rejection goes through the existing `updateInquiryStatusAction`, which is
 *   the same path the admin button uses: same message thread + same email.
 * - Once rejected the status stays REJECTED unless an admin changes it
 *   through the existing authorised action.
 */
const AUTO_REJECT_REASON =
  "This booking was automatically rejected because it remained pending for more than 72 hours (3 days) without a review.";

export async function processExpiredEventBookingsAction() {
  try {
    const cutoff = new Date(systemTime() - 72 * 60 * 60 * 1000);

    const expired = await prisma.eventInquiry.findMany({
      where: { status: "PENDING", createdAt: { lte: cutoff } },
      select: { id: true },
    });

    let rejected = 0;
    for (const { id } of expired) {
      const flipped = await prisma.eventInquiry.updateMany({
        where: { id, status: "PENDING" },
        data: { status: "REJECTED" },
      });
      if (flipped.count === 0) continue; // already decided by an admin
      await prisma.auditLog.create({
        data: systemEntry({
          area: "BOOKINGS",
          action: "REJECTED",
          targetId: id,
          summary: "Rejected an event booking automatically",
          reason: AUTO_REJECT_REASON,
        }),
      });

      // Existing rejection flow: message thread + email, no new UI.
      await updateInquiryStatusAction(id, "REJECTED", AUTO_REJECT_REASON);
      rejected++;
    }

    if (rejected > 0) {
      console.log(
        `[AUTO-REJECT] ${rejected} event booking(s) rejected after 72h.`,
      );
    }
    return { success: true, rejected, scanned: expired.length };
  } catch (error) {
    console.error("Failed to auto-reject expired event bookings:", error);
    return { success: false, rejected: 0, scanned: 0 };
  }
}

/**
 * Start of today in Philippine time (UTC+8), as a UTC instant. An event stays
 * "upcoming" through the whole of its event day, then drops off the site.
 */
function startOfTodayPH() {
  const PH_OFFSET_MS = 8 * 60 * 60 * 1000;
  const ph = new Date(systemTime() + PH_OFFSET_MS);
  return new Date(Date.UTC(ph.getUTCFullYear(), ph.getUTCMonth(), ph.getUTCDate()) - PH_OFFSET_MS);
}

/** Public "Upcoming Events" slider: approved, has an image, and not over yet. */
export async function getApprovedEventsWithImagesAction() {
  try {
    await syncClock();
    const events = await prisma.eventInquiry.findMany({
      where: {
        status: "ACCEPTED",
        imageUrl: { not: null },
        eventDate: { gte: startOfTodayPH() },
      },
      orderBy: {
        eventDate: "asc",
      },
    });
    return { success: true, data: events };
  } catch (error) {
    console.error("Failed to get approved events:", error);
    return { success: false, data: [] };
  }
}

/**
 * Bookings → Upcoming Events: every approved event, with or without an image (so one can be
 * uploaded), split into upcoming (shown publicly) and past (hidden).
 */
export async function getAdminEventsAction() {
  try {
    await requireStaffAny("bookings", "cms");
    const cutoff = startOfTodayPH();
    const events = await prisma.eventInquiry.findMany({
      where: { status: "ACCEPTED" },
      orderBy: { eventDate: "asc" },
    });
    return {
      success: true,
      data: events.map((ev) => ({
        ...ev,
        isPast: new Date(ev.eventDate) < cutoff,
        // Shown on the public page only when upcoming and it has an image.
        isPublic: new Date(ev.eventDate) >= cutoff && !!ev.imageUrl,
      })),
    };
  } catch (error) {
    console.error("Failed to get admin events:", error);
    return { success: false, data: [] };
  }
}

export async function updateInquiryImageAction(
  id: string,
  imageUrl: string,
  storageKey?: string,
) {
  try {
    const staff = await requireStaffAny("bookings", "cms");
    const before = await prisma.eventInquiry.findUnique({ where: { id }, select: { eventName: true, eventType: true } });
    const inquiry = await audited(
      staff.id,
      { area: "BOOKINGS", action: "CHANGED", targetId: id, summary: `Changed the picture of the event "${before?.eventName || before?.eventType || "Untitled"}"` },
      prisma.eventInquiry.update({ where: { id }, data: { imageUrl, storageKey } }),
    );
    
    revalidatePath("/");
    return { success: true, data: inquiry };
  } catch (error) {
    console.error("Failed to update inquiry image:", error);
    return { success: false, error: "Failed to update inquiry image" };
  }
}

export async function updateEventInfoAction(
  id: string,
  data: {
    fbAccount?: string;
    contactNumber?: string;
    eventName?: string;
    eventType?: string;
    eventDate?: string | Date;
    eventTime?: string;
    message?: string;
  },
) {
  try {
    const staff = await requireStaffAny("bookings", "cms");
    const patch: Record<string, any> = {};
    if (data.fbAccount !== undefined) patch.fbAccount = data.fbAccount;
    if (data.contactNumber !== undefined) patch.contactNumber = data.contactNumber;
    if (data.eventName !== undefined) patch.eventName = data.eventName;
    if (data.eventType !== undefined) patch.eventType = cleanCategory(data.eventType, "Others");
    if (data.eventTime !== undefined) patch.eventTime = data.eventTime;
    if (data.message !== undefined) patch.message = data.message;
    if (data.eventDate !== undefined) {
      const nextDate = new Date(data.eventDate);
      if (Number.isNaN(nextDate.getTime())) {
        return { success: false, error: "Please pick a valid event date" };
      }
      patch.eventDate = nextDate;
    }

    const before = await prisma.eventInquiry.findUniqueOrThrow({ where: { id } });
    const day = (value: unknown) => (value ? formatPHDate(value as Date) : null);
    const changes = auditChanges(
      (
        [
          ["Event name", "eventName"],
          ["Event type", "eventType"],
          ["Event time", "eventTime"],
          ["Message", "message"],
          ["FB account", "fbAccount"],
          ["Contact number", "contactNumber"],
        ] as const
      )
        .filter(([, key]) => key in patch)
        .map(([label, key]): [string, string | null, string | null] => [label, before[key] ?? null, patch[key] ?? null])
        .concat("eventDate" in patch ? [["Event date", day(before.eventDate), day(patch.eventDate)]] : []),
    );
    const save = prisma.eventInquiry.update({ where: { id }, data: patch });
    const inquiry = changes.length
      ? await audited(
          staff.id,
          { area: "BOOKINGS", action: "CHANGED", targetId: id, summary: `Changed the event "${before.eventName || before.eventType}"`, changes },
          save,
        )
      : await save;

    revalidatePath("/");
    revalidatePath("/admindashboard/bookings");
    return { success: true, data: inquiry };
  } catch (error) {
    console.error("Failed to update event info:", error);
    return { success: false, error: "Failed to update event info" };
  }
}

export async function deleteInquiryAction(id: string) {
  try {
    const staff = await requireStaffAny("bookings", "cms");
    const inquiry = await prisma.eventInquiry.findUnique({ where: { id }, include: { user: { select: { name: true, email: true } } } });
    if (inquiry && inquiry.storageKey) {
      try {
        const { destroyFile } = await import("@/lib/upload-server");
        // The key was saved from the customer's browser: event images only.
        await destroyFile(inquiry.storageKey, ["inquiries"]);
      } catch (err) {
        console.error("Failed to delete image from storage:", err);
      }
    }

    const entry = await auditEntry(staff.id, {
      area: "BOOKINGS",
      action: "DELETED",
      targetId: id,
      summary: `Deleted the event booking "${inquiry?.eventName || inquiry?.eventType || "Untitled"}" of ${inquiry?.user?.name || inquiry?.user?.email || "a customer"}`,
      changes: inquiry
        ? auditFacts("before", [
            ["Event date", formatPHDate(inquiry.eventDate)],
            ["Status", inquiry.status],
          ])
        : [],
    });
    await prisma.$transaction([prisma.eventInquiry.delete({ where: { id } }), prisma.auditLog.create({ data: entry })]);
    
    revalidatePath("/admin/inquiry");
    revalidatePath("/admindashboard/bookings");
    revalidatePath("/");
    return { success: true };
  } catch (error) {
    console.error("Failed to delete inquiry:", error);
    return { success: false, error: "Failed to delete inquiry" };
  }
}
