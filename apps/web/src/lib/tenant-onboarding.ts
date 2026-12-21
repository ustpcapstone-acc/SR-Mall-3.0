/**
 * "Become a Tenant" rules shared by the registration form and the server:
 * the documents we ask for and how each step is checked. Client/server safe.
 */
import { PERMIT_MAX_BYTES, PERMIT_TYPES } from "@/lib/reservation-window";

/** Upload folder for onboarding documents (handled like business permits). */
export const TENANT_DOC_FOLDER = "tenant-documents";
export const DOC_MAX_BYTES = PERMIT_MAX_BYTES;
export const DOC_TYPES = PERMIT_TYPES;

export type TenantDocType = "DTI_SEC" | "BIR_2303" | "VALID_ID" | "BUSINESS_PERMIT";

/**
 * Names for files tenants sent before the mall office managed its own list.
 * Not a list of requirements: those are added by the admin (Admin > Documents,
 * lib/required-documents).
 */
export const TENANT_DOCUMENTS: { type: TenantDocType; label: string }[] = [
  { type: "DTI_SEC", label: "DTI or SEC registration" },
  { type: "BIR_2303", label: "BIR Certificate of Registration (Form 2303)" },
  { type: "VALID_ID", label: "Valid government ID" },
  { type: "BUSINESS_PERMIT", label: "Mayor's or business permit" },
];

/** A document on the admin's list for incoming tenants, and where it stands. */
export type AssignedDocument = { title: string; status: string };

export type TenantDocument = {
  type: TenantDocType;
  name: string;
  url: string;
  key?: string;
  mime: string;
  size: number;
  /** When the file was added (ISO). Older uploads don't have it. */
  uploadedAt?: string;
  /** Business permit only: the last day it is valid, YYYY-MM-DD. */
  expiresOn?: string;
  /** Sent back by the mall office: why, and when (ISO). A new upload clears it. */
  returned?: { reason: string; at: string };
};

/** Longest reason the mall office can give for sending a document back. */
export const RETURN_REASON_MAX = 300;

/** A business permit this close to its end date counts as "expiring soon". */
export const PERMIT_SOON_DAYS = 30;

export type PermitState = "EXPIRED" | "SOON" | "OK" | "NO_DATE" | "NONE";

/**
 * What's missing or running out in a tenant's documents. `docs` are the files
 * sent earlier, `assigned` what the admin requires from this tenant now.
 * `today` is YYYY-MM-DD, Manila.
 */
export function documentCheck(
  docs: Pick<TenantDocument, "type" | "expiresOn" | "returned">[],
  today: string,
  assigned: AssignedDocument[] = [],
) {
  const missing = assigned.filter((a) => a.status === "WAITING").map((a) => a.title);
  // Sent back by the mall office and not uploaded again yet.
  const returned = [
    ...TENANT_DOCUMENTS.filter((t) => docs.some((d) => d.type === t.type && d.returned)).map((t) => t.label),
    ...assigned.filter((a) => a.status === "RETURNED").map((a) => a.title),
  ];
  // Uploaded, and the mall office has not accepted it yet.
  const toCheck = assigned.filter((a) => a.status === "SUBMITTED").map((a) => a.title);
  const requiredCount = assigned.length;
  const requiredDone = assigned.filter((a) => a.status === "SUBMITTED" || a.status === "ACCEPTED").length;
  const permit = docs.find((d) => d.type === "BUSINESS_PERMIT");
  const expiresOn = permit?.expiresOn ?? null;
  let permitDays: number | null = null;
  if (expiresOn) permitDays = Math.round((Date.parse(`${expiresOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  const permitState: PermitState = !permit
    ? "NONE"
    : permitDays === null
      ? "NO_DATE"
      : permitDays < 0
        ? "EXPIRED"
        : permitDays <= PERMIT_SOON_DAYS
          ? "SOON"
          : "OK";
  return {
    missing,
    returned,
    toCheck,
    requiredCount,
    requiredDone,
    /** Everything on the admin's list is in and nothing was sent back: the account can be verified. */
    ready: requiredCount > 0 && missing.length === 0 && returned.length === 0,
    permitState,
    expiresOn,
    permitDays,
    /** For the mall office. */
    needsAction: toCheck.length > 0 || missing.length > 0 || returned.length > 0 || permitState === "EXPIRED" || permitState === "SOON",
  };
}

/** Plain words for the business permit's state, or null when there's nothing to say. */
export function permitText(state: PermitState, days: number | null, expiresOn: string | null, format: (ymd: string) => string) {
  if (state === "EXPIRED") return `Business permit expired on ${format(expiresOn!)}`;
  if (state === "SOON") return days === 0 ? "Business permit expires today" : `Business permit expires in ${days} day${days === 1 ? "" : "s"}`;
  return null;
}

export const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

export type TenantApplication = {
  // Step 1: account
  name: string;
  email: string;
  password: string;
  // Step 2: business
  companyName: string;
  shopName: string;
  category: string;
  phone: string;
  businessAddress: string;
  // Step 3: documents
  documents: TenantDocument[];
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[+\d][\d\s()-]{6,19}$/;
export const PASSWORD_MIN = 8;

export type StepErrors = Partial<Record<keyof TenantApplication | TenantDocType, string>>;

export function checkAccount(a: Pick<TenantApplication, "name" | "email" | "password">): StepErrors {
  const e: StepErrors = {};
  if (a.name.trim().length < 2) e.name = "Enter your full name.";
  if (!EMAIL_RE.test(a.email.trim())) e.email = "Enter a valid email address.";
  if (a.password.length < PASSWORD_MIN) e.password = `Use at least ${PASSWORD_MIN} characters.`;
  else if (!/[A-Za-z]/.test(a.password) || !/\d/.test(a.password)) e.password = "Use letters and numbers.";
  return e;
}

export function checkBusiness(
  a: Pick<TenantApplication, "companyName" | "shopName" | "category" | "phone" | "businessAddress">,
): StepErrors {
  const e: StepErrors = {};
  if (a.companyName.trim().length < 2) e.companyName = "Enter the registered business name.";
  if (a.shopName.trim().length < 2) e.shopName = "Enter the store name shoppers will see.";
  if (!a.category.trim()) e.category = "Choose a category.";
  if (!PHONE_RE.test(a.phone.trim())) e.phone = "Enter a valid phone number.";
  if (a.businessAddress.trim().length < 8) e.businessAddress = "Enter the full business address.";
  return e;
}

/** URL/key checks mirror the business-permit rules in actions/space-slot.ts. */
const DOC_KEY_RE = new RegExp(
  `^cloudinary:(raw|image):${TENANT_DOC_FOLDER}/[\\w\\-./]+$|^local:${TENANT_DOC_FOLDER}/[\\w\\-.]+$`,
);

export function isValidDocument(d: TenantDocument | undefined): boolean {
  return (
    !!d &&
    TENANT_DOCUMENTS.some((t) => t.type === d.type) &&
    typeof d.url === "string" &&
    (/^https:\/\//i.test(d.url) || d.url.startsWith(`/uploads/${TENANT_DOC_FOLDER}/`)) &&
    DOC_TYPES.includes(d.mime) &&
    Number(d.size) > 0 &&
    Number(d.size) <= DOC_MAX_BYTES &&
    (!d.key || DOC_KEY_RE.test(d.key))
  );
}
