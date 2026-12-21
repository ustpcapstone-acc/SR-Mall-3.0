/**
 * The office's settings for approved reservations (Admin > Documents), the date
 * an approved unit is held until, and the job that releases it. Server-only.
 */
import "server-only";
import { prisma, type Prisma } from "@srmall/database";
import { CUSTOMER_ROLES, REAPPLY_STATUSES } from "@/lib/account-roles";
import { isMissingTable } from "@/lib/account-roles-server";
import { PERMIT_ITEM, REMIND_DAYS, isPermit, type BringItem } from "@/lib/approved-unit";
import { approvedUnits } from "@/lib/approved-unit-server";
import { systemEntry } from "@/lib/audit-server";
import { systemNow } from "@/lib/clock";
import { syncClock } from "@/lib/clock-server";
import { notify } from "@/lib/notify";
import { getVisits } from "@/lib/office-visit-server";
import { formatPHDate, phDayEnd, toPHDateInput } from "@/lib/ph-date";

const DAY_MS = 24 * 60 * 60 * 1000;

export type ApprovedUnitSettings = {
  /** Days to become a tenant. Null: the unit is held with no time limit. */
  days: number | null;
  /** When the limit was turned on or made shorter: older approvals count from here. */
  daysSince: Date | null;
  /** The office's own list. Null: it follows the required documents. */
  bring: BringItem[] | null;
};

export async function getApprovedUnitSettings(): Promise<ApprovedUnitSettings> {
  try {
    const [row] = await prisma.$queryRaw<ApprovedUnitSettings[]>`
      SELECT "days", "daysSince", "bring" FROM "ApprovedUnitSettings" WHERE "id" = 'singleton'`;
    return { days: row?.days ?? null, daysSince: row?.daysSince ?? null, bring: Array.isArray(row?.bring) ? row.bring : null };
  } catch (e) {
    // Until the table is added: no limit, and the list follows the required documents.
    if (!isMissingTable(e)) throw e;
    return { days: null, daysSince: null, bring: null };
  }
}

/** Null goes back to following the required documents. */
export async function saveBring(bring: BringItem[] | null) {
  const json = bring && JSON.stringify(bring);
  await prisma.$executeRaw`
    INSERT INTO "ApprovedUnitSettings" ("id", "bring", "updatedAt") VALUES ('singleton', ${json}::jsonb, NOW())
    ON CONFLICT ("id") DO UPDATE SET "bring" = EXCLUDED."bring", "updatedAt" = NOW()`;
}

export async function saveDays(days: number | null, since: Date | null) {
  const at = since?.toISOString().slice(0, 23) ?? null;
  await prisma.$executeRaw`
    INSERT INTO "ApprovedUnitSettings" ("id", "days", "daysSince", "updatedAt")
    VALUES ('singleton', ${days}::int, ${at}::timestamp(3), NOW())
    ON CONFLICT ("id") DO UPDATE SET "days" = EXCLUDED."days", "daysSince" = EXCLUDED."daysSince", "updatedAt" = NOW()`;
}

/** Recommended documents the office deleted from its examples, by title. */
export async function getDeletedExamples(): Promise<string[]> {
  try {
    const [row] = await prisma.$queryRaw<{ deletedExamples: unknown }[]>`
      SELECT "deletedExamples" FROM "ApprovedUnitSettings" WHERE "id" = 'singleton'`;
    return Array.isArray(row?.deletedExamples) ? row.deletedExamples : [];
  } catch (e) {
    if (!isMissingTable(e)) throw e;
    return [];
  }
}

export async function addDeletedExample(title: string) {
  await prisma.$executeRaw`
    INSERT INTO "ApprovedUnitSettings" ("id", "deletedExamples", "updatedAt")
    VALUES ('singleton', jsonb_build_array(${title}::text), NOW())
    ON CONFLICT ("id") DO UPDATE SET
      "deletedExamples" = (COALESCE("ApprovedUnitSettings"."deletedExamples", '[]'::jsonb) - ${title}::text) || jsonb_build_array(${title}::text),
      "updatedAt" = NOW()`;
}

/** Null brings back every example. */
export async function clearDeletedExample(title: string | null) {
  await prisma.$executeRaw`
    UPDATE "ApprovedUnitSettings"
    SET "deletedExamples" = CASE WHEN ${title}::text IS NULL THEN NULL ELSE "deletedExamples" - ${title}::text END, "updatedAt" = NOW()
    WHERE "id" = 'singleton'`;
}

/** What to bring: the office's own list, or the required documents plus the business permit. */
export async function bringList(settings: ApprovedUnitSettings): Promise<BringItem[]> {
  if (settings.bring) return settings.bring;
  const documents = await prisma.requiredDocument.findMany({
    orderBy: { createdAt: "asc" },
    select: { id: true, title: true, description: true, requirements: true },
  });
  const list = documents.map((d) => ({ ...d, description: d.description ?? "", requirements: d.requirements ?? "" }));
  return list.some((d) => isPermit(d.title)) ? list : [...list, PERMIT_ITEM];
}

type Held = { userId: string; reservationId: string; name: string; unitId: string; until: Date };

/** Approved units a customer still has to use, each with the end of its last day. Empty without a time limit. */
async function heldWithLimit(settings: ApprovedUnitSettings, userId?: string): Promise<Held[]> {
  const { days, daysSince } = settings;
  if (!days) return [];
  const slots = await prisma.areaSlot.findMany({
    where: { status: "OCCUPIED", tenant_id: userId ?? { not: null } },
    select: { tenant_id: true },
  });
  const people = await prisma.user.findMany({
    where: {
      id: { in: slots.map((s) => s.tenant_id!) },
      role: { in: CUSTOMER_ROLES },
      // An open application holds the unit: the office decides it.
      OR: [{ tenant: null }, { tenant: { status: { in: REAPPLY_STATUSES } } }],
    },
    select: { id: true, name: true, email: true, tenant: { select: { updatedAt: true } } },
  });
  const units = await approvedUnits(people.map((p) => p.id));
  const approvals = await prisma.spaceReservation.findMany({
    where: { status: "APPROVED", decidedAt: { not: null }, userId: { in: [...units.keys()] } },
    orderBy: { decidedAt: "desc" },
    select: { id: true, userId: true, unitId: true, decidedAt: true },
  });
  const visits = await getVisits(approvals.map((a) => a.id));
  return people.flatMap((p) => {
    const unitId = units.get(p.id);
    const approval = approvals.find((a) => a.userId === p.id && a.unitId === unitId);
    // Only a unit from an approved reservation is ever released.
    if (!unitId || !approval?.decidedAt) return [];
    // Every document was handed in at the office: the staff make the account.
    const visit = visits.get(approval.id);
    if (visit?.completedAt) return [];
    // A refused application starts the days again, so they can send a new one.
    const from = Math.max(
      approval.decidedAt.getTime(),
      daysSince?.getTime() ?? 0,
      p.tenant?.updatedAt.getTime() ?? 0,
      visit?.restartAt?.getTime() ?? 0,
    );
    const until = phDayEnd(toPHDateInput(new Date(from + days * DAY_MS)));
    return [{ userId: p.id, reservationId: approval.id, name: p.name || p.email, unitId, until }];
  });
}

/** The last day this customer can use their approved unit, or null without a time limit. */
export async function heldUntil(userId: string, settings?: ApprovedUnitSettings) {
  return (await heldWithLimit(settings ?? (await getApprovedUnitSettings()), userId))[0]?.until ?? null;
}

/** The last day of every approved unit with a time limit, by customer. */
export const heldLimits = async (settings: ApprovedUnitSettings) =>
  new Map((await heldWithLimit(settings)).map((h) => [h.userId, h.until]));

/** The time to use their approved unit is over, by System time, and the job hasn't released it yet. */
export async function holdEnded(userId: string) {
  const until = await heldUntil(userId);
  return !!until && until.getTime() <= systemNow().getTime();
}

/**
 * Approved units whose time is over but which the job hasn't released yet, with
 * who held them. Public pages show them as available, so the list is right on a
 * simulated date too, where the job only runs when it is asked to.
 */
export async function endedUnits(): Promise<Map<string, string>> {
  try {
    await syncClock();
    const now = systemNow().getTime();
    const held = await heldWithLimit(await getApprovedUnitSettings());
    return new Map(held.filter((h) => h.until.getTime() <= now).map((h) => [h.unitId, h.userId]));
  } catch (e) {
    console.error("[approved units] ended list failed:", e);
    return new Map();
  }
}

/** Before a customer reserves or applies: lets go of a unit whose time is over. */
export async function releaseIfEnded(userId: string) {
  if (await holdEnded(userId)) await releaseUnusedApprovedUnits(userId);
}

/** Runs with the reservation job: reminds, then releases units nobody used in time. */
export async function releaseUnusedApprovedUnits(only?: string) {
  const settings = await getApprovedUnitSettings();
  const now = systemNow().getTime();
  for (const { userId, reservationId, name, unitId, until } of await heldWithLimit(settings, only)) {
    const left = until.getTime() - now;
    const day = formatPHDate(until);
    if (left > 0) {
      if (left <= REMIND_DAYS * DAY_MS) {
        await notify("RESERVATION_EXPIRING", {
          recipients: [userId],
          title: `Unit ${unitId} is held for you until ${day}`,
          message: `Become a tenant online, or bring your documents to the mall office, by ${day}. After that, Unit ${unitId} becomes available to others.`,
          link: "/account",
          dedupeHours: (REMIND_DAYS + 1) * 24,
        });
      }
      continue;
    }
    // The office may have completed the documents since the list was read.
    if ((await getVisits([reservationId])).get(reservationId)?.completedAt) continue;
    const released = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      // They may have applied, or paid, since the list was read.
      const applied = await tx.tenant.count({ where: { userId, status: { notIn: REAPPLY_STATUSES } } });
      const rented = await tx.lease.count({ where: { unitId, status: "ACTIVE" } });
      if (applied || rented) return false;
      const { count } = await tx.areaSlot.updateMany({
        where: { unit_id: unitId, status: "OCCUPIED", tenant_id: userId },
        data: { status: "AVAILABLE", tenant_id: null },
      });
      if (!count) return false;
      await tx.auditLog.create({
        data: systemEntry({
          area: "BOOKINGS",
          action: "ENDED",
          summary: `Released Unit ${unitId}, approved for ${name}, automatically`,
          reason: `Not used within ${settings.days} days`,
        }),
      });
      return true;
    });
    if (!released) continue;
    await notify("RESERVATION_UPDATE", {
      recipients: [userId],
      title: `Unit ${unitId} is no longer held for you`,
      message: `The time to become a tenant ended on ${day}, so Unit ${unitId} is available to others again. You can reserve a unit again at any time.`,
      link: "/available-spaces",
    });
    await notify("SPACE_RESERVATION", {
      roles: ["ADMIN"],
      title: `Approved unit released: Unit ${unitId}`,
      message: `${name} did not become a tenant by ${day}. Unit ${unitId} is available again.`,
      link: "/admindashboard/bookings?tab=reservation",
    });
  }
}
