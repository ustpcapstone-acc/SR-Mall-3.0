/**
 * Server-only: builds audit log entries. Write the entry in the same database
 * transaction as the change, so a change never happens without it:
 *
 *   await audited(staff.id, { area, action, summary }, theChange);
 *
 * `auditedIfChanged` is for changes that may match nothing, and `recordAudit`
 * for the few made of several steps.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@srmall/database";
import type { AuditAction, AuditArea, AuditChange } from "@/lib/audit";

export type AuditDetails = {
  area: AuditArea;
  action: AuditAction;
  summary: string;
  targetId?: string | null;
  changes?: AuditChange[];
  reason?: string | null;
};

type Actor = { actorId: string | null; actorName: string | null; actorEmail: string | null; actorRole: string | null };

/** For things the system does on its own, such as the daily lease check. */
const SYSTEM: Actor = { actorId: null, actorName: "System", actorEmail: null, actorRole: "System" };

function row(actor: Actor, d: AuditDetails): Prisma.AuditLogCreateInput {
  return {
    ...actor,
    area: d.area,
    action: d.action,
    targetId: d.targetId ?? null,
    summary: d.summary.slice(0, 300),
    changes: d.changes?.length ? d.changes : undefined,
    reason: d.reason?.slice(0, 1000) || null,
  };
}

/**
 * Builds entries for the staff account that is doing it, with their role as it
 * is now. Call before opening a transaction: it reads the database.
 */
export async function auditor(userId: string, db: Pick<Prisma.TransactionClient, "user"> = prisma) {
  const u = await db.user.findUnique({
    where: { id: userId },
    select: { name: true, email: true, isSuperuser: true, staffRole: { select: { name: true } } },
  });
  const actor: Actor = {
    actorId: userId,
    actorName: u?.name || u?.email || null,
    actorEmail: u?.email ?? null,
    actorRole: u?.isSuperuser ? "Superuser" : (u?.staffRole?.name ?? null),
  };
  return (details: AuditDetails) => row(actor, details);
}

/** One entry for the staff account that is doing it. */
export const auditEntry = async (userId: string, details: AuditDetails) => (await auditor(userId))(details);

export const systemEntry = (details: AuditDetails) => row(SYSTEM, details);

/** One change and its entry, saved together: both happen or neither. */
export async function audited<T>(userId: string, details: AuditDetails, change: Prisma.PrismaPromise<T>): Promise<T> {
  const entry = await auditEntry(userId, details);
  const [result] = await prisma.$transaction([change, prisma.auditLog.create({ data: entry })]);
  return result;
}

/** For a change that may match nothing (someone else got there first): recorded only if it did. */
export async function auditedIfChanged<T extends { count: number }>(
  userId: string,
  details: AuditDetails,
  change: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const entry = await auditEntry(userId, details);
  return prisma.$transaction(async (tx) => {
    const done = await change(tx);
    if (done.count) await tx.auditLog.create({ data: entry });
    return done;
  });
}

/** After a change made of several steps has succeeded. A failure here is reported, never undone. */
export async function recordAudit(userId: string, details: AuditDetails) {
  try {
    await prisma.auditLog.create({ data: await auditEntry(userId, details) });
  } catch (error) {
    console.error("[AUDIT_RECORD_ERROR]:", details.summary, error);
  }
}

/** After this many failed tries for one email in 15 minutes, stop adding more. */
const FAILED_LIMIT = 20;

/**
 * A staff sign-in, or a failed try. Never blocks signing in: if the entry
 * can't be written, the error is only reported.
 */
export async function auditSignIn(
  who: { userId: string | null; email: string },
  result: { ok: boolean; how: "password" | "Google"; why?: string },
) {
  try {
    // Something typed in the email box that isn't an email could be a password.
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(who.email) ? who.email.slice(0, 200) : null;
    if (!result.ok) {
      const recent = await prisma.auditLog.count({
        where: { action: "SIGN_IN_FAILED", actorEmail: email, createdAt: { gte: new Date(Date.now() - 15 * 60_000) } },
      });
      if (recent >= FAILED_LIMIT) return;
    }
    const details: AuditDetails = {
      area: "SIGN_IN",
      action: result.ok ? "SIGNED_IN" : "SIGN_IN_FAILED",
      summary: result.ok ? `Signed in with ${result.how}` : `Failed sign-in with ${result.how}`,
      targetId: who.userId,
      reason: result.why,
    };
    const data =
      result.ok && who.userId
        ? await auditEntry(who.userId, details)
        : // A failed try is not proof of who it was, so no account is named as the actor.
          row({ actorId: null, actorName: null, actorEmail: email, actorRole: null }, details);
    await prisma.auditLog.create({ data });
  } catch (error) {
    console.error("[AUDIT_SIGN_IN_ERROR]:", error);
  }
}
