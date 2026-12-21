"use server";

import { prisma } from "@srmall/database";
import { requireStaffAny } from "@/lib/action-guard";
import { formatPHDate } from "@/lib/ph-date";

/** A space reservation or event booking that was decided, or ran out of time. */
export type DecidedBooking = {
  id: string;
  /** "Unit FS3", or the event's name. */
  title: string;
  /** When it was reserved, or when the event is. */
  detail: string;
  status: "APPROVED" | "REJECTED" | "EXPIRED";
  customer: { name: string; email: string; avatarUrl: string | null };
  comment: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
};

const customerOf = (u?: { name: string | null; email: string; avatarUrl: string | null } | null) => ({
  name: u?.name || "Registered customer",
  email: u?.email || "No email available",
  avatarUrl: u?.avatarUrl ?? null,
});
const PERSON = { name: true, email: true, avatarUrl: true } as const;

/** Admin Bookings, Space Reservations: the decided ones, newest decision first. */
export async function getDecidedReservationsAction() {
  try {
    await requireStaffAny("bookings", "spaces");
    const rows = await prisma.spaceReservation.findMany({
      where: { status: { in: ["APPROVED", "REJECTED", "EXPIRED"] } },
      orderBy: [{ decidedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
      select: { id: true, unitId: true, userId: true, status: true, adminComment: true, decidedById: true, decidedAt: true, createdAt: true },
    });
    const ids = [...new Set(rows.flatMap((r) => [r.userId, r.decidedById ?? ""]).filter(Boolean))];
    const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, ...PERSON } });
    const userOf = new Map(users.map((u) => [u.id, u]));
    const data: DecidedBooking[] = rows.map((r) => {
      const staff = r.decidedById ? userOf.get(r.decidedById) : null;
      return {
        id: r.id,
        title: `Unit ${r.unitId}`,
        detail: `Reserved ${formatPHDate(r.createdAt)}`,
        status: r.status as DecidedBooking["status"],
        customer: customerOf(userOf.get(r.userId)),
        comment: r.adminComment,
        decidedBy: staff ? staff.name || staff.email : null,
        decidedAt: r.decidedAt?.toISOString() ?? null,
      };
    });
    return { success: true as const, data };
  } catch (error) {
    console.error("[RESERVATION_HISTORY]", error);
    return { success: false as const, error: "Couldn't load the past reservations." };
  }
}

/**
 * Admin Bookings, Event Bookings: the decided ones, newest first. Who decided,
 * when and why come from the audit log; events decided before it existed have none.
 */
export async function getDecidedEventsAction() {
  try {
    await requireStaffAny("bookings");
    const rows = await prisma.eventInquiry.findMany({
      where: { status: { in: ["ACCEPTED", "REJECTED"] } },
      select: { id: true, eventType: true, eventName: true, eventDate: true, eventTime: true, status: true, updatedAt: true, user: { select: PERSON } },
    });
    const entries = await prisma.auditLog.findMany({
      where: { area: "BOOKINGS", action: { in: ["APPROVED", "REJECTED"] }, targetId: { in: rows.map((r) => r.id) } },
      orderBy: { createdAt: "asc" },
      select: { targetId: true, action: true, actorName: true, actorEmail: true, actorRole: true, reason: true, createdAt: true },
    });
    // Oldest first, so the latest decision is the one kept.
    const entryOf = new Map(entries.map((e) => [`${e.targetId} ${e.action}`, e]));
    const data = rows
      .map((r) => {
        const status = r.status === "ACCEPTED" ? ("APPROVED" as const) : ("REJECTED" as const);
        const entry = entryOf.get(`${r.id} ${status}`);
        const bySystem = entry?.actorRole === "System";
        const booking: DecidedBooking = {
          id: r.id,
          title: r.eventName || r.eventType,
          detail: `${formatPHDate(r.eventDate)}, ${r.eventTime}`,
          status: bySystem && status === "REJECTED" ? "EXPIRED" : status,
          customer: customerOf(r.user),
          comment: bySystem ? null : (entry?.reason ?? null),
          decidedBy: entry && !bySystem ? entry.actorName || entry.actorEmail : null,
          decidedAt: entry?.createdAt.toISOString() ?? null,
        };
        return { booking, at: (entry?.createdAt ?? r.updatedAt).getTime() };
      })
      .sort((a, b) => b.at - a.at)
      .map((x) => x.booking);
    return { success: true as const, data };
  } catch (error) {
    console.error("[EVENT_HISTORY]", error);
    return { success: false as const, error: "Couldn't load the past event bookings." };
  }
}
