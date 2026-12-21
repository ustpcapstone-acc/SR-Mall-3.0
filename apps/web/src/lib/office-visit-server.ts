/**
 * What the office recorded when a customer with an approved unit came by: one
 * row for each approved reservation. Server-only.
 */
import "server-only";
import { prisma } from "@srmall/database";
import { isMissingTable } from "@/lib/account-roles-server";
import type { BringItem, VisitItem } from "@/lib/approved-unit";

export type OfficeVisitRecord = {
  reservationId: string;
  /** The list as it was at the last save. */
  checklist: VisitItem[];
  /** For the customer, e.g. what to fix. */
  note: string | null;
  /** The first visit. Null after the office undid it. */
  visitedAt: Date | null;
  /** Everything on the list was handed in: the unit is no longer released automatically. */
  completedAt: Date | null;
  /** When the office took "complete" back: the days to become a tenant count from here. */
  restartAt: Date | null;
  recordedById: string | null;
};

/** Visits by reservation id. */
export async function getVisits(reservationIds: string[]): Promise<Map<string, OfficeVisitRecord>> {
  if (!reservationIds.length) return new Map();
  try {
    const rows = await prisma.$queryRaw<OfficeVisitRecord[]>`
      SELECT "reservationId", "checklist", "note", "visitedAt", "completedAt", "restartAt", "recordedById"
      FROM "OfficeVisit" WHERE "reservationId" = ANY(${reservationIds})`;
    return new Map(rows.map((r) => [r.reservationId, { ...r, checklist: Array.isArray(r.checklist) ? r.checklist : [] }]));
  } catch (e) {
    // Until the table is added, nobody has visited.
    if (!isMissingTable(e)) throw e;
    return new Map();
  }
}

export async function saveVisit(v: OfficeVisitRecord) {
  const at = (d: Date | null) => d?.toISOString().slice(0, 23) ?? null;
  const checklist = JSON.stringify(v.checklist);
  await prisma.$executeRaw`
    INSERT INTO "OfficeVisit" ("reservationId", "checklist", "note", "visitedAt", "completedAt", "restartAt", "recordedById", "updatedAt")
    VALUES (${v.reservationId}, ${checklist}::jsonb, ${v.note}, ${at(v.visitedAt)}::timestamp(3), ${at(v.completedAt)}::timestamp(3),
      ${at(v.restartAt)}::timestamp(3), ${v.recordedById}, NOW())
    ON CONFLICT ("reservationId") DO UPDATE SET
      "checklist" = EXCLUDED."checklist", "note" = EXCLUDED."note", "visitedAt" = EXCLUDED."visitedAt",
      "completedAt" = EXCLUDED."completedAt", "restartAt" = EXCLUDED."restartAt",
      "recordedById" = EXCLUDED."recordedById", "updatedAt" = NOW()`;
}

/**
 * What to bring, with what was handed in. A complete visit keeps the list it was
 * checked against, so adding a document later doesn't reopen it.
 */
export function visitChecklist(bring: BringItem[], visit?: OfficeVisitRecord | null): VisitItem[] {
  if (visit?.completedAt) return visit.checklist;
  const got = (visit?.checklist ?? []).filter((c) => c.received);
  return bring.map(({ id, title }) => ({
    id,
    title,
    received: got.some((c) => c.id === id || c.title.toLowerCase() === title.toLowerCase()),
  }));
}
