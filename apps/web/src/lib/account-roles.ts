/**
 * What an email that already has an account may be used for. One email is one
 * account with one role, so each form answers by that role. Client/server safe;
 * the server runs these checks, the browser only repeats the answers.
 */

export type AccountKind = "CUSTOMER" | "TENANT" | "TENANT_STAFF" | "ADMIN";

/** User.role narrowed. Old "USER" rows count as customers. */
export function kindOfRole(role: string | null | undefined): AccountKind {
  if (role === "ADMIN" || role === "TENANT" || role === "TENANT_STAFF") return role;
  return "CUSTOMER";
}

/** The values User.role holds for a customer. */
export const CUSTOMER_ROLES = ["CUSTOMER", "USER"];

export const cleanEmail = (value: unknown) => (typeof value === "string" ? value.trim().toLowerCase() : "");

export type AccountFacts = {
  kind: AccountKind;
  blocked: boolean;
  /** Status of the account's store record (Tenant.status), if it has one. */
  application: string | null;
};

/** A customer may apply again after these. */
export const REAPPLY_STATUSES = ["REJECTED", "PAST"];

export const SIGN_IN_TO_APPLY =
  "This email has a customer account. Sign in to it, then apply. Your password stays the same.";
export const APPLICATION_WAITING = "You already have a tenant application waiting for review.";

/** "Become a Tenant" with an existing account: why it can't apply, or null. */
export function applyProblem({ kind, blocked, application }: AccountFacts): string | null {
  if (kind === "TENANT") return "This email already has a tenant account. Sign in as a tenant instead.";
  if (kind === "TENANT_STAFF") return "This email is a store staff account, so it can't apply. Use another email.";
  // The staff portal is not advertised to the public.
  if (kind === "ADMIN") return "This email can't be used for a tenant application. Use another email.";
  if (blocked) return "This account can't apply. Please contact the mall office.";
  if (application === "PENDING") return APPLICATION_WAITING;
  if (application && !REAPPLY_STATUSES.includes(application)) {
    return "This account already has a store record. Please contact the mall office.";
  }
  return null;
}

/** A tenant inviting an existing account as staff: why not, or null. */
export function inviteProblem(
  facts: AccountFacts & {
    /** Already staff of this tenant. */
    staffHere: boolean;
    /** An invitation from this tenant is still open. */
    invitedHere: boolean;
  },
): string | null {
  const { kind, blocked, application, staffHere, invitedHere } = facts;
  if (kind === "TENANT") return "This email belongs to a tenant account. Tenants can't be added as staff.";
  if (kind === "TENANT_STAFF") {
    return staffHere ? "This person is already on your staff." : "This email is already a store staff account.";
  }
  if (kind === "ADMIN") return "This email can't be used for store staff.";
  if (blocked) return "This account can't be added as staff.";
  if (application === "PENDING") return "This account has a tenant application waiting for review, so it can't be added as staff.";
  if (invitedHere) return "An invitation is already waiting for this email.";
  return null;
}

/** The mall office registering a tenant with an existing account: why not, or null. */
export function officeRegisterProblem({ kind, blocked, application }: AccountFacts): string | null {
  if (kind === "TENANT") return "This email already has a tenant account.";
  if (kind === "TENANT_STAFF") return "This email is a store staff account. Use another email.";
  if (kind === "ADMIN") return "This email is a mall staff account. Use another email.";
  if (blocked) return "This customer account is blocked. Unblock it in User Management first.";
  if (application === "PENDING") return "This customer already has an application waiting. Approve it in Tenant Monitoring.";
  if (application && !REAPPLY_STATUSES.includes(application)) return "This account already has a store record.";
  return null;
}

/** Mall staff always get a separate account. */
export function mallStaffEmailError(kind: AccountKind) {
  if (kind === "ADMIN") return "A staff account already uses this email.";
  const what = kind === "TENANT" ? "a tenant" : kind === "TENANT_STAFF" ? "a store staff" : "a customer";
  return `This email is ${what} account. Mall staff accounts need their own email.`;
}

export const EMAIL_TAKEN_SIGN_IN = "An account already uses this email. Sign in instead.";

/** How long a staff invitation can be accepted. */
export const INVITE_DAYS = 7;
