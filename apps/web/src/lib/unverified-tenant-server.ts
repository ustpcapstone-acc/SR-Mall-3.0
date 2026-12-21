/**
 * Server only: a tenant account the mall office hasn't verified yet. The person
 * fills in the business details of "Become a tenant", uploads the documents,
 * and the office verifies the account (Tenant Monitoring).
 */
import "server-only";
import { prisma, type Prisma } from "@srmall/database";
import { systemNow } from "@/lib/clock";
import { REAPPLY_STATUSES } from "@/lib/account-roles";

/** The store's name until the tenant fills in the business details. */
export const UNNAMED_SHOP = "New shop";

const WAITING = { status: "PENDING", unitId: "PENDING_ASSIGNMENT", isOpen: false };

/** The account's store record, waiting to be verified. An old refused or past one is used again. */
export async function startUnverifiedTenant(tx: Prisma.TransactionClient | typeof prisma, userId: string) {
  const reused = await tx.tenant.updateMany({ where: { userId, status: { in: REAPPLY_STATUSES } }, data: WAITING });
  const found = await tx.tenant.findUnique({ where: { userId }, select: { id: true, status: true } });
  if (found) return { ...found, reused: reused.count > 0 };
  const made = await tx.tenant.create({
    data: { userId, shopName: UNNAMED_SHOP, category: "Other", ...WAITING, createdAt: systemNow() },
    select: { id: true, status: true },
  });
  return { ...made, reused: false };
}

/** Business details still to fill in before the account can be verified. */
export const detailsMissing = (t: { companyName: string | null; shopName: string; businessAddress: string | null; phone: string | null }) =>
  !t.companyName?.trim() || !t.shopName.trim() || t.shopName === UNNAMED_SHOP || !t.businessAddress?.trim() || !t.phone?.trim();
