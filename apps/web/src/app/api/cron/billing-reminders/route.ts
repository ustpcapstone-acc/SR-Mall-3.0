import { NextResponse } from "next/server";
import { skipDuplicateCron } from "@/lib/cron-guard";
import { runJob, skipWhileSimulated } from "@/lib/clock-server";
import { prisma } from "@srmall/database";
import { sendMallEmail } from "@/lib/mall-email";
import { signalChat } from "@/lib/chat-signal";
import { peso } from "@/lib/leasing";
import { formatPHDate } from "@/lib/ph-date";
import { notify, resolveChannels } from "@/lib/notify";
import { systemNow } from "@/lib/clock";

async function handle(req: Request) {
  const skip = skipDuplicateCron(req);
  if (skip) return skip;
  // Sends messages and email, so (like the lease job) only Vercel's scheduler or
  // anyone holding CRON_SECRET may run it once that variable is set.
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  try {
    const today = systemNow();
    today.setHours(0, 0, 0, 0); // Normalize to midnight

    // Fetch all pending invoices
    const pendingInvoices = await prisma.invoice.findMany({
      where: {
        status: "PENDING",
        // Rent bills are covered by the lease reminders (lease-expiries job).
        periodStart: null,
        // Former tenants aren't chased by the daily reminders.
        tenant: { status: "ACTIVE" },
      },
      include: {
        tenant: {
          include: {
            user: true,
          },
        },
      },
    });

    let emailsSent = 0;
    let chatsSent = 0;
    let notificationsSent = 0;

    for (const invoice of pendingInvoices) {
      if (!invoice.tenant?.user) continue;

      const dueDate = new Date(invoice.dueDate);
      dueDate.setHours(0, 0, 0, 0); // Normalize

      const diffTime = dueDate.getTime() - today.getTime();
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

      // Determine what kind of reminder to send
      let reminderType = "";
      let emailSubject = "";
      let messageContent = "";

      if (diffDays === 10 || diffDays === 5 || diffDays === 3 || diffDays === 1) {
        reminderType = `REMINDER_${diffDays}_DAYS`;
        emailSubject = `Your bill is due in ${diffDays} day${diffDays > 1 ? "s" : ""}`;
        messageContent = `Hello ${invoice.tenant.user.name || "Sir/Ma'am"}, please don't forget your balance of ${peso(invoice.amount)} for ${invoice.month}. It is due on ${formatPHDate(invoice.dueDate)}.`;
      } else if (diffDays === -1) {
        reminderType = "OVERDUE_WARNING";
        emailSubject = "Your payment is overdue";
        messageContent = `Hello ${invoice.tenant.user.name || "Sir/Ma'am"}, your payment of ${peso(invoice.amount)} for ${invoice.month} is 1 day late. Please settle your balance as soon as you can.`;
      } else {
        // Not a target day, skip
        continue;
      }

      const tenantId = invoice.tenant.user.id;
      const tenantEmail = invoice.tenant.user.email;
      const isOverdue = diffDays < 0;

      // 1. In-App Notification, governed by the tenant's own preferences.
      //    Overdue uses the OVERDUE_RENT_PAYMENTS alert so the
      //    "Fiscal Delinquency Tracking" toggle actually applies to it.
      await notify(isOverdue ? "OVERDUE_RENT_PAYMENTS" : "BILLING_REMINDER", {
        recipients: [tenantId],
        unitId: invoice.unitId ?? invoice.tenant.unitId,
        title: isOverdue ? "Overdue Warning" : "Billing Reminder",
        message: messageContent,
        link: "/tenantdashboard/payments",
        email: false, // the bespoke email below is still sent, but gated below
      });
      notificationsSent++;

      // 2. Send Automated Chat via Messenger Hub
      try {
        let admin = await prisma.user.findFirst({ where: { role: "ADMIN" } });
        if (admin) {
          let conversation = await prisma.conversation.findFirst({
            where: {
              type: "ADMIN",
              userId: tenantId,
            },
          });

          if (!conversation) {
            conversation = await prisma.conversation.create({
              data: {
                type: "ADMIN",
                userId: tenantId,
                targetId: admin.id,
              },
            });
          }

          const message = await prisma.message.create({
            data: {
              content: messageContent,
              conversationId: conversation.id,
              senderId: admin.id,
            },
          });
          await signalChat({ id: message.id, conversationId: message.conversationId });
          chatsSent++;
        }
      } catch (err) {
        console.error("Failed to send automated chat:", err);
      }

      // 3. Send Gmail, only for tenants who chose the EMAIL channel
      const prefs = await resolveChannels(
        isOverdue ? "OVERDUE_RENT_PAYMENTS" : "BILLING_REMINDER",
        [tenantId],
      );
      const wantsEmail =
        prefs[tenantId]?.enabled &&
        prefs[tenantId]?.channels.includes("EMAIL");

      if (tenantEmail && wantsEmail) {
        try {
          await sendMallEmail(tenantEmail, emailSubject, {
            eyebrow: isOverdue ? "Overdue bill" : "Bill reminder",
            title: isOverdue ? "Your payment is overdue" : `Your bill is due in ${diffDays} day${diffDays > 1 ? "s" : ""}`,
            message: messageContent,
            details: [
              ["Bill", invoice.invoiceNumber],
              ["Amount due", peso(invoice.amount)],
              ["Due date", formatPHDate(invoice.dueDate)],
            ],
            link: "/tenantdashboard/payments",
            ctaLabel: "View my bill",
          });
          emailsSent++;
        } catch (err) {
          console.error("Failed to send Gmail reminder:", err);
        }
      }
    }

    // 💰 One daily rollup for admins instead of one ping per overdue tenant
    try {
      const overdueCount = await prisma.invoice.count({
        where: {
          status: { notIn: ["PAID", "VOID"] },
          dueDate: { lt: today },
          tenant: { status: "ACTIVE" },
        },
      });

      if (overdueCount > 0) {
        await notify("OVERDUE_RENT_PAYMENTS", {
          roles: ["ADMIN"],
          title: "Daily Overdue Rent Rollup",
          message: `${overdueCount} invoice${
            overdueCount === 1 ? " is" : "s are"
          } past their due date. Open Tenant Monitoring to chase payments.`,
          link: "/admindashboard/tenant-monitoring",
          dedupeHours: 20,
        });
      }
    } catch (err) {
      console.error("Failed to send overdue rollup:", err);
    }

    return NextResponse.json({
      success: true,
      message: "Automated billing reminders processed successfully.",
      stats: { notificationsSent, chatsSent, emailsSent },
    });
  } catch (error) {
    console.error("Cron Error:", error);
    return NextResponse.json(
      { success: false, error: "Internal Server Error" },
      { status: 500 }
    );
  }
}

// On the system clock; while it is simulated the job's emails are held (lib/clock-server).
export async function GET(req: Request) {
  const waiting = await skipWhileSimulated(req);
  if (waiting) return waiting;
  return runJob(() => handle(req));
}
