/** Server-only: writes the activity log of a rented space (lib/space-log). */
import { prisma } from "@srmall/database";
import { currentAccount, loadAccount, type Account } from "@/lib/auth-server";
import { resolveWorkspace } from "@/lib/workspace-server";
import type { AuditAction, AuditChange } from "@/lib/audit";
import type { SpaceLogSection } from "@/lib/space-log";

type Entry = {
  section: SpaceLogSection;
  action: AuditAction;
  summary: string;
  changes?: AuditChange[];
  reason?: string | null;
  /** The space it was done for, when known. */
  leaseId?: string | null;
  /** Or the shop it was done for (shopId null is the tenant's main shop). */
  shop?: { tenantId: string; shopId: string | null };
};

/**
 * The space an entry belongs to. Staff only ever work in one, so theirs is
 * always that one, whatever they touched.
 */
async function spaceOf(account: Account, e: Entry): Promise<string | null> {
  if (account.tenantStaff) return account.tenantStaff.leaseId;
  if (e.leaseId) return e.leaseId;
  const tenant = await prisma.tenant.findUnique({ where: { userId: account.id }, select: { id: true } });
  const current = tenant ? (await resolveWorkspace(tenant.id)).lease : null;
  // Two spaces can share a shop: the one being viewed comes first.
  if (!e.shop || (current && current.shopId === e.shop.shopId)) return current?.id ?? null;
  const lease = await prisma.lease.findFirst({
    where: { tenantId: e.shop.tenantId, shopId: e.shop.shopId, status: "ACTIVE" },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  return lease?.id ?? current?.id ?? null;
}

async function write(account: Account, e: Entry) {
  const [leaseId, user] = await Promise.all([
    spaceOf(account, e),
    prisma.user.findUnique({ where: { id: account.id }, select: { name: true, email: true } }),
  ]);
  if (!leaseId) return;
  await prisma.auditLog.create({
    data: {
      actorId: account.id,
      actorName: user?.name || user?.email || null,
      actorEmail: user?.email ?? null,
      actorRole: account.tenantStaff?.roleName ?? "Owner",
      area: e.section,
      action: e.action,
      targetId: leaseId,
      summary: e.summary.slice(0, 300),
      changes: e.changes?.length ? e.changes : undefined,
      reason: e.reason?.slice(0, 1000) || null,
    },
  });
}

/**
 * Records what the signed-in store owner or staff just did. Mall staff are in
 * the mall's own audit log instead. Call it after the change succeeded: a
 * failure here is reported, and never fails the change.
 */
export async function logSpace(entry: Entry) {
  try {
    const account = await currentAccount();
    if (account?.type === "TENANT") await write(account, entry);
  } catch (error) {
    console.error("[SPACE_LOG]", entry.summary, error);
  }
}

/**
 * The store owner or staff signing in: their session can't be read yet in that
 * same request. The owner's sign-in opens every space, so each one lists it.
 */
export async function logStoreSignIn(userId: string, how: "a password" | "Google" | "a staff invitation") {
  try {
    const account = await loadAccount(userId);
    if (account?.type !== "TENANT") return;
    const entry = { section: "STORE_SIGN_IN", action: "SIGNED_IN", summary: `Signed in with ${how}` } as const;
    if (account.tenantStaff) return await write(account, entry);
    const leases = await prisma.lease.findMany({ where: { tenant: { userId }, status: "ACTIVE" }, select: { id: true } });
    for (const lease of leases) await write(account, { ...entry, leaseId: lease.id });
  } catch (error) {
    console.error("[SPACE_LOG_SIGN_IN]", error);
  }
}
