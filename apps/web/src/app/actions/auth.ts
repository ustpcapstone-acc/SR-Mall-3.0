"use server";

import { logStoreSignIn } from "@/lib/space-log-server";
import { auditChanges, auditFacts } from "@/lib/audit";
import { auditEntry, auditSignIn } from "@/lib/audit-server";
import { prisma } from "@srmall/database";
import { systemNow } from "@/lib/clock";
import { requestApprovedUnit } from "@/lib/approved-unit-server";
import { startUnverifiedTenant } from "@/lib/unverified-tenant-server";
import bcrypt from "bcryptjs";
import { randomInt } from "crypto";
import { getBaseUrl } from "@/utils/get-base-url";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { validateImageFile } from "@/lib/cloud-storage";
import { storeFile } from "@/lib/upload-server";
import { requireActingAs, requireSelf } from "@/lib/action-guard";
import { accountTypeOf, PORTAL_LOGIN, type AccountType } from "@/lib/session";
import {
  AccessDenied,
  actingUserId,
  currentAccount,
  endSession,
  forgetAccount,
  loadAccount,
  requireStaff,
  staffAccess,
  startSession,
} from "@/lib/auth-server";
import { staffHomePath } from "@/lib/permissions";
import { PAGE_SIZE, clampPage, likeText } from "@/lib/paging";
import { staffHome } from "@/lib/tenant-permissions";
import { EMAIL_TAKEN_SIGN_IN } from "@/lib/account-roles";
import {
  cancelInvitations,
  findAccountByEmail,
  joinedAsCustomer,
  releaseEndedStaff,
} from "@/lib/account-roles-server";
import { guardGoogleSignIn, guardPasswordSignIn, guardResetCode, guardResetRequest } from "@/lib/login-guard";
import { recordSiteTerms, siteTermsProblem } from "@/lib/site-terms-server";

// ─── Portals ─────────────────────────────────────────────────────────────────
// Each account type signs in under its own choice and nowhere else:
//   /staff-portal       -> ADMIN (the superuser and staff)
//   /login?role=tenant  -> TENANT
//   /login              -> CUSTOMER

/** Shown only after the password or Google check passed, so it reveals nothing to a stranger. */
function wrongPortalError(actual: AccountType, portal: AccountType) {
  // The staff portal is not advertised to the public.
  if (actual === "ADMIN") return "This account can't sign in here.";
  const name = actual === "TENANT" ? "Tenant" : "Customer";
  // From the staff portal there is no role switcher, so name the page.
  if (portal === "ADMIN") return `This account can't sign in here. Please use the ${name} sign-in (${PORTAL_LOGIN[actual]}).`;
  return `This is a ${name.toLowerCase()} account. Choose ${name} and sign in again.`;
}

/** Where an account goes after it signs in. */
async function homeFor(userId: string, type: AccountType) {
  if (type === "TENANT") {
    forgetAccount(userId);
    const account = await loadAccount(userId);
    if (account?.tenantStaff) return staffHome(account.tenantStaff.permissions);
    // No space yet: land on the Home workspace instead of an empty store.
    const spaces = await prisma.lease.count({ where: { tenant: { userId }, status: "ACTIVE" } });
    return spaces ? "/tenantdashboard" : "/tenantdashboard/home";
  }
  if (type === "CUSTOMER") return "/";
  forgetAccount(userId);
  const account = await loadAccount(userId);
  return account ? staffHomePath(staffAccess(account)) : "/admindashboard";
}

/** Ends the signed session (the browser clears its own copy). */
export async function logoutAction() {
  await endSession();
  return { success: true };
}

/** Who the signed session belongs to; the browser uses it to drop a stale local session. */
export async function getSessionUserAction() {
  const account = await currentAccount();
  // The browser compares both, so a role change signs the old session out.
  return account ? { id: actingUserId(account), type: account.type } : null;
}

// ─── Sign in with Google (Gmail only) ────────────────────────────────────────

/** Only @gmail.com addresses may create accounts / use Google sign-in. Flip to true to accept any Google account. */
const ALLOW_ANY_GOOGLE_ACCOUNT = false;

/** Stored in User.password for Google-only accounts (never matches a real password). */
const GOOGLE_ACCOUNT_PASSWORD = "GOOGLE_OAUTH";

function isAllowedEmail(email: string) {
  const e = email.toLowerCase();
  return ALLOW_ANY_GOOGLE_ACCOUNT || e.endsWith("@gmail.com") || e.endsWith("@googlemail.com");
}

/**
 * "Continue with Google". The browser sends the Supabase access token it
 * received from Google sign-in; the server asks Supabase who that token
 * belongs to, so the email comes from Google, never from the caller. (The
 * old flow trusted a magic password instead; that path is gone.)
 */
export async function signInWithGoogleAction(accessToken: string, portal: AccountType = "CUSTOMER", acceptedTerms?: string) {
  try {
    if (!accessToken) return { success: false as const, error: "Please sign in with Google." };
    // The Terms of Use and Privacy Policy box was ticked before leaving for Google.
    const termsProblem = siteTermsProblem(acceptedTerms);
    if (termsProblem) return { success: false as const, error: termsProblem };
    const guard = await guardGoogleSignIn();
    if (!guard.ok) return { success: false as const, error: guard.error };

    const { createClient } = await import("@supabase/supabase-js");
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL || "",
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const { data, error } = await supabase.auth.getUser(accessToken);
    const authUser = data?.user;
    if (error || !authUser?.email) {
      return { success: false as const, error: "Your Google sign-in expired. Please sign in again." };
    }

    const viaGoogle =
      authUser.app_metadata?.provider === "google" ||
      (authUser.identities || []).some((i) => i.provider === "google");
    if (!viaGoogle) return { success: false as const, error: "Please sign in with Google." };
    // Google vouched for this visitor: not a try to count.
    await guard.passed();

    const email = authUser.email.trim().toLowerCase();
    if (!isAllowedEmail(email)) {
      return { success: false as const, error: "Please use a Gmail account (@gmail.com) to sign in." };
    }

    const meta = (authUser.user_metadata || {}) as Record<string, any>;
    const googleName: string | undefined = meta.full_name || meta.name || undefined;
    const googleAvatar: string | undefined = meta.avatar_url || meta.picture || undefined;

    let user = await prisma.user.findUnique({ where: { email }, include: { tenant: true } });
    if (user?.role === "TENANT_STAFF" && (await releaseEndedStaff(user.id)).length) {
      user = await prisma.user.findUnique({ where: { email }, include: { tenant: true } });
    }
    const staffTry = portal === "ADMIN" || user?.role === "ADMIN";
    const refused = async (why: string) => {
      if (staffTry) await auditSignIn({ userId: user?.id ?? null, email }, { ok: false, how: "Google", why });
    };
    if (user && accountTypeOf(user.role) !== portal) {
      await refused("Wrong sign-in page for this account");
      return { success: false as const, error: wrongPortalError(accountTypeOf(user.role), portal) };
    }
    // Staff accounts a store made sign in with their password. Someone who
    // joined with their own account keeps every way they signed in before.
    if (user?.role === "TENANT_STAFF" && !(await joinedAsCustomer([user.id])).has(user.id)) {
      return { success: false as const, error: "Store staff sign in with their email and password." };
    }
    if (!user && portal !== "CUSTOMER") {
      await refused("No account uses this Google account");
      // Only a customer sign-in creates accounts; staff and tenant accounts are made elsewhere.
      return { success: false as const, error: "No account here uses this Google account." };
    }
    if (!user) {
      // First Google sign-in → customer account.
      user = await prisma.user.create({
        data: {
          email,
          name: googleName || email.split("@")[0],
          avatarUrl: googleAvatar || null,
          password: GOOGLE_ACCOUNT_PASSWORD,
          role: "CUSTOMER",
        },
        include: { tenant: true },
      });
      const newName = user.name || email;
      after(async () => {
        const { notifyNewSignup } = await import("@/lib/notify-signups");
        await notifyNewSignup(newName);
      });
    } else if (!user.avatarUrl && googleAvatar) {
      user = await prisma.user.update({
        where: { id: user.id },
        data: { avatarUrl: googleAvatar },
        include: { tenant: true },
      });
    }

    if (user.isBlacklisted) {
      await refused("The account is turned off");
      return {
        success: false as const,
        error: "Authorization Revoked: This account has been restricted by system administration.",
      };
    }

    // Store staff act for the store owner, as with a password sign-in.
    let actingId = user.id;
    if (user.role === "TENANT_STAFF") {
      forgetAccount(user.id);
      const account = await loadAccount(user.id);
      if (!account?.tenantStaff) return { success: false as const, error: STAFF_OFF };
      actingId = account.tenantStaff.ownerUserId;
    }

    await startSession(user.id, accountTypeOf(user.role));
    await recordSiteTerms({ id: user.id, name: user.name, email: user.email }, "GOOGLE");
    if (user.role === "ADMIN") await auditSignIn({ userId: user.id, email }, { ok: true, how: "Google" });
    if (accountTypeOf(user.role) === "TENANT") await logStoreSignIn(user.id, "Google");
    return {
      success: true as const,
      redirectTo: await homeFor(user.id, accountTypeOf(user.role)),
      data: {
        id: actingId,
        name: user.name || user.email.split("@")[0],
        email: user.email,
        role: user.role,
        avatarUrl: user.avatarUrl || null,
        // A customer waiting on an application isn't a tenant yet.
        tenantId: user.role === "TENANT" ? user.tenant?.id || null : null,
        isBlacklisted: user.isBlacklisted,
      },
    };
  } catch (error: any) {
    console.error("[GOOGLE_SIGN_IN_ERROR]:", error);
    if (error?.message?.includes("Can't reach database") || error?.code === "P1001") {
      return { success: false as const, error: "Database connection failed. Please try again shortly." };
    }
    return { success: false as const, error: "An unexpected error occurred during sign-in." };
  }
}

// ─── Email + password ────────────────────────────────────────────────────────

const STAFF_OFF = "Your staff access is turned off. Ask the store owner to turn it back on.";

/** Values stored for accounts that were created through Google (no real password). */
const PLACEHOLDER_PASSWORDS = new Set([GOOGLE_ACCOUNT_PASSWORD, "OAUTH_USER"]);

/**
 * Compare a typed password with the stored one: bcrypt hashes, plus the few
 * legacy plain-text rows. Placeholder values for Google accounts never match,
 * so nobody can "log in" by typing GOOGLE_OAUTH.
 */
async function passwordMatches(input: string, stored: string) {
  if (!input || !stored || PLACEHOLDER_PASSWORDS.has(stored)) return false;
  if (stored.startsWith("$2")) {
    try {
      return await bcrypt.compare(input, stored);
    } catch {
      return false;
    }
  }
  return stored === input; // legacy plain-text password
}

/** Email + password sign-in (Google users go through signInWithGoogleAction). */
export async function loginAction(
  data: { email: string; password: string; captchaToken?: string; acceptedTerms?: string },
  portal: AccountType = "CUSTOMER",
) {
  try {
    const termsProblem = siteTermsProblem(data.acceptedTerms);
    if (termsProblem) return { success: false, error: termsProblem };
    const email = (data.email || "").trim().toLowerCase();
    // The try limit and "I'm not a robot" come before the account is looked at.
    const guard = await guardPasswordSignIn(email, data.captchaToken);
    if (!guard.ok) return { success: false, error: guard.error };
    let user = await prisma.user.findUnique({ where: { email }, include: { tenant: true } });
    if (user?.role === "TENANT_STAFF" && (await releaseEndedStaff(user.id)).length) {
      user = await prisma.user.findUnique({ where: { email }, include: { tenant: true } });
    }

    // Tries on the staff portal, or on a staff account, go in the audit log.
    const staffTry = portal === "ADMIN" || user?.role === "ADMIN";
    const refused = async (why: string) => {
      if (staffTry) await auditSignIn({ userId: user?.id ?? null, email }, { ok: false, how: "password", why });
    };

    // Same message for an unknown email and a wrong password.
    if (!user) {
      await refused("No account uses this email");
      return { success: false, error: "Invalid email or password." };
    }

    if (PLACEHOLDER_PASSWORDS.has(user.password)) {
      await refused("This account signs in with Google");
      return {
        success: false,
        error: "This account signs in with Google. Use \"Continue with Google\", or \"Forgot password\" to add a password.",
      };
    }

    if (!(await passwordMatches(data.password, user.password))) {
      await refused(guard.lastTry ? "Wrong password. Sign-in is now paused for a few minutes" : "Wrong password");
      return { success: false, error: "Invalid email or password." };
    }
    // The password is right, so earlier mistakes are forgotten.
    await guard.passed();

    if (user.isBlacklisted) {
      await refused("The account is turned off");
      return {
        success: false,
        error: "Authorization Revoked: This account has been restricted by system administration.",
      };
    }

    const type = accountTypeOf(user.role);
    if (type !== portal) {
      await refused("Wrong sign-in page for this account");
      return { success: false, error: wrongPortalError(type, portal) };
    }

    // Tenant staff: only while active in a rented space; they act for the owner.
    let actingId = user.id;
    if (user.role === "TENANT_STAFF") {
      forgetAccount(user.id);
      const account = await loadAccount(user.id);
      if (!account?.tenantStaff) {
        return { success: false, error: STAFF_OFF };
      }
      actingId = account.tenantStaff.ownerUserId;
    }

    await startSession(user.id, type);
    await recordSiteTerms({ id: user.id, name: user.name, email: user.email }, "SIGN_IN");
    if (type === "ADMIN") await auditSignIn({ userId: user.id, email }, { ok: true, how: "password" });
    if (accountTypeOf(user.role) === "TENANT") await logStoreSignIn(user.id, "a password");
    return {
      success: true,
      redirectTo: await homeFor(user.id, type),
      data: {
        id: actingId,
        name: user.name || user.email.split("@")[0],
        email: user.email,
        role: user.role,
        avatarUrl: user.avatarUrl || null,
        tenantId: user.role === "TENANT" ? user.tenant?.id || null : null,
        isBlacklisted: user.isBlacklisted,
      },
    };
  } catch (error: any) {
    console.error("[LOGIN_ERROR]:", error);
    if (error?.message?.includes("Can't reach database") || error?.code === "P1001") {
      return { success: false, error: "Database connection failed. Please ensure your local database is running." };
    }
    return { success: false, error: "An unexpected error occurred during login." };
  }
}

export async function signUpAction(data: {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  acceptedTerms?: string;
}) {
  try {
    const termsProblem = siteTermsProblem(data.acceptedTerms);
    if (termsProblem) return { success: false, error: termsProblem };
    const email = data.email.trim().toLowerCase();
    // New accounts must use a Gmail address.
    if (!isAllowedEmail(email)) {
      return { success: false, error: "Please use a Gmail address (@gmail.com) to create an account." };
    }
    // One account per email, whatever its role or capitals.
    if (await findAccountByEmail(email)) {
      return { success: false, error: EMAIL_TAKEN_SIGN_IN };
    }

    // Hash the password
    const hashedPassword = await bcrypt.hash(data.password, 10);
    const fullName = `${data.firstName} ${data.lastName}`;

    // Create user in database
    const user = await prisma.user.create({
      data: {
        email,
        name: fullName,
        password: hashedPassword,
        role: "CUSTOMER", // Tenants register through tenant onboarding; staff are made by the superuser.
      },
    });
    after(async () => {
      const { notifyNewSignup } = await import("@/lib/notify-signups");
      await notifyNewSignup(fullName);
    });

    await startSession(user.id, "CUSTOMER");
    await recordSiteTerms({ id: user.id, name: user.name, email: user.email }, "SIGN_UP");
    return {
      success: true,
      data: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    };
  } catch (error: any) {
    if (error?.code === "P2002") return { success: false, error: EMAIL_TAKEN_SIGN_IN };
    console.error("[SIGNUP_ERROR]:", error);
    return {
      success: false,
      error: "Failed to create account. Please try again.",
    };
  }
}

export async function getUserCountAction() {
  try {
    await requireStaff("users");
    const count = await prisma.user.count({
      where: {
        role: {
          not: "ADMIN", // or simply omit to get all
        },
      },
    });
    return { success: true, data: count };
  } catch (error) {
    return { success: false, error: "Failed to fetch user count." };
  }
}

/** User Management: one page of accounts, newest first, plus the count in each group. */
export async function getUsersPageAction(input: { page?: number; search?: string; filter?: string } = {}) {
  try {
    await requireStaff("users");
    const search = likeText(input.search);
    const filter = String(input.filter ?? "ALL");
    const where = {
      ...(filter === "BLACKLISTED" ? { isBlacklisted: true } : filter !== "ALL" ? { role: filter } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: "insensitive" as const } },
              { email: { contains: search, mode: "insensitive" as const } },
            ],
          }
        : {}),
    };
    const [byRole, suspended, total] = await Promise.all([
      prisma.user.groupBy({ by: ["role"], _count: { _all: true } }),
      prisma.user.count({ where: { isBlacklisted: true } }),
      prisma.user.count({ where }),
    ]);
    const page = clampPage(input.page, total);
    const rows = await prisma.user.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        avatarUrl: true,
        isBlacklisted: true,
        isSuperuser: true,
        createdAt: true,
        tenant: { select: { status: true } },
      },
    });
    const counts: Record<string, number> = { ALL: 0, BLACKLISTED: suspended };
    for (const group of byRole) {
      counts[group.role] = group._count._all;
      counts.ALL += group._count._all;
    }
    return { success: true as const, data: { rows, total, page, counts } };
  } catch (error) {
    console.error("[GET_USERS_PAGE_ERROR]:", error);
    return { success: false as const, error: "Failed to fetch users." };
  }
}

/** User Management: every account matching the list's search and group, for a spreadsheet. */
export async function exportUsersAction(input: { search?: string; filter?: string } = {}) {
  try {
    await requireStaff("users");
    const search = likeText(input.search);
    const filter = String(input.filter ?? "ALL");
    const rows = await prisma.user.findMany({
      where: {
        ...(filter === "BLACKLISTED" ? { isBlacklisted: true } : filter !== "ALL" ? { role: filter } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: "insensitive" as const } },
                { email: { contains: search, mode: "insensitive" as const } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 5000,
      select: { name: true, email: true, role: true, isBlacklisted: true, createdAt: true },
    });
    return {
      success: true as const,
      data: rows.map((u) => ({ ...u, createdAt: u.createdAt.toISOString() })),
    };
  } catch (error) {
    if (error instanceof AccessDenied) return { success: false as const, error: error.message };
    console.error("[EXPORT_USERS_ERROR]:", error);
    return { success: false as const, error: "Couldn't download the user list." };
  }
}

export async function toggleUserBlacklistAction(
  userId: string,
  isBlacklisted: boolean,
  _actingAdminId?: string,
) {
  try {
    const actor = await requireStaff("users");
    if (isBlacklisted) {
      const guard = await adminLockoutGuard(userId, actor.id, "blacklist");
      if (guard) return { success: false, error: guard };
    }
    const target = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true, isBlacklisted: true } });
    if (!target) return { success: false, error: "User not found." };
    const entry = await auditEntry(actor.id, {
      area: "USERS",
      action: isBlacklisted ? "BLOCKED" : "UNBLOCKED",
      targetId: userId,
      summary: `${isBlacklisted ? "Blocked" : "Unblocked"} the account of ${target.name || target.email} (${target.email})`,
    });
    await prisma.$transaction([
      prisma.user.update({ where: { id: userId }, data: { isBlacklisted } }),
      ...(target.isBlacklisted === isBlacklisted ? [] : [prisma.auditLog.create({ data: entry })]),
    ]);
    forgetAccount(userId);
    revalidatePath("/admindashboard/user-management");
    return { success: true };
  } catch (error: any) {
    if (error instanceof AccessDenied) return { success: false, error: error.message };
    console.error("[TOGGLE_BLACKLIST_ERROR]:", error);
    return { success: false, error: "Couldn't update this account." };
  }
}


/** Remove an account and what hangs off it (used by the admin and by "delete my account"). */
async function deleteUserCascade(
  userId: string,
  /** The audit entry to write with the deletion, when staff do it. */
  audit?: Awaited<ReturnType<typeof auditEntry>>,
) {
  const user = await prisma.user.findUnique({ where: { id: userId }, include: { tenant: true } });
  if (!user) return false;
  await prisma.$transaction(async (tx: any) => {
    // Units held by the account go back to AVAILABLE. A customer can hold one
    // too: reserved, or approved before the shop is set up.
    await tx.areaSlot.updateMany({
      where: {
        OR: [
          { tenant_id: userId },
          ...(user.tenant ? [{ tenant_id: user.tenant.id }, { unit_id: user.tenant.unitId, status: "OCCUPIED" }] : []),
        ],
      },
      data: { status: "AVAILABLE", tenant_id: null },
    });
    if (user.tenant) {
      // Reviews ON the shop would otherwise turn into mall reviews (tenantId → NULL).
      await tx.review.deleteMany({ where: { tenantId: user.tenant.id } });
    }
    // Cascades: tenant, invoices, chats, reviews written, notifications…
    await tx.user.delete({ where: { id: userId } });
    if (audit) await tx.auditLog.create({ data: audit });
  });
  if (user.tenant) (await releaseEndedStaff()).forEach(forgetAccount);
  return true;
}

/** Staff with User Management: delete a customer or tenant account. Staff accounts live on Roles & Staff. */
export async function deleteUserAction(userId: string, _adminUserId?: string) {
  try {
    const actor = await requireStaff("users");
    if (userId === actor.id) return { success: false, error: "You can't delete your own account here." };
    const target = await prisma.user.findUnique({
      where: { id: userId },
      select: { role: true, name: true, email: true, tenant: { select: { shopName: true, unitId: true, _count: { select: { invoices: true } } } } },
    });
    if (target?.role === "ADMIN") {
      return { success: false, error: "Staff accounts are managed on the Roles & Staff page." };
    }
    if (!target) return { success: false, error: "User not found." };
    const entry = await auditEntry(actor.id, {
      area: "USERS",
      action: "DELETED",
      targetId: userId,
      summary: `Deleted the account of ${target.name || target.email} (${target.email})`,
      changes: auditFacts("before", [
        ["Account type", target.role],
        ...(target.tenant
          ? ([
              ["Shop", target.tenant.shopName],
              ["Unit", target.tenant.unitId],
              ["Bills deleted with it", target.tenant._count.invoices],
            ] as [string, string | number][])
          : []),
      ]),
    });
    if (!(await deleteUserCascade(userId, entry))) return { success: false, error: "User not found." };
    forgetAccount(userId);
    revalidatePath("/admindashboard/user-management");
    return { success: true };
  } catch (error) {
    if (error instanceof AccessDenied) return { success: false, error: error.message };
    console.error("[DELETE_USER_ERROR]:", error);
    return { success: false, error: "Failed to delete user." };
  }
}

/**
 * Stops an admin from locking the mall out of its own back office:
 * no demoting/blacklisting yourself, and never the last admin.
 */
async function adminLockoutGuard(targetId: string, actingAdminId: string | undefined, what: "demote" | "blacklist") {
  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { role: true, isSuperuser: true } });
  if (target?.role !== "ADMIN") return null;
  if (target.isSuperuser) return `You can't ${what} the superuser.`;
  if (actingAdminId && actingAdminId === targetId) {
    return what === "demote" ? "You can't remove your own admin role." : "You can't blacklist your own account.";
  }
  const admins = await prisma.user.count({ where: { role: "ADMIN", isBlacklisted: false } });
  if (admins <= 1) return `You can't ${what} the last admin.`;
  return null;
}

/**
 * Switch an account between customer and tenant. Staff accounts are never
 * made or removed this way: the superuser creates separate staff accounts
 * on the Roles & Staff page.
 */
export async function updateUserRoleAction(userId: string, newRole: string, _actingAdminId?: string) {
  try {
    const actor = await requireStaff("users");
    const actingAdminId = actor.id;
    if (newRole !== "CUSTOMER" && newRole !== "TENANT") {
      return { success: false, error: "Staff accounts are created on the Roles & Staff page." };
    }
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { tenant: true },
    });

    if (!user) return { success: false, error: "User not found." };
    if (user.role === "ADMIN") {
      return { success: false, error: "Staff accounts are managed on the Roles & Staff page." };
    }
    if (user.role === "TENANT_STAFF") {
      return { success: false, error: "This is a store staff account. The store owner manages it on their Staff page." };
    }

    const entry = await auditEntry(actor.id, {
      area: "USERS",
      action: "CHANGED",
      targetId: userId,
      summary: `Changed the account type of ${user.name || user.email} (${user.email})`,
      changes: auditChanges([["Account type", user.role, newRole]]),
    });

    // Tenant leaving via a role change → history snapshot (before the unit is freed).
    const wasUnverified = ["PENDING", "REJECTED"].includes(user.tenant?.status ?? "");
    if (user.role === newRole) return { success: true };
    if (newRole === "TENANT" && user.isBlacklisted) {
      return { success: false, error: "This account is suspended. Restore it first." };
    }

    if (user.role === "TENANT" && newRole !== "TENANT" && user.tenant && user.tenant.status !== "PAST" && !wasUnverified) {
      const { recordTenantExit } = await import("@/lib/tenant-history");
      await recordTenantExit(user.tenant.id, "ROLE_CHANGED", { endedById: actingAdminId });
    }

    await prisma.$transaction(async (tx: any) => {
      // If demoting from TENANT to CUSTOMER/ADMIN, we should clean up their tenant profile
      if (user.role === "TENANT" && newRole !== "TENANT" && user.tenant) {
        if (user.tenant.unitId && user.tenant.unitId !== "UNASSIGNED" && user.tenant.unitId !== "PENDING_ASSIGNMENT") {
          const slot = await tx.areaSlot.findFirst({
            where: { unit_id: user.tenant.unitId },
          });
          if (slot) {
            await tx.areaSlot.update({
              where: { id: slot.id },
              data: { status: "AVAILABLE", tenant_id: null },
            });
          }
        }
        await tx.tenant.update({
          where: { id: user.tenant.id },
          // Never verified: it was an application, not a tenancy.
          data: { status: wasUnverified ? "REJECTED" : "PAST", unitId: "UNASSIGNED" }
        });
        await tx.rentRequest.updateMany({
          where: { tenantId: user.tenant.id, status: "PENDING" },
          data: { status: "CANCELLED", decidedAt: systemNow() },
        });
      }

      await tx.user.update({
        where: { id: userId },
        data: { role: newRole },
      });
      if (newRole === "TENANT") {
        // Not verified yet: they fill in the details and documents of "Become a tenant".
        const store = await startUnverifiedTenant(tx, userId);
        await requestApprovedUnit(tx, store.id, userId);
      }
      await tx.auditLog.create({ data: entry });
    });

    if (newRole !== "CUSTOMER") await cancelInvitations(userId);
    forgetAccount(userId);
    revalidatePath("/admindashboard/user-management");
    revalidatePath("/admindashboard/tenant-monitoring");
    if (newRole === "TENANT") {
      after(async () => {
        const { notify } = await import("@/lib/notify");
        await notify("MERCHANT_APPLICATION_UPDATE", {
          recipients: [userId],
          title: "Your account is now a tenant account",
          message:
            "The mall office made your account a tenant account. It isn't verified yet. Sign in as a tenant with the same email and password, then fill in your business details and upload your documents on Home.",
          link: "/login?role=tenant",
        });
      });
    }
    return { success: true };
  } catch (error) {
    if (error instanceof AccessDenied) return { success: false, error: error.message };
    console.error("[UPDATE_USER_ROLE]", error);
    return { success: false, error: "Failed to update user role." };
  }
}

export async function updateProfileAction(
  userId: string,
  data: { name: string; email: string },
) {
  try {
    await requireSelf(userId);
    const email = (data.email || "").trim().toLowerCase();
    if (email && !isAllowedEmail(email)) {
      return { success: false, error: "Your email must be a Gmail address (@gmail.com)." };
    }
    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: {
        name: data.name,
        ...(email ? { email } : {}),
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
      },
    });

    return { success: true, data: updatedUser };
  } catch (error: any) {
    console.error("[UPDATE_PROFILE_ERROR]:", error);
    if (error.code === "P2002") {
      return {
        success: false,
        error: "Email already in use by another account.",
      };
    }
    return { success: false, error: "Failed to update profile." };
  }
}

export async function uploadAvatarAction(userId: string, formData: FormData) {
  try {
    await requireSelf(userId);
    const file = formData.get("file") as File;
    if (!file) return { success: false, error: "No file provided" };

    const check = validateImageFile(file);
    if (!check.valid) return { success: false, error: check.error };
    const { url } = await storeFile(file, "avatars");

    // We can't use type safety here temporarily because we just added avatarUrl to schema
    const updatedUser = await (prisma as any).user.update({
      where: { id: userId },
      data: { avatarUrl: url },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        avatarUrl: true,
      },
    });

    revalidatePath("/profile");
    return { success: true, data: updatedUser };
  } catch (error: any) {
    console.error("[UPLOAD_AVATAR_ERROR]:", error);
    return { success: false, error: error.message || "Failed to upload avatar" };
  }
}

export async function updateSecurityAction(
  userId: string,
  data: { currentPassword?: string; newPassword?: string },
) {
  try {
    await requireSelf(userId);
    if (!data.currentPassword || !data.newPassword) {
      return {
        success: false,
        error: "Current and new passwords are required.",
      };
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) return { success: false, error: "User not found" };

    if (PLACEHOLDER_PASSWORDS.has(user.password)) {
      return {
        success: false,
        error: "Your account signs in with Google and has no password yet. Use \"Forgot password\" on the login screen to add one.",
      };
    }

    // Verify current password
    if (!(await passwordMatches(data.currentPassword, user.password))) {
      return { success: false, error: "Incorrect current password." };
    }

    // Hash and update new password
    const hashedPassword = await bcrypt.hash(data.newPassword, 10);
    await prisma.user.update({
      where: { id: userId },
      data: { password: hashedPassword },
    });

    return { success: true };
  } catch (error: any) {
    console.error("[SECURITY_UPDATE_ERROR]:", error);
    return { success: false, error: error.message };
  }
}

/**
 * Anyone can call these three, so nothing they send is trusted. A value that is
 * missing or isn't text must never reach a database filter: Prisma ignores an
 * undefined filter, which would match any code.
 */
function resetEmail(value: unknown) {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  return email && email.length <= 200 ? email : null;
}
const isResetCode = (value: unknown): value is string => typeof value === "string" && /^\d{6}$/.test(value);

/** The live code sent to this email, if the typed one is right. Counts the try. */
async function checkResetCode(email: string, token: unknown) {
  const guard = await guardResetCode(email);
  if (!guard.ok) return { ok: false as const, error: guard.error };
  const found = isResetCode(token)
    ? await prisma.passwordResetToken.findFirst({ where: { email, token } })
    : null;
  if (found && found.expires >= new Date()) {
    await guard.passed();
    return { ok: true as const, id: found.id };
  }
  // Too much guessing at this account: its codes stop working.
  if (guard.lastForEmail) await prisma.passwordResetToken.deleteMany({ where: { email } });
  return {
    ok: false as const,
    error: found
      ? "This verification code has expired. Please request a new password reset."
      : "Invalid verification code. Please check your newest email and try again.",
  };
}

export async function requestPasswordResetAction(address: string) {
  const email = resetEmail(address);
  if (!email) return { success: false, error: "Enter your email." };

  // Step 1: Limit how often, then check if the user exists in DB
  let user: { id: string } | null;
  try {
    const guard = await guardResetRequest(email);
    if (!guard.ok) return { success: false, error: guard.error };
    user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  } catch (dbError: any) {
    console.error("[PWD_RESET_DB_FIND_ERROR]:", dbError);
    return { success: false, error: "We couldn't start the password reset. Try again in a few minutes." };
  }

  if (!user) {
    // For security, don't reveal if user exists
    return { success: true, message: "If an account exists, a reset link has been sent." };
  }

  // Step 2: Generate token and save to DB
  const token = String(randomInt(100000, 1000000));
  const expires = new Date(Date.now() + 3600000); // 1 hour expiry
  try {
    // Only the newest code works, so earlier ones can't be guessed too.
    await prisma.passwordResetToken.deleteMany({ where: { OR: [{ email }, { expires: { lt: new Date() } }] } });
    await prisma.passwordResetToken.create({ data: { email, token, expires } });
  } catch (tokenError: any) {
    console.error("[PWD_RESET_TOKEN_SAVE_ERROR]:", tokenError);
    return { success: false, error: "We couldn't start the password reset. Try again in a few minutes." };
  }

  // Step 3: Send recovery email
  try {
    const { sendMallEmail } = await import("@/lib/mall-email");
    await sendMallEmail(email, "Reset your SR Mall password", {
      eyebrow: "Account security",
      title: "Reset your password",
      message: "Enter this code on the password page to choose a new password.",
      code: token,
      footnote: "The code expires in 1 hour. If you did not ask for it, you can ignore this email.",
    });
  } catch (emailError: any) {
    console.error("[PWD_RESET_EMAIL_ERROR]:", emailError);
    return { success: false, error: "We couldn't send the email. Try again in a few minutes." };
  }

  return { success: true, message: "A recovery code has been sent to your email." };
}

export async function resetPasswordAction(data: {
  email: string;
  token: string;
  newPassword: string;
}) {
  try {
    const email = resetEmail(data?.email);
    const newPassword = data?.newPassword;
    if (!email) return { success: false, error: "Invalid or expired verification code." };
    if (typeof newPassword !== "string" || newPassword.length < 6) {
      return { success: false, error: "Password must be at least 6 characters." };
    }
    const code = await checkResetCode(email, data.token);
    if (!code.ok) return { success: false, error: code.error };

    // Hash and update password
    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await prisma.$transaction(async (tx) => {
      // The code is used up first, so it can't change the password twice.
      const used = await tx.passwordResetToken.deleteMany({ where: { id: code.id } });
      if (!used.count) throw new Error("Code already used");
      await tx.user.update({ where: { email }, data: { password: hashedPassword } });
    });

    return { success: true, message: "Password updated successfully." };
  } catch (error) {
    console.error("[PWD_RESET_ERROR]:", error);
    return { success: false, error: "Failed to reset password." };
  }
}

export async function verifyPasswordResetTokenAction(address: string, token: string) {
  try {
    const email = resetEmail(address);
    if (!email) return { success: false, error: "Invalid verification code. Please check your newest email and try again." };
    const code = await checkResetCode(email, token);
    return code.ok ? { success: true } : { success: false, error: code.error };
  } catch (error: any) {
    console.error("[VERIFY_TOKEN_ERROR]:", error);
    return { success: false, error: "Couldn't check the code. Please try again." };
  }
}

// ─── My account (profile settings for every role) ────────────────────────────

const PHONE_RE = /^[+0-9()\-\s]{7,20}$/;

/** Profile fields for the settings pages (raw SQL for the newer columns). */
export async function getMyAccountAction(userId: string) {
  try {
    await requireSelf(userId);
    const rows = await prisma.$queryRawUnsafe<any[]>(
      `SELECT "id", "name", "email", "avatarUrl", "role", "password", "phone", "bio", "department"
         FROM "User" WHERE "id" = $1`,
      userId,
    );
    const u = rows[0];
    if (!u) return { success: false as const, error: "Account not found." };
    return {
      success: true as const,
      data: {
        id: u.id as string,
        name: (u.name as string | null) || "",
        email: u.email as string,
        avatarUrl: (u.avatarUrl as string | null) ?? null,
        role: u.role as string,
        phone: (u.phone as string | null) || "",
        bio: (u.bio as string | null) || "",
        department: (u.department as string | null) || "",
        /** false for accounts created through Google that never set a password */
        hasPassword: !PLACEHOLDER_PASSWORDS.has(u.password),
      },
    };
  } catch (error: any) {
    console.error("[GET_MY_ACCOUNT_ERROR]:", error);
    return { success: false as const, error: "Couldn't load your account." };
  }
}

export type MyAccount = Extract<Awaited<ReturnType<typeof getMyAccountAction>>, { success: true }>["data"];

/**
 * Save profile fields. The email can only change for accounts with a
 * password, and only to another Gmail. Google-only accounts keep the Gmail
 * they sign in with (changing it would orphan their Google sign-in).
 */
export async function updateMyAccountAction(
  userId: string,
  data: { name: string; email?: string; phone?: string; bio?: string; department?: string },
) {
  try {
    await requireSelf(userId);
    const current = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, password: true, role: true } });
    if (!current) return { success: false, error: "Account not found." };

    const name = (data.name || "").trim();
    if (name.length < 2) return { success: false, error: "Enter your name (at least 2 characters)." };
    if (name.length > 80) return { success: false, error: "Keep your name under 80 characters." };

    const phone = (data.phone || "").trim();
    if (phone && !PHONE_RE.test(phone)) return { success: false, error: "Enter a valid phone number, e.g. +63 912 345 6789." };

    const bio = (data.bio || "").trim().slice(0, 500);
    const department = (data.department || "").trim().slice(0, 120);

    let email = current.email;
    const wanted = (data.email || "").trim().toLowerCase();
    if (wanted && wanted !== current.email) {
      if (PLACEHOLDER_PASSWORDS.has(current.password)) {
        return { success: false, error: "Your account signs in with Google, so its email is your Gmail and can't be changed." };
      }
      if (!isAllowedEmail(wanted)) return { success: false, error: "Your email must be a Gmail address (@gmail.com)." };
      const taken = await findAccountByEmail(wanted);
      if (taken && taken.id !== userId) return { success: false, error: "That email is already used by another account." };
      email = wanted;
    }

    await prisma.$executeRawUnsafe(
      `UPDATE "User" SET "name" = $2, "email" = $3, "phone" = $4, "bio" = $5, "department" = $6, "updatedAt" = $7 WHERE "id" = $1`,
      userId,
      name,
      email,
      phone || null,
      current.role === "ADMIN" ? bio || null : null,
      current.role === "ADMIN" ? department || null : null,
      new Date(),
    );
    return { success: true, data: { name, email } };
  } catch (error: any) {
    console.error("[UPDATE_MY_ACCOUNT_ERROR]:", error);
    return { success: false, error: "Couldn't save your profile." };
  }
}

/**
 * Delete your own account. The server re-checks it's really you: your
 * password, or, for Google-only accounts, a fresh Google session whose
 * email matches the account.
 */
export async function deleteMyAccountAction(
  userId: string,
  proof: { password?: string; googleAccessToken?: string },
) {
  try {
    await requireSelf(userId);
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, password: true, role: true } });
    if (!user) return { success: false, error: "Account not found." };
    if (user.role === "ADMIN") {
      return { success: false, error: "Staff accounts can't be deleted from here. They are managed on the Roles & Staff page." };
    }

    let verified = false;
    if (!PLACEHOLDER_PASSWORDS.has(user.password)) {
      verified = await passwordMatches(proof.password || "", user.password);
      if (!verified) return { success: false, error: "Incorrect password." };
    } else if (proof.googleAccessToken) {
      const { createClient } = await import("@supabase/supabase-js");
      const supabase = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL || "",
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
        { auth: { persistSession: false, autoRefreshToken: false } },
      );
      const { data } = await supabase.auth.getUser(proof.googleAccessToken);
      verified = data?.user?.email?.toLowerCase() === user.email.toLowerCase();
      if (!verified) return { success: false, error: "Please sign in with Google again, then retry." };
    } else {
      return { success: false, error: "Please sign in with Google again, then retry." };
    }

    await deleteUserCascade(userId);
    return { success: true };
  } catch (error: any) {
    console.error("[DELETE_MY_ACCOUNT_ERROR]:", error);
    return { success: false, error: "Couldn't delete the account." };
  }
}

// ─── Favourite shops ─────────────────────────────────────────────────────────

/** Save favourites by public shop id; unknown ids are ignored. */
async function addFavorites(userId: string, shopIds: string[]) {
  await prisma.$executeRawUnsafe(
    `INSERT INTO "Favorite" ("id", "userId", "tenantId")
     SELECT gen_random_uuid()::text, $1, t."id" FROM "Tenant" t WHERE t."id" = ANY($2::text[])
     ON CONFLICT ("userId", "tenantId") DO NOTHING`,
    userId,
    shopIds,
  );
  await prisma.$executeRawUnsafe(
    `INSERT INTO "ShopFavorite" ("userId", "shopId")
     SELECT $1, u."id" FROM "UnitShop" u WHERE u."id" = ANY($2::text[])
     ON CONFLICT ("userId", "shopId") DO NOTHING`,
    userId,
    shopIds,
  );
}

export async function getMyFavoritesAction(userId: string, mergeIds: string[] = []) {
  try {
    if (!userId) return { success: true as const, data: [] as string[] };
    await requireActingAs(userId);
    // Merge favourites saved in this browser before they were stored per account.
    const valid = mergeIds.filter((id) => typeof id === "string" && id.length > 0).slice(0, 200);
    if (valid.length) await addFavorites(userId, valid);
    // Each shop is its own favourite: main shops and separate shops together.
    const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT "tenantId" AS id, "createdAt" FROM "Favorite" WHERE "userId" = $1
       UNION ALL
       SELECT "shopId" AS id, "createdAt" FROM "ShopFavorite" WHERE "userId" = $1
       ORDER BY "createdAt" DESC`,
      userId,
    );
    return { success: true as const, data: rows.map((r) => r.id) };
  } catch (error: any) {
    console.error("[GET_FAVORITES_ERROR]:", error);
    return { success: false as const, error: "Couldn't load favourites." };
  }
}

export async function setFavoriteAction(userId: string, tenantId: string, favorite: boolean) {
  try {
    if (!userId || !tenantId) return { success: false, error: "Missing account or shop." };
    await requireActingAs(userId);
    if (favorite) {
      await addFavorites(userId, [tenantId]);
    } else {
      await prisma.$executeRawUnsafe(`DELETE FROM "Favorite" WHERE "userId" = $1 AND "tenantId" = $2`, userId, tenantId);
      await prisma.$executeRawUnsafe(`DELETE FROM "ShopFavorite" WHERE "userId" = $1 AND "shopId" = $2`, userId, tenantId);
    }
    return { success: true };
  } catch (error: any) {
    console.error("[SET_FAVORITE_ERROR]:", error);
    return { success: false, error: "Couldn't update favourites." };
  }
}
