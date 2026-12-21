/**
 * The unit a person was given when the office approved their space reservation.
 * It stays under their account (AreaSlot OCCUPIED, tenant_id = the user) until
 * they become a tenant, then turns into a rent request that only waits for the
 * first payment. Server-only.
 */
import "server-only";
import { prisma, type Prisma } from "@srmall/database";
import { systemNow } from "@/lib/clock";

type Db = Prisma.TransactionClient | typeof prisma;

/** Units approved for these accounts and not rented yet, by user id. */
export async function approvedUnits(userIds: string[], db: Db = prisma): Promise<Map<string, string>> {
  const units = new Map<string, string>();
  if (!userIds.length) return units;
  const slots = await db.areaSlot.findMany({
    where: { status: "OCCUPIED", tenant_id: { in: userIds } },
    orderBy: { updatedAt: "desc" },
    select: { unit_id: true, tenant_id: true },
  });
  if (!slots.length) return units;
  const leases = await db.lease.findMany({
    where: { status: "ACTIVE", unitId: { in: slots.map((s) => s.unit_id) } },
    select: { unitId: true },
  });
  const rented = new Set(leases.map((l) => l.unitId));
  for (const s of slots) {
    if (s.tenant_id && !rented.has(s.unit_id) && !units.has(s.tenant_id)) units.set(s.tenant_id, s.unit_id);
  }
  return units;
}

export const approvedUnitOf = async (userId: string, db: Db = prisma) =>
  (await approvedUnits([userId], db)).get(userId) ?? null;

/** Asks to rent the approved unit for its new tenant, once. The office approves it after the first payment. */
export async function requestApprovedUnit(
  tx: Prisma.TransactionClient,
  tenantId: string,
  userId: string,
  note = "From the approved reservation. The unit is held for this tenant.",
) {
  const unitId = await approvedUnitOf(userId, tx);
  if (!unitId) return null;
  const waiting = await tx.rentRequest.count({ where: { tenantId, unitId, status: "PENDING" } });
  if (!waiting) {
    await tx.rentRequest.create({
      data: { tenantId, unitId, months: 12, note, createdAt: systemNow() },
    });
  }
  return unitId;
}

/**
 * The unit staff chose while verifying or registering a tenant: held for them
 * like an approved reservation, with a rent request that waits for the first
 * payment. Only the lease made from it gives the tenant a shop in the unit.
 */
export async function giveChosenUnit(tx: Prisma.TransactionClient, tenantId: string, userId: string, unitId: string) {
  const claimed = await tx.areaSlot.updateMany({
    where: { unit_id: unitId, OR: [{ status: "AVAILABLE" }, { status: "OCCUPIED", tenant_id: userId }] },
    data: { status: "OCCUPIED", tenant_id: userId },
  });
  if (!claimed.count) throw new Error(`Unit ${unitId} is not available any more. Choose another unit.`);
  return requestApprovedUnit(tx, tenantId, userId, "Chosen by the mall office. The unit is held for this tenant.");
}

/** Puts the approved unit back on the list when its rent request is refused or cancelled. */
export async function releaseApprovedUnit(tx: Prisma.TransactionClient, tenantId: string, userId: string, unitId: string) {
  if ((await approvedUnitOf(userId, tx)) !== unitId) return false;
  await tx.areaSlot.updateMany({
    where: { unit_id: unitId, status: "OCCUPIED", tenant_id: userId },
    data: { status: "AVAILABLE", tenant_id: null },
  });
  await tx.tenant.updateMany({ where: { id: tenantId, unitId }, data: { unitId: "PENDING_ASSIGNMENT" } });
  return true;
}
