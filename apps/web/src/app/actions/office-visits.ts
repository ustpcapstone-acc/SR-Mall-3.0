"use server";

/**
 * Admin Bookings, Office visits: customers with an approved unit, whether they
 * came to the mall office, and which documents they handed in.
 */
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { prisma } from "@srmall/database";
import { CUSTOMER_ROLES, REAPPLY_STATUSES } from "@/lib/account-roles";
import { isMissingTable } from "@/lib/account-roles-server";
import { holds, requireStaffAny } from "@/lib/action-guard";
import { VISIT_NOTE_MAX, type VisitItem, type VisitStatus } from "@/lib/approved-unit";
import { approvedUnits, approvedUnitOf } from "@/lib/approved-unit-server";
import { bringList, getApprovedUnitSettings, heldLimits } from "@/lib/approved-unit-settings-server";
import { recordAudit } from "@/lib/audit-server";
import { AccessDenied } from "@/lib/auth-server";
import { systemNow } from "@/lib/clock";
import { notify } from "@/lib/notify";
import { getVisits, saveVisit, visitChecklist } from "@/lib/office-visit-server";

type Fail = { success: false; error: string };
const fail = (error: string): Fail => ({ success: false, error });
const errorOf = (e: unknown, fallback: string): Fail => {
  if (e instanceof AccessDenied) return fail(e.message);
  console.error("[OFFICE_VISITS]", e);
  return fail(isMissingTable(e) ? "This can't be saved yet: the database update for it is not done." : fallback);
};
const staffOnly = () => requireStaffAny("bookings", "tenant_monitoring");

export type OfficeVisitRow = {
  reservationId: string;
  userId: string;
  unitId: string;
  customer: { name: string; email: string; avatarUrl: string | null };
  status: VisitStatus;
  checklist: VisitItem[];
  note: string | null;
  visitedAt: string | null;
  recordedBy: string | null;
  /** The last day the unit is held, or null without a time limit. */
  until: string | null;
};

export type OfficeVisitsData = {
  rows: OfficeVisitRow[];
  /** May open Add Account on Tenant Monitoring. */
  canAddAccount: boolean;
};

const ORDER: VisitStatus[] = ["COMPLETE", "INCOMPLETE", "NOT_VISITED", "APPLIED", "TENANT", "RELEASED"];

export async function getOfficeVisitsAction(): Promise<{ success: true; data: OfficeVisitsData } | Fail> {
  try {
    const staff = await staffOnly();
    const approved = await prisma.spaceReservation.findMany({
      where: { status: "APPROVED" },
      orderBy: [{ decidedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
      select: { id: true, unitId: true, userId: true },
    });
    // The newest approval of each customer and unit.
    const seen = new Set<string>();
    const reservations = approved.filter((r) => {
      const key = `${r.userId} ${r.unitId}`;
      return !seen.has(key) && !!seen.add(key);
    });
    const userIds = [...new Set(reservations.map((r) => r.userId))];
    const settings = await getApprovedUnitSettings();
    const [units, visits, bring, limits, users] = await Promise.all([
      approvedUnits(userIds),
      getVisits(reservations.map((r) => r.id)),
      bringList(settings),
      heldLimits(settings),
      prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, name: true, email: true, avatarUrl: true, role: true, tenant: { select: { status: true } } },
      }),
    ]);
    const staffIds = [...new Set([...visits.values()].flatMap((v) => v.recordedById ?? []))];
    const recorders = await prisma.user.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true, email: true } });
    const staffNames = new Map(recorders.map((u) => [u.id, u.name || u.email]));
    const userOf = new Map(users.map((u) => [u.id, u]));

    const rows = reservations.flatMap((r): OfficeVisitRow[] => {
      const user = userOf.get(r.userId);
      if (!user) return [];
      const visit = visits.get(r.id);
      const held = units.get(r.userId) === r.unitId;
      // Old approvals nobody visited for are only history: they stay under Approved.
      if (!held && !visit?.visitedAt) return [];
      let status: VisitStatus = "NOT_VISITED";
      if (!CUSTOMER_ROLES.includes(user.role)) status = "TENANT";
      else if (!held) status = "RELEASED";
      else if (user.tenant && !REAPPLY_STATUSES.includes(user.tenant.status)) status = "APPLIED";
      else if (visit?.completedAt) status = "COMPLETE";
      else if (visit?.visitedAt) status = "INCOMPLETE";
      return [
        {
          reservationId: r.id,
          userId: r.userId,
          unitId: r.unitId,
          customer: { name: user.name || "Registered customer", email: user.email, avatarUrl: user.avatarUrl },
          status,
          checklist: visitChecklist(bring, visit),
          note: visit?.note ?? null,
          visitedAt: visit?.visitedAt?.toISOString() ?? null,
          recordedBy: (visit?.visitedAt && visit.recordedById && staffNames.get(visit.recordedById)) || null,
          until: limits.get(r.userId)?.toISOString() ?? null,
        },
      ];
    });
    // What needs work first, then whoever runs out of time first.
    rows.sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || (a.until ?? "9").localeCompare(b.until ?? "9"));
    return { success: true, data: { rows, canAddAccount: holds(staff, "tenant_monitoring") } };
  } catch (e) {
    return errorOf(e, "Couldn't load the office visits.");
  }
}

/** The approved reservation behind a visit, or why nothing can be recorded for it. */
async function openVisit(reservationId: string) {
  const reservation = await prisma.spaceReservation.findFirst({
    where: { id: String(reservationId), status: "APPROVED" },
    select: { id: true, unitId: true, userId: true },
  });
  if (!reservation) return "This reservation is no longer approved.";
  const user = await prisma.user.findUnique({ where: { id: reservation.userId }, select: { name: true, email: true, role: true } });
  if (!user) return "This customer's account was deleted.";
  if (!CUSTOMER_ROLES.includes(user.role)) return "This customer is already a tenant.";
  if ((await approvedUnitOf(reservation.userId)) !== reservation.unitId) {
    return `Unit ${reservation.unitId} is no longer held for this customer.`;
  }
  const visit = (await getVisits([reservation.id])).get(reservation.id) ?? null;
  return { ...reservation, name: user.name || user.email, visit };
}

/** Saves which documents the customer handed in. Everything ticked: complete. */
export async function saveOfficeVisitAction(reservationId: string, receivedIds: string[], note = "") {
  try {
    const staff = await staffOnly();
    const found = await openVisit(reservationId);
    if (typeof found === "string") return fail(found);
    const text = String(note ?? "").trim();
    if (text.length > VISIT_NOTE_MAX) return fail(`Keep the note to ${VISIT_NOTE_MAX} characters.`);
    const { visit, unitId, userId, name } = found;
    const ids = new Set((Array.isArray(receivedIds) ? receivedIds : []).map(String));
    const list = visitChecklist(await bringList(await getApprovedUnitSettings()), visit);
    const checklist = list.map((i) => ({ ...i, received: ids.has(i.id) }));
    const missing = checklist.filter((i) => !i.received).map((i) => i.title);
    const complete = missing.length === 0;
    const now = systemNow();
    await saveVisit({
      reservationId: found.id,
      checklist,
      note: text || null,
      visitedAt: visit?.visitedAt ?? now,
      completedAt: complete ? (visit?.completedAt ?? now) : null,
      restartAt: visit?.completedAt && !complete ? now : (visit?.restartAt ?? null),
      recordedById: staff.id,
    });
    const got = `${checklist.length - missing.length} of ${checklist.length} documents`;
    await recordAudit(staff.id, {
      area: "BOOKINGS",
      action: "RECORDED",
      targetId: found.id,
      summary: `Recorded the office visit of ${name} for Unit ${unitId}: ${complete ? "documents complete" : `${got}, missing ${missing.join(", ")}`}`,
    });
    const next = complete
      ? `Unit ${unitId} stays held for you while the staff make your account a tenant account.`
      : `Still missing for Unit ${unitId}: ${missing.join(", ")}.`;
    after(() =>
      notify("RESERVATION_UPDATE", {
        recipients: [userId],
        title: complete ? "The mall office has all your documents" : `The mall office received ${got}`,
        message: text ? `${next} Note from the office: ${text}` : next,
        link: "/account",
      }),
    );
    revalidatePath("/admindashboard/bookings");
    return { success: true as const };
  } catch (e) {
    return errorOf(e, "Couldn't save the visit. Please try again.");
  }
}

/** For a visit recorded by mistake: back to "not visited yet". */
export async function undoOfficeVisitAction(reservationId: string) {
  try {
    const staff = await staffOnly();
    const found = await openVisit(reservationId);
    if (typeof found === "string") return fail(found);
    if (!found.visit?.visitedAt) return fail("There's no visit to undo.");
    await saveVisit({
      reservationId: found.id,
      checklist: [],
      note: null,
      visitedAt: null,
      completedAt: null,
      restartAt: found.visit.completedAt ? systemNow() : found.visit.restartAt,
      recordedById: staff.id,
    });
    await recordAudit(staff.id, {
      area: "BOOKINGS",
      action: "CANCELLED",
      targetId: found.id,
      summary: `Undid the office visit of ${found.name} for Unit ${found.unitId}`,
    });
    revalidatePath("/admindashboard/bookings");
    return { success: true as const };
  } catch (e) {
    return errorOf(e, "Couldn't undo the visit. Please try again.");
  }
}

/** Tenant Monitoring opens Add Account with this customer's email. */
export async function getAccountEmailAction(userId: string) {
  try {
    await requireStaffAny("tenant_monitoring");
    const user = await prisma.user.findFirst({
      where: { id: String(userId), role: { in: CUSTOMER_ROLES } },
      select: { email: true },
    });
    return user ? { success: true as const, email: user.email } : fail("This customer is already a tenant, or the account was deleted.");
  } catch (e) {
    return errorOf(e, "Couldn't find the customer.");
  }
}
