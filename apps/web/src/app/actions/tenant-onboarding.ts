"use server";

/**
 * "Become a Tenant". Two ways in:
 *  - A new email: creates a tenant account (signs in at /login?role=tenant) with
 *    its business details and documents. It starts as PENDING with no space.
 *  - A signed-in customer: the application is added to their own account, which
 *    stays a customer until the mall office approves it.
 * Renting a space is a separate request the admin approves.
 */
import { prisma } from "@srmall/database";
import { systemNow } from "@/lib/clock";
import { releaseIfEnded } from "@/lib/approved-unit-settings-server";
import bcrypt from "bcryptjs";
import { after } from "next/server";
import { currentAccount, startSession } from "@/lib/auth-server";
import { TERMS_ERROR } from "@/lib/terms";
import { acceptanceData } from "@/lib/terms-server";
import {
  checkAccount,
  checkBusiness,
  type StepErrors,
  type TenantApplication,
} from "@/lib/tenant-onboarding";
import { cleanCategory } from "@/lib/shop-categories";
import {
  APPLICATION_WAITING,
  CUSTOMER_ROLES,
  REAPPLY_STATUSES,
  SIGN_IN_TO_APPLY,
  applyProblem,
  cleanEmail,
} from "@/lib/account-roles";
import { cancelInvitations, findAccountByEmail } from "@/lib/account-roles-server";
import { guardEmailCheck } from "@/lib/login-guard";
import { recordSiteTerms, siteTermsProblem } from "@/lib/site-terms-server";
import { requestApprovedUnit } from "@/lib/approved-unit-server";
import { UNNAMED_SHOP, detailsMissing } from "@/lib/unverified-tenant-server";
import { AccessDenied } from "@/lib/auth-server";
import { requireTenantOwner } from "@/lib/workspace-server";

type Result =
  | { success: true; redirectTo: string; user: { id: string; name: string; email: string; role: string } | null }
  | { success: false; error: string; fieldErrors?: StepErrors; step?: number };

/** What the form shows when the visitor is signed in as a customer. */
export type Applicant = {
  name: string;
  email: string;
  phone: string;
  /** Why this account can't send an application now, or null. */
  problem: string | null;
  waiting: { shopName: string } | null;
};

async function signedInCustomer() {
  const account = await currentAccount();
  if (account?.type !== "CUSTOMER") return null;
  return prisma.user.findUnique({
    where: { id: account.id },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      isBlacklisted: true,
      tenant: { select: { status: true, shopName: true } },
    },
  });
}

const problemFor = (user: NonNullable<Awaited<ReturnType<typeof signedInCustomer>>>) =>
  applyProblem({ kind: "CUSTOMER", blocked: user.isBlacklisted, application: user.tenant?.status ?? null });

export async function getApplicantAction(): Promise<Applicant | null> {
  try {
    const user = await signedInCustomer();
    if (!user) return null;
    return {
      name: user.name || "",
      email: user.email,
      phone: user.phone || "",
      problem: problemFor(user),
      waiting: user.tenant?.status === "PENDING" ? { shopName: user.tenant.shopName } : null,
    };
  } catch (error) {
    console.error("[TENANT_APPLICANT_ERROR]:", error);
    return null;
  }
}

/** Step 1 check that needs the database: may this email start a new application? */
export async function checkTenantEmailAction(
  email: string,
): Promise<{ available: true } | { available: false; error: string; signIn?: boolean }> {
  const wanted = cleanEmail(email);
  const guard = await guardEmailCheck(wanted);
  if (!guard.ok) return { available: false, error: guard.error };
  const found = await findAccountByEmail(wanted);
  if (!found) return { available: true };
  // A stranger only learns that it's a customer account, nothing about its state.
  if (found.kind === "CUSTOMER") return { available: false, error: SIGN_IN_TO_APPLY, signIn: true };
  return { available: false, error: applyProblem(found)! };
}

const emailRefused = (error: string): Result => ({ success: false, error, fieldErrors: { email: error }, step: 0 });

export async function registerTenantAction(input: TenantApplication, acceptedTerms?: boolean, acceptedSiteTerms?: string): Promise<Result> {
  try {
    // A signed-in customer applies with their own account, from the session.
    const customer = await signedInCustomer();
    const typedEmail = cleanEmail(input?.email);
    if (customer && typedEmail && typedEmail !== customer.email.toLowerCase()) {
      return emailRefused(`You're signed in as ${customer.email}. Apply with that account, or sign out to use another email.`);
    }

    const a: TenantApplication = {
      name: customer ? customer.name || customer.email.split("@")[0] : String(input?.name ?? "").trim(),
      email: customer ? customer.email : typedEmail,
      // An existing account keeps its password: none is read or changed.
      password: customer ? "" : String(input?.password ?? ""),
      companyName: String(input?.companyName ?? "").trim(),
      shopName: String(input?.shopName ?? "").trim(),
      category: cleanCategory(input?.category, ""),
      phone: String(input?.phone ?? "").trim(),
      businessAddress: String(input?.businessAddress ?? "").trim(),
      // Uploaded later, from the tenant dashboard (or the waiting page for customers).
      documents: [],
    };

    // Same checks as the form, run again here: the browser can't be trusted.
    const steps: [number, StepErrors][] = [
      [0, customer ? {} : checkAccount(a)],
      [1, checkBusiness(a)],
    ];
    for (const [step, errors] of steps) {
      if (Object.keys(errors).length) {
        return { success: false, error: "Please fix the highlighted fields.", fieldErrors: errors, step };
      }
    }

    if (acceptedTerms !== true) return { success: false, error: TERMS_ERROR, step: 3 };
    const siteTerms = siteTermsProblem(acceptedSiteTerms);
    if (siteTerms) return { success: false, error: siteTerms, step: 3 };

    if (customer) {
      const problem = problemFor(customer);
      if (problem) return { success: false, error: problem };
      // An approved unit whose time is over doesn't come with the application.
      await releaseIfEnded(customer.id);
    } else {
      const found = await findAccountByEmail(a.email);
      if (found) return emailRefused(found.kind === "CUSTOMER" ? SIGN_IN_TO_APPLY : applyProblem(found)!);
    }

    // One document per type, only the fields we store.
    const documents = a.documents
      .filter((d, i, all) => all.findIndex((x) => x.type === d.type) === i)
      .map((d) => ({
        type: d.type,
        name: String(d.name || d.type).slice(0, 200),
        url: d.url,
        key: d.key || null,
        mime: d.mime,
        size: Number(d.size),
      }));

    // Written with the application, so there is never one without the other.
    const agreement = await acceptanceData({ name: a.name, email: a.email }, "REGISTRATION");
    const store = {
      shopName: a.shopName,
      companyName: a.companyName,
      businessAddress: a.businessAddress,
      category: a.category,
      phone: a.phone,
      documents,
      unitId: "PENDING_ASSIGNMENT",
      status: "PENDING",
      isOpen: false,
    };

    let approvedUnit: string | null = null;
    const user = customer
      ? await prisma.$transaction(async (tx) => {
          // Still a customer? (Nothing about the account itself is changed.)
          const still = await tx.user.count({
            where: { id: customer.id, role: { in: CUSTOMER_ROLES }, isBlacklisted: false },
          });
          if (!still) throw new Refused("This account can't apply. Please contact the mall office.");
          // One application per account: an old refused or past record is reused,
          // and Tenant.userId is unique, so two at once can't both be saved.
          const reused = await tx.tenant.updateMany({
            where: { userId: customer.id, status: { in: REAPPLY_STATUSES } },
            data: store,
          });
          if (!reused.count) await tx.tenant.create({ data: { userId: customer.id, ...store, createdAt: systemNow() } });
          // An approved reservation comes along: that unit becomes the shop's.
          const mine = await tx.tenant.findUniqueOrThrow({ where: { userId: customer.id }, select: { id: true } });
          approvedUnit = await requestApprovedUnit(tx, mine.id, customer.id);
          await tx.termsAcceptance.create({ data: { ...agreement, userId: customer.id } });
          return { id: customer.id, name: a.name, email: customer.email, role: customer.role };
        })
      : await prisma.$transaction(async (tx) => {
          const created = await tx.user.create({
            data: {
              email: a.email,
              name: a.name,
              phone: a.phone,
              password: await bcrypt.hash(a.password, 10),
              role: "TENANT",
            },
            select: { id: true, name: true, email: true, role: true },
          });
          await tx.tenant.create({ data: { userId: created.id, ...store, createdAt: systemNow() } });
          await tx.termsAcceptance.create({ data: { ...agreement, userId: created.id } });
          return created;
        });

    await recordSiteTerms({ id: user.id, name: user.name, email: user.email }, customer ? "SIGN_IN" : "SIGN_UP");

    // Applying replaces any staff invitation still waiting for this person.
    if (customer) await cancelInvitations(customer.id);

    after(async () => {
      const { notify } = await import("@/lib/notify");
      await notify("NEW_TENANT_APPLICATION", {
        roles: ["ADMIN"],
        title: customer ? "New tenant application" : "New tenant registration",
        message: customer
          ? `${a.shopName} (${a.companyName}) applied from the customer account ${a.email}. ${approvedUnit ? `Unit ${approvedUnit} is already approved for them. ` : ""}Accept it on Tenant Applications; they upload their documents next.`
          : `${a.shopName} (${a.companyName}) registered as a tenant. Verify the account once their required documents are in.`,
        link: customer ? "/admindashboard/tenant-applications" : "/admindashboard/tenant-monitoring",
      });
    });

    // The customer stays signed in as a customer while the office reviews it.
    // They upload their documents on the waiting page.
    if (customer) return { success: true, redirectTo: "/become-a-tenant", user: null };

    await startSession(user.id, "TENANT");
    return {
      success: true,
      redirectTo: "/tenantdashboard/home",
      user: { id: user.id, name: user.name || a.name, email: user.email, role: user.role },
    };
  } catch (error) {
    if (error instanceof Refused) return { success: false, error: error.message };
    // Sent twice at once, or the email was taken a moment ago.
    if ((error as { code?: string })?.code === "P2002") {
      const mine = await signedInCustomer().catch(() => null);
      return mine ? { success: false, error: APPLICATION_WAITING } : emailRefused("An account already uses this email.");
    }
    console.error("[TENANT_REGISTER_ERROR]:", error);
    return { success: false, error: "We couldn't finish your registration. Please try again." };
  }
}

class Refused extends Error {}

// ── A customer the mall office made a tenant (User Management) ───────────────

type Business = Pick<TenantApplication, "companyName" | "shopName" | "category" | "phone" | "businessAddress">;
const BUSINESS = { companyName: true, shopName: true, category: true, phone: true, businessAddress: true, status: true } as const;

/** What a new tenant account still has to fill in, or null when nothing is missing. */
export async function getMyBusinessDetailsAction(): Promise<{ success: true; data: Business | null } | { success: false; error: string }> {
  try {
    const owner = await requireTenantOwner();
    const t = await prisma.tenant.findUniqueOrThrow({
      where: { id: owner.id },
      select: { ...BUSINESS, user: { select: { phone: true } } },
    });
    if (t.status !== "PENDING" || !detailsMissing(t)) return { success: true, data: null };
    const unnamed = t.shopName === UNNAMED_SHOP;
    return {
      success: true,
      data: {
        companyName: t.companyName ?? "",
        shopName: unnamed ? "" : t.shopName,
        category: unnamed ? "" : t.category,
        phone: t.phone ?? t.user.phone ?? "",
        businessAddress: t.businessAddress ?? "",
      },
    };
  } catch (error) {
    if (error instanceof AccessDenied) return { success: false, error: error.message };
    console.error("[BUSINESS_DETAILS]", error);
    return { success: false, error: "Couldn't load your business details." };
  }
}

/** Saves them with the same checks and agreement as "Become a tenant". */
export async function saveMyBusinessDetailsAction(
  input: Business,
  acceptedTerms?: boolean,
): Promise<{ success: true } | { success: false; error: string; fieldErrors?: StepErrors }> {
  try {
    const owner = await requireTenantOwner();
    const a: Business = {
      companyName: String(input?.companyName ?? "").trim(),
      shopName: String(input?.shopName ?? "").trim(),
      category: cleanCategory(input?.category, ""),
      phone: String(input?.phone ?? "").trim(),
      businessAddress: String(input?.businessAddress ?? "").trim(),
    };
    const fieldErrors = checkBusiness(a);
    if (a.shopName === UNNAMED_SHOP) fieldErrors.shopName = "Enter the store name shoppers will see.";
    if (Object.keys(fieldErrors).length) return { success: false, error: "Please fix the highlighted fields.", fieldErrors };
    if (acceptedTerms !== true) return { success: false, error: TERMS_ERROR };

    const user = await prisma.user.findUniqueOrThrow({ where: { id: owner.userId }, select: { name: true, email: true } });
    const agreement = await acceptanceData({ name: user.name || user.email, email: user.email }, "REGISTRATION");
    await prisma.$transaction(async (tx) => {
      const saved = await tx.tenant.updateMany({ where: { id: owner.id, status: "PENDING" }, data: a });
      if (!saved.count) throw new Refused("Your account was already decided. Reload the page.");
      await tx.termsAcceptance.create({ data: { ...agreement, userId: owner.userId } });
    });
    after(async () => {
      const { notify } = await import("@/lib/notify");
      await notify("NEW_TENANT_APPLICATION", {
        roles: ["ADMIN"],
        title: "New tenant filled in their details",
        message: `${a.shopName} (${a.companyName}) filled in their business details. Verify the account once their required documents are in.`,
        link: "/admindashboard/tenant-monitoring",
      });
    });
    return { success: true };
  } catch (error) {
    if (error instanceof Refused || error instanceof AccessDenied) return { success: false, error: error.message };
    console.error("[SAVE_BUSINESS_DETAILS]", error);
    return { success: false, error: "Couldn't save your business details. Please try again." };
  }
}
