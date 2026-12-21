/**
 * Server only: looking up an account by email, and staff invitations
 * ("StaffInvitation", read and written with plain SQL).
 *
 * An ACCEPTED invitation marks staff who joined with their own customer
 * account: they keep their password, and go back to being a customer when the
 * job ends instead of losing the account.
 */
import { randomUUID } from "crypto";
import { sqlNow } from "@/lib/clock";
import { prisma } from "@srmall/database";
import { INVITE_DAYS, kindOfRole, type AccountFacts } from "@/lib/account-roles";

type Db = Pick<typeof prisma, "$queryRawUnsafe" | "$executeRawUnsafe">;

/** System time for SQL, so invitations end on the system's date. */
const nowSql = () => `(${sqlNow()} AT TIME ZONE 'UTC')`;

/** The invitation table isn't there yet (its migration hasn't been run). */
export function isMissingTable(e: unknown) {
  const error = e as { code?: string; meta?: { code?: string }; message?: string };
  return error?.meta?.code === "42P01" || /relation "StaffInvitation" does not exist/.test(error?.message ?? "");
}

export type FoundAccount = AccountFacts & {
  id: string;
  email: string;
  name: string | null;
  /** The tenant this account works for, if it is store staff. */
  staffTenantId: string | null;
};

/** The one account using this email, whatever its capitals. */
export async function findAccountByEmail(email: string): Promise<FoundAccount | null> {
  if (!email) return null;
  const rows = await prisma.$queryRawUnsafe<
    { id: string; email: string; name: string | null; role: string; isBlacklisted: boolean; application: string | null; staffTenantId: string | null }[]
  >(
    `SELECT u."id", u."email", u."name", u."role", u."isBlacklisted",
            t."status" AS "application", s."tenantId" AS "staffTenantId"
       FROM "User" u
       LEFT JOIN "Tenant" t ON t."userId" = u."id"
       LEFT JOIN "SpaceStaff" s ON s."userId" = u."id"
      WHERE lower(u."email") = $1
      ORDER BY (u."email" = $1) DESC
      LIMIT 1`,
    email,
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    kind: kindOfRole(row.role),
    blocked: row.isBlacklisted,
    application: row.application,
    staffTenantId: row.staffTenantId,
  };
}

// ── Staff invitations ────────────────────────────────────────────────────────

export type PendingInvitation = {
  id: string;
  userId: string;
  tenantId: string;
  leaseId: string;
  roleId: string;
  email: string;
  name: string | null;
  shopName: string;
  ownerUserId: string;
  unitId: string;
  roleName: string;
  permissions: string[];
  createdAt: Date;
  expiresAt: Date;
};

/** Invitations that can still be accepted: the space is rented and the role exists. */
export async function pendingInvitations(
  filter: { id?: string; userId?: string; tenantId?: string; leaseId?: string },
  db: Db = prisma,
) {
  const columns = { id: `i."id"`, userId: `i."userId"`, tenantId: `i."tenantId"`, leaseId: `i."leaseId"` };
  const used = (Object.keys(columns) as (keyof typeof columns)[]).filter((key) => filter[key] !== undefined);
  // Never "every invitation": a missing id must not widen the search.
  if (!used.length || used.some((key) => !filter[key])) return [];
  return db.$queryRawUnsafe<PendingInvitation[]>(
    `SELECT i."id", i."userId", i."tenantId", i."leaseId", i."roleId", i."createdAt", i."expiresAt",
            u."email", u."name",
            COALESCE(NULLIF(shop."shopName", ''), t."shopName") AS "shopName", t."userId" AS "ownerUserId",
            l."unitId", r."name" AS "roleName", r."permissions"
       FROM "StaffInvitation" i
       JOIN "User" u ON u."id" = i."userId"
       JOIN "Lease" l ON l."id" = i."leaseId" AND l."status" = 'ACTIVE' AND l."tenantId" = i."tenantId"
       JOIN "Tenant" t ON t."id" = i."tenantId"
       JOIN "SpaceRole" r ON r."id" = i."roleId" AND r."leaseId" = i."leaseId"
       LEFT JOIN "UnitShop" shop ON shop."id" = l."shopId"
      WHERE i."status" = 'PENDING' AND i."expiresAt" > ${nowSql()}
        AND ${used.map((key, n) => `${columns[key]} = $${n + 1}`).join(" AND ")}
      ORDER BY i."createdAt" DESC`,
    ...used.map((key) => filter[key]),
  );
}

/** Saves an invitation. False if one from this tenant is already waiting. */
export async function createInvitation(input: { userId: string; tenantId: string; leaseId: string; roleId: string }) {
  // An old one that ran out no longer blocks a new one.
  await prisma.$executeRawUnsafe(
    `UPDATE "StaffInvitation" SET "status" = 'CANCELLED', "decidedAt" = ${nowSql()}
      WHERE "userId" = $1 AND "tenantId" = $2 AND "status" = 'PENDING'
        AND ("expiresAt" <= ${nowSql()}
             OR NOT EXISTS (SELECT 1 FROM "Lease" l WHERE l."id" = "StaffInvitation"."leaseId" AND l."status" = 'ACTIVE'))`,
    input.userId,
    input.tenantId,
  );
  // The unique index on waiting invitations settles two sent at the same time.
  const added = await prisma.$executeRawUnsafe(
    `INSERT INTO "StaffInvitation" ("id", "userId", "tenantId", "leaseId", "roleId", "expiresAt")
     VALUES ($1, $2, $3, $4, $5, ${nowSql()} + interval '${INVITE_DAYS} days')
     ON CONFLICT DO NOTHING`,
    randomUUID(),
    input.userId,
    input.tenantId,
    input.leaseId,
    input.roleId,
  );
  return added > 0;
}

/** Closes one waiting invitation that matches every id given. */
export async function closeInvitation(
  id: string,
  status: "DECLINED" | "CANCELLED",
  owner: { userId?: string; leaseId?: string },
) {
  const [column, value] = owner.userId ? [`"userId"`, owner.userId] : [`"leaseId"`, owner.leaseId];
  if (!id || !value) return false;
  const changed = await prisma.$executeRawUnsafe(
    `UPDATE "StaffInvitation" SET "status" = $3, "decidedAt" = ${nowSql()}
      WHERE "id" = $1 AND ${column} = $2 AND "status" = 'PENDING'`,
    id,
    value,
    status,
  );
  return changed > 0;
}

/**
 * Withdraws every invitation waiting for this account, because its role changed.
 * Call it after the change is saved (a failure here must not undo that).
 */
export async function cancelInvitations(userId: string) {
  try {
    await prisma.$executeRawUnsafe(
      `UPDATE "StaffInvitation" SET "status" = 'CANCELLED', "decidedAt" = ${nowSql()}
        WHERE "userId" = $1 AND "status" = 'PENDING'`,
      userId,
    );
  } catch (e) {
    // Accepting checks the account again, so a leftover invitation can't be used.
    if (!isMissingTable(e)) console.error("[STAFF_INVITATION] couldn't cancel:", e);
  }
}

/** Which of these accounts are staff using their own customer account. */
export async function joinedAsCustomer(userIds: string[]): Promise<Set<string>> {
  if (!userIds.length) return new Set();
  try {
    const rows = await prisma.$queryRawUnsafe<{ userId: string }[]>(
      `SELECT "userId" FROM "StaffInvitation" WHERE "status" = 'ACCEPTED' AND "userId" = ANY($1::text[])`,
      userIds,
    );
    return new Set(rows.map((r) => r.userId));
  } catch (e) {
    // Without the table nobody has joined this way. Any other failure must stop
    // the caller: these accounts may not be deleted or given a new password.
    if (isMissingTable(e)) return new Set();
    throw e;
  }
}

/**
 * Staff who joined with their own account and whose job is over (removed, space
 * no longer rented, or store deleted) become customers again. Returns their ids.
 * Safe to call at any time; it never fails the caller.
 */
export async function releaseEndedStaff(userId?: string): Promise<string[]> {
  try {
    const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
      `WITH ended AS (
         UPDATE "StaffInvitation" i SET "status" = 'ENDED', "decidedAt" = ${nowSql()}
          WHERE i."status" = 'ACCEPTED' AND ($1::text IS NULL OR i."userId" = $1)
            AND NOT EXISTS (
              SELECT 1 FROM "SpaceStaff" s JOIN "Lease" l ON l."id" = s."leaseId"
               WHERE s."userId" = i."userId" AND l."status" = 'ACTIVE')
         RETURNING i."userId"
       ), removed AS (
         DELETE FROM "SpaceStaff" WHERE "userId" IN (SELECT "userId" FROM ended)
       )
       UPDATE "User" SET "role" = 'CUSTOMER', "updatedAt" = ${nowSql()}
        WHERE "id" IN (SELECT "userId" FROM ended) AND "role" = 'TENANT_STAFF'
       RETURNING "id"`,
      userId ?? null,
    );
    return rows.map((r) => r.id);
  } catch (e) {
    if (!isMissingTable(e)) console.error("[STAFF_INVITATION] couldn't release staff:", e);
    return [];
  }
}

/** Removes one staff member who joined with their own account: they stay a customer. */
export async function endCustomerStaff(userId: string) {
  await prisma.$transaction(async (tx) => {
    await tx.spaceStaff.deleteMany({ where: { userId } });
    await tx.$executeRawUnsafe(
      `UPDATE "StaffInvitation" SET "status" = 'ENDED', "decidedAt" = ${nowSql()}
        WHERE "userId" = $1 AND "status" = 'ACCEPTED'`,
      userId,
    );
    await tx.user.updateMany({ where: { id: userId, role: "TENANT_STAFF" }, data: { role: "CUSTOMER" } });
  });
}
