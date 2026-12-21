"use server";

/**
 * A customer answering a store's staff invitation. Only the invited account,
 * signed in as a customer, can answer; its role changes on accept and at no
 * other point of the invitation.
 */
import { logStoreSignIn } from "@/lib/space-log-server";
import { sqlNow } from "@/lib/clock";
import { after } from "next/server";
import { prisma } from "@srmall/database";
import { currentAccount, forgetAccount, startSession } from "@/lib/auth-server";
import { CUSTOMER_ROLES } from "@/lib/account-roles";
import {
  cancelInvitations,
  closeInvitation,
  isMissingTable,
  pendingInvitations,
  releaseEndedStaff,
  type PendingInvitation,
} from "@/lib/account-roles-server";
import { isSpacePermission, staffHome } from "@/lib/tenant-permissions";

const GONE = "This invitation is no longer available. Ask the store to send a new one.";

class Refused extends Error {}

async function myInvitation(id: string) {
  const account = await currentAccount();
  if (account?.type !== "CUSTOMER") throw new Refused("Sign in with your customer account to answer this invitation.");
  await releaseEndedStaff(account.id);
  // Only an invitation made out to this account is found.
  const [invite] = await pendingInvitations({ id: String(id || ""), userId: account.id });
  if (!invite) throw new Refused(GONE);
  return invite;
}

function failure(e: unknown, fallback: string) {
  if (e instanceof Refused) return { success: false as const, error: e.message };
  // A second answer arriving at the same moment finds it already taken.
  const raced = (e as { meta?: { code?: string } })?.meta?.code === "23505" || (e as { code?: string })?.code === "P2002";
  if (isMissingTable(e) || raced) return { success: false as const, error: GONE };
  console.error("[STAFF_INVITATION]", e);
  return { success: false as const, error: fallback };
}

function tellOwner(invite: PendingInvitation, answer: "accepted" | "declined") {
  const who = invite.name || invite.email;
  after(async () => {
    const { notify } = await import("@/lib/notify");
    await notify("STAFF_INVITATION", {
      recipients: [invite.ownerUserId],
      unitId: invite.unitId,
      title: `${who} ${answer} your staff invitation`,
      message:
        answer === "accepted"
          ? `${who} joined Unit ${invite.unitId} as ${invite.roleName}.`
          : `${who} declined the ${invite.roleName} role at Unit ${invite.unitId}.`,
      link: "/tenantdashboard/staff",
      email: false,
    });
  });
}

export async function acceptStaffInvitationAction(id: string) {
  try {
    const invite = await myInvitation(id);
    const userId = invite.userId;
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { name: true, email: true, avatarUrl: true, tenant: { select: { status: true } } },
    });
    if (!user) throw new Refused(GONE);
    if (user.tenant?.status === "PENDING") {
      throw new Refused("Your tenant application is waiting for review, so you can't join a store's staff.");
    }

    await prisma.$transaction(async (tx) => {
      // Claimed first, so one invitation can't be accepted twice.
      const claimed = await tx.$executeRawUnsafe(
        `UPDATE "StaffInvitation" SET "status" = 'ACCEPTED', "decidedAt" = (${sqlNow()} AT TIME ZONE 'UTC')
          WHERE "id" = $1 AND "userId" = $2 AND "status" = 'PENDING' AND "expiresAt" > (${sqlNow()} AT TIME ZONE 'UTC')`,
        invite.id,
        userId,
      );
      if (!claimed) throw new Refused(GONE);
      const changed = await tx.user.updateMany({
        where: { id: userId, role: { in: CUSTOMER_ROLES }, isBlacklisted: false },
        data: { role: "TENANT_STAFF" },
      });
      if (!changed.count) throw new Refused("This account can't join a store's staff.");
      await tx.spaceStaff.deleteMany({ where: { userId } });
      await tx.spaceStaff.create({
        data: { userId, tenantId: invite.tenantId, leaseId: invite.leaseId, roleId: invite.roleId },
      });
    });
    await cancelInvitations(userId);

    // The customer session ends here and a staff session replaces it.
    forgetAccount(userId);
    await startSession(userId, "TENANT");
    await logStoreSignIn(userId, "a staff invitation");
    tellOwner(invite, "accepted");
    return {
      success: true as const,
      shopName: invite.shopName,
      redirectTo: staffHome(invite.permissions.filter(isSpacePermission)),
      // Staff work with the store owner's id, as after a normal sign-in.
      user: {
        id: invite.ownerUserId,
        name: user.name || user.email.split("@")[0],
        email: user.email,
        role: "TENANT_STAFF",
        avatarUrl: user.avatarUrl,
      },
    };
  } catch (e) {
    return failure(e, "Couldn't accept the invitation. Please try again.");
  }
}

export async function declineStaffInvitationAction(id: string) {
  try {
    const invite = await myInvitation(id);
    if (!(await closeInvitation(invite.id, "DECLINED", { userId: invite.userId }))) throw new Refused(GONE);
    tellOwner(invite, "declined");
    return { success: true as const };
  } catch (e) {
    return failure(e, "Couldn't decline the invitation. Please try again.");
  }
}
