"use server";

/**
 * Tenant staff for one space: roles (default Manager, Cashier, Marketing plus
 * custom ones), staff accounts and invitations. Only the tenant owner can manage
 * them, and only for the space workspace they have open.
 *
 * A new email gets a new staff account. A customer's email gets an invitation:
 * their account changes only when they accept it, and stays theirs.
 */
import { auditChanges } from "@/lib/audit";
import { logSpace } from "@/lib/space-log-server";
import bcrypt from "bcryptjs";
import { after } from "next/server";
import { prisma } from "@srmall/database";
import { AccessDenied, forgetAccount } from "@/lib/auth-server";
import { checkAccount } from "@/lib/tenant-onboarding";
import { DEFAULT_SPACE_ROLES, SPACE_SECTIONS, isSpacePermission } from "@/lib/tenant-permissions";
import { requireTenantOwner, resolveWorkspace } from "@/lib/workspace-server";
import { INVITE_DAYS, cleanEmail, inviteProblem } from "@/lib/account-roles";
import {
  closeInvitation,
  createInvitation,
  endCustomerStaff,
  findAccountByEmail,
  isMissingTable,
  joinedAsCustomer,
  pendingInvitations,
  type FoundAccount,
} from "@/lib/account-roles-server";

type Fail = { success: false; error: string };
class UserError extends Error {}

function failure(e: unknown, fallback: string): Fail {
  if (e instanceof AccessDenied || e instanceof UserError) return { success: false, error: e.message };
  if ((e as { code?: string })?.code === "P2002") return { success: false, error: "That name or email is already used." };
  if (isMissingTable(e)) return { success: false, error: "Staff invitations aren't set up in the database yet." };
  console.error("[SPACE_STAFF]", e);
  return { success: false, error: fallback };
}

/** The owner and the space workspace they have open. */
async function ownerSpace() {
  const tenant = await requireTenantOwner();
  const { lease } = await resolveWorkspace(tenant.id);
  if (!lease) throw new UserError("Open a space workspace first. Staff belong to one space.");
  return { tenant, lease };
}

async function ensureDefaultRoles(leaseId: string) {
  await prisma.spaceRole.createMany({
    data: DEFAULT_SPACE_ROLES.map((r) => ({ leaseId, name: r.name, permissions: r.permissions, isDefault: true })),
    skipDuplicates: true,
  });
}

export type SpaceRoleRow = { id: string; name: string; permissions: string[]; isDefault: boolean; staffCount: number };
export type SpaceStaffRow = {
  id: string;
  name: string;
  email: string;
  roleId: string;
  roleName: string;
  isActive: boolean;
  /** They joined with their own customer account: the store can't change it. */
  ownAccount: boolean;
  createdAt: string;
};
export type SpaceInviteRow = { id: string; name: string; email: string; roleName: string; expiresAt: string };
type StaffData = { unitId: string; roles: SpaceRoleRow[]; staff: SpaceStaffRow[]; invitations: SpaceInviteRow[] };

async function waitingInvites(leaseId: string) {
  try {
    return await pendingInvitations({ leaseId });
  } catch (e) {
    if (isMissingTable(e)) return [];
    throw e;
  }
}

export async function listSpaceStaffAction(): Promise<{ success: true; data: StaffData } | Fail> {
  try {
    const { lease } = await ownerSpace();
    await ensureDefaultRoles(lease.id);
    const [roles, staff] = await Promise.all([
      prisma.spaceRole.findMany({
        where: { leaseId: lease.id },
        orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
        include: { _count: { select: { staff: true } } },
      }),
      prisma.spaceStaff.findMany({
        where: { leaseId: lease.id },
        orderBy: { createdAt: "asc" },
        include: { user: { select: { name: true, email: true } }, role: { select: { name: true } } },
      }),
    ]);
    const [own, invites] = await Promise.all([joinedAsCustomer(staff.map((m) => m.userId)), waitingInvites(lease.id)]);
    return {
      success: true,
      data: {
        unitId: lease.unitId,
        roles: roles.map((r) => ({
          id: r.id,
          name: r.name,
          permissions: r.permissions,
          isDefault: r.isDefault,
          staffCount: r._count.staff,
        })),
        staff: staff.map((m) => ({
          id: m.id,
          name: m.user.name || m.user.email,
          email: m.user.email,
          roleId: m.roleId,
          roleName: m.role.name,
          isActive: m.isActive,
          ownAccount: own.has(m.userId),
          createdAt: m.createdAt.toISOString(),
        })),
        invitations: invites.map((i) => ({
          id: i.id,
          name: i.name || i.email,
          email: i.email,
          roleName: i.roleName,
          expiresAt: i.expiresAt.toISOString(),
        })),
      },
    };
  } catch (e) {
    return failure(e, "Couldn't load staff.");
  }
}

function cleanPermissions(list: unknown) {
  const perms = [...new Set((Array.isArray(list) ? list : []).map(String))].filter(isSpacePermission);
  if (!perms.length) throw new UserError("Tick at least one section.");
  return perms;
}

export async function saveSpaceRoleAction(input: { id?: string; name: string; permissions: string[] }) {
  try {
    const { lease } = await ownerSpace();
    const name = String(input?.name ?? "").trim().replace(/\s+/g, " ");
    if (name.length < 2 || name.length > 40) return { success: false as const, error: "Use a role name of 2 to 40 characters." };
    const permissions = cleanPermissions(input?.permissions);
    if (input?.id) {
      const role = await prisma.spaceRole.findFirst({ where: { id: String(input.id), leaseId: lease.id } });
      if (!role) return { success: false as const, error: "Role not found." };
      await prisma.spaceRole.update({ where: { id: role.id }, data: { name, permissions } });
      const staff = await prisma.spaceStaff.findMany({ where: { roleId: role.id }, select: { userId: true } });
      staff.forEach((m) => forgetAccount(m.userId));
      await logSpace({ section: "STORE_STAFF", action: "CHANGED", leaseId: lease.id, summary: `Edited the staff role ${name}`, changes: auditChanges([["Name", role.name, name], ["Can open", sections(role.permissions), sections(permissions)]]) });
    } else {
      await prisma.spaceRole.create({ data: { leaseId: lease.id, name, permissions } });
      await logSpace({ section: "STORE_STAFF", action: "CREATED", leaseId: lease.id, summary: `Added the staff role ${name}`, changes: auditChanges([["Can open", "", sections(permissions)]]) });
    }
    return { success: true as const };
  } catch (e) {
    return failure(e, "Couldn't save the role.");
  }
}

export async function deleteSpaceRoleAction(id: string) {
  try {
    const { lease } = await ownerSpace();
    const role = await prisma.spaceRole.findFirst({
      where: { id: String(id), leaseId: lease.id },
      include: { _count: { select: { staff: true } } },
    });
    if (!role) return { success: false as const, error: "Role not found." };
    if (role.isDefault) return { success: false as const, error: "Built-in roles can't be deleted. You can change what they open." };
    if (role._count.staff) return { success: false as const, error: "Move this role's staff to another role first." };
    if ((await waitingInvites(lease.id)).some((i) => i.roleId === role.id)) {
      return { success: false as const, error: "Cancel the invitations waiting for this role first." };
    }
    await prisma.spaceRole.delete({ where: { id: role.id } });
    await logSpace({ section: "STORE_STAFF", action: "DELETED", leaseId: lease.id, summary: `Deleted the staff role ${role.name}` });
    return { success: true as const };
  } catch (e) {
    return failure(e, "Couldn't delete the role.");
  }
}

async function roleInSpace(roleId: string, leaseId: string) {
  const role = await prisma.spaceRole.findFirst({ where: { id: String(roleId), leaseId }, select: { id: true } });
  if (!role) throw new UserError("Choose a role.");
  return role.id;
}

const memberName = (m: { user: { name: string | null; email: string } }) => m.user.name || m.user.email;
const sections = (keys: string[]) => SPACE_SECTIONS.filter((s) => keys.includes(s.key)).map((s) => s.label);

async function staffInSpace(staffId: string, leaseId: string) {
  const member = await prisma.spaceStaff.findFirst({ where: { id: String(staffId), leaseId },
    select: { id: true, userId: true, role: { select: { name: true } }, user: { select: { name: true, email: true } } },
  });
  if (!member) throw new UserError("Staff member not found.");
  return member;
}

/** Why this existing account can't be invited by this tenant, or null. */
async function whyNotInvite(found: FoundAccount, tenantId: string) {
  const invitedHere =
    found.kind === "CUSTOMER" && (await pendingInvitations({ userId: found.id, tenantId })).length > 0;
  return inviteProblem({ ...found, staffHere: found.staffTenantId === tenantId, invitedHere });
}

/** What adding this email would do, for the form. The same rules run again on save. */
export async function checkStaffEmailAction(
  value: string,
): Promise<{ success: true; next: "CREATE" } | { success: true; next: "INVITE"; name: string } | Fail> {
  try {
    const { tenant } = await ownerSpace();
    const email = cleanEmail(value);
    const found = await findAccountByEmail(email);
    if (!found) return { success: true, next: "CREATE" };
    const problem = await whyNotInvite(found, tenant.id);
    if (problem) return { success: false, error: problem };
    return { success: true, next: "INVITE", name: found.name || email };
  } catch (e) {
    return failure(e, "Couldn't check that email.");
  }
}

async function sendInvite(to: { userId: string; email: string; name: string }, shop: string, unitId: string, role: string) {
  const { notify } = await import("@/lib/notify");
  await notify("STAFF_INVITATION", {
    recipients: [to.userId],
    title: `Staff invitation from ${shop}`,
    message: `${shop} invited you to work as ${role} at Unit ${unitId}. Open My Account to accept or decline.`,
    link: "/account",
    email: false,
  });
  try {
    const { sendMallEmail } = await import("@/lib/mall-email");
    await sendMallEmail(to.email, `${shop} invited you to its staff at SR Mall`, {
      eyebrow: "Staff invitation",
      title: "You're invited to join a store's staff",
      message: `Hello ${to.name}, open My Account to accept or decline. If you accept, this account becomes a store staff account: you sign in as a tenant with the same email and password, and the customer account pages close until the job ends. Nothing changes unless you accept.`,
      details: [
        ["Store", shop],
        ["Unit", unitId],
        ["Role", role],
        ["Answer within", `${INVITE_DAYS} days`],
      ],
      link: "/account",
      ctaLabel: "View invitation",
    });
  } catch (e) {
    console.error("[SPACE_STAFF] invitation email failed:", e);
  }
}

/**
 * Adds a staff member: a new account for a new email, or an invitation for a
 * customer's email (their password is theirs, so none is taken here).
 */
export async function createSpaceStaffAction(input: {
  name: string;
  email: string;
  password: string;
  roleId: string;
}): Promise<{ success: true; invited: boolean; name: string } | Fail> {
  try {
    const { tenant, lease } = await ownerSpace();
    const email = cleanEmail(input?.email);
    const roleId = await roleInSpace(input?.roleId, lease.id);

    const found = await findAccountByEmail(email);
    if (found) {
      const problem = await whyNotInvite(found, tenant.id);
      if (problem) return { success: false, error: problem };
      const added = await createInvitation({ userId: found.id, tenantId: tenant.id, leaseId: lease.id, roleId });
      if (!added) return { success: false, error: "An invitation is already waiting for this email." };
      const [invite] = await pendingInvitations({ userId: found.id, tenantId: tenant.id });
      if (invite) {
        const name = found.name || email;
        after(() => sendInvite({ userId: found.id, email: found.email, name }, invite.shopName || "A store", invite.unitId, invite.roleName));
      }
      await logSpace({ section: "STORE_STAFF", action: "SENT", leaseId: lease.id, summary: `Invited ${found.name || email} (${email}) to the staff` });
      return { success: true, invited: true, name: found.name || email };
    }

    const name = String(input?.name ?? "").trim();
    const password = String(input?.password ?? "");
    const first = Object.values(checkAccount({ name, email, password }))[0];
    if (first) return { success: false, error: first };
    const hash = await bcrypt.hash(password, 10);
    await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({ data: { email, name, password: hash, role: "TENANT_STAFF" }, select: { id: true } });
      await tx.spaceStaff.create({ data: { userId: user.id, tenantId: tenant.id, leaseId: lease.id, roleId } });
    });
    await logSpace({ section: "STORE_STAFF", action: "CREATED", leaseId: lease.id, summary: `Added ${name} (${email}) to the staff` });
    return { success: true, invited: false, name };
  } catch (e) {
    return failure(e, "Couldn't add the staff member.");
  }
}

export async function cancelStaffInvitationAction(id: string) {
  try {
    const { lease } = await ownerSpace();
    const done = await closeInvitation(String(id), "CANCELLED", { leaseId: lease.id });
    if (done) await logSpace({ section: "STORE_STAFF", action: "CANCELLED", leaseId: lease.id, summary: "Cancelled a staff invitation" });
    return done ? { success: true as const } : { success: false as const, error: "This invitation was already answered." };
  } catch (e) {
    return failure(e, "Couldn't cancel the invitation.");
  }
}

export async function setSpaceStaffRoleAction(staffId: string, roleId: string) {
  try {
    const { lease } = await ownerSpace();
    const member = await staffInSpace(staffId, lease.id);
    await prisma.spaceStaff.update({ where: { id: member.id }, data: { roleId: await roleInSpace(roleId, lease.id) } });
    forgetAccount(member.userId);
    const now = await prisma.spaceRole.findUnique({ where: { id: String(roleId) }, select: { name: true } });
    await logSpace({ section: "STORE_STAFF", action: "CHANGED", leaseId: lease.id, summary: `Changed the role of ${memberName(member)}`, changes: auditChanges([["Role", member.role.name, now?.name]]) });
    return { success: true as const };
  } catch (e) {
    return failure(e, "Couldn't change the role.");
  }
}

export async function setSpaceStaffActiveAction(staffId: string, active: boolean) {
  try {
    const { lease } = await ownerSpace();
    const member = await staffInSpace(staffId, lease.id);
    // Turning it off would lock them out of their own account.
    if (!active && (await joinedAsCustomer([member.userId])).has(member.userId)) {
      return { success: false as const, error: "They use their own account. Remove them to end their access." };
    }
    await prisma.spaceStaff.update({ where: { id: member.id }, data: { isActive: !!active } });
    forgetAccount(member.userId);
    await logSpace({ section: "STORE_STAFF", action: active ? "UNBLOCKED" : "BLOCKED", leaseId: lease.id, summary: `Turned ${active ? "on" : "off"} the staff account of ${memberName(member)}` });
    return { success: true as const };
  } catch (e) {
    return failure(e, "Couldn't update the staff member.");
  }
}

export async function resetSpaceStaffPasswordAction(staffId: string, password: string) {
  try {
    const { lease } = await ownerSpace();
    const member = await staffInSpace(staffId, lease.id);
    // Only passwords of accounts the store made: never someone's own account.
    if ((await joinedAsCustomer([member.userId])).has(member.userId)) {
      return { success: false as const, error: "They use their own account. They can change the password with Forgot password." };
    }
    const error = checkAccount({ name: "ok", email: "a@b.co", password: String(password ?? "") }).password;
    if (error) return { success: false as const, error };
    await prisma.user.updateMany({
      where: { id: member.userId, role: "TENANT_STAFF" },
      data: { password: await bcrypt.hash(String(password), 10) },
    });
    await logSpace({ section: "STORE_STAFF", action: "CHANGED", leaseId: lease.id, summary: `Reset the password of ${memberName(member)}` });
    return { success: true as const };
  } catch (e) {
    return failure(e, "Couldn't reset the password.");
  }
}

/**
 * Ends someone's staff access at once. An account the store made is deleted; a
 * customer who joined keeps their account and is a customer again.
 */
export async function removeSpaceStaffAction(staffId: string) {
  try {
    const { lease } = await ownerSpace();
    const member = await staffInSpace(staffId, lease.id);
    const own = (await joinedAsCustomer([member.userId])).has(member.userId);
    if (own) await endCustomerStaff(member.userId);
    else {
      const gone = await prisma.user.deleteMany({ where: { id: member.userId, role: "TENANT_STAFF" } });
      if (!gone.count) await prisma.spaceStaff.deleteMany({ where: { id: member.id } });
    }
    forgetAccount(member.userId);
    await logSpace({ section: "STORE_STAFF", action: "DELETED", leaseId: lease.id, summary: `Removed ${memberName(member)} from the staff` });
    return { success: true as const, keptAccount: own };
  } catch (e) {
    return failure(e, "Couldn't remove the staff member.");
  }
}
