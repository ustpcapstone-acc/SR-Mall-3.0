/**
 * Document Management: the documents the mall office asks tenants for
 * (Admin > Documents) and each tenant's copy. Client/server safe.
 */
import { DOC_MAX_BYTES, DOC_TYPES, isValidDocument } from "@/lib/tenant-onboarding";

export const TITLE_MAX = 120;
export const DESCRIPTION_MAX = 500;
export const REQUIREMENTS_MAX = 1500;

/** A file on the document store, as the browser sends it after uploading. */
export type StoredDocument = { name: string; url: string; key?: string; mime: string; size: number };

export type RequiredDocStatus = "WAITING" | "SUBMITTED" | "RETURNED" | "ACCEPTED";

/** The status in words. A missing file past its deadline is "Overdue". */
export function requiredDocState(status: RequiredDocStatus, dueOn: string | null, today: string) {
  if (status === "ACCEPTED") return { label: "Accepted", tone: "text-kumo-success", late: false };
  if (status === "SUBMITTED") return { label: "Waiting for a check", tone: "text-kumo-warning", late: false };
  const late = !!dueOn && dueOn < today;
  if (status === "RETURNED") return { label: late ? "Sent back, overdue" : "Sent back", tone: "text-kumo-danger", late };
  return late
    ? { label: "Overdue", tone: "text-kumo-danger", late }
    : { label: "Not submitted", tone: "text-kumo-subtle", late };
}

/** Checks a file against the same upload rules as the tenant's business documents. */
export function storedDocument(input: unknown): StoredDocument | null {
  const f = (input ?? {}) as Partial<StoredDocument>;
  const doc: StoredDocument = {
    name: String(f.name ?? "").trim().slice(0, 200) || "document",
    url: String(f.url ?? ""),
    ...(f.key ? { key: String(f.key) } : {}),
    mime: String(f.mime ?? ""),
    size: Number(f.size),
  };
  return isValidDocument({ ...doc, type: "VALID_ID" }) ? doc : null;
}

/** Why a chosen file can't be used, or null. */
export function fileProblem(file: File) {
  if (!DOC_TYPES.includes(file.type)) return "Please choose a PDF, JPG or PNG file.";
  if (file.size > DOC_MAX_BYTES) return "The file must be 10 MB or smaller.";
  return null;
}

export const fileSizeText = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** Requirements are typed one per line. */
export const requirementLines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.replace(/^\s*[-*•]\s*/, "").trim())
    .filter(Boolean);

/** Documents a mall usually asks its tenants for. The office can change any of the text. */
export const RECOMMENDED_DOCUMENTS: { title: string; description: string; requirements: string[] }[] = [
  {
    title: "Business Permit",
    description: "The current Mayor's or business permit from the municipality.",
    requirements: ["Valid for the current year", "Shows the business name and the mall address", "Clear copy of the whole page"],
  },
  {
    title: "Tenant Application Form",
    description: "The mall's application form, filled in and signed by the business owner.",
    requirements: ["Every field filled in", "Signed and dated by the owner or authorized representative"],
  },
  {
    title: "Lease Agreement",
    description: "The signed lease contract for the rented space.",
    requirements: ["Signed on every page by the tenant and the mall", "Notarized copy", "Shows the correct unit and lease dates"],
  },
  {
    title: "Valid ID",
    description: "A government ID of the owner or authorized representative.",
    requirements: ["Not expired", "Front and back in one file", "Name and photo easy to read"],
  },
  {
    title: "BIR Certificate",
    description: "BIR Certificate of Registration (Form 2303).",
    requirements: ["Shows the TIN and registered address", "All pages included"],
  },
  {
    title: "Fire Safety Certificate",
    description: "Fire Safety Inspection Certificate from the Bureau of Fire Protection.",
    requirements: ["Issued for the rented space", "Not expired"],
  },
  {
    title: "DTI or SEC Registration",
    description: "DTI certificate for a sole proprietor, SEC registration for a partnership or corporation.",
    requirements: ["Not expired", "Business name matches the business permit"],
  },
  {
    title: "Barangay Clearance",
    description: "Barangay business clearance for the mall address.",
    requirements: ["Issued for the current year", "Shows the business name"],
  },
  {
    title: "Sanitary Permit",
    description: "For food, beauty and health shops. Issued by the municipal health office.",
    requirements: ["Valid for the current year", "Health cards of the staff who handle food, if any"],
  },
  {
    title: "Insurance Certificate",
    description: "Proof of fire or business insurance for the rented space.",
    requirements: ["Shows the insured amount and the end date", "Covers the rented unit"],
  },
  {
    title: "Store Layout and Fit-out Plan",
    description: "The plan of the store before any construction or renovation starts.",
    requirements: ["Floor layout with measurements", "Electrical plan", "Name and contact number of the contractor"],
  },
  {
    title: "Authorization Letter",
    description: "When someone other than the owner signs or deals with the mall office.",
    requirements: ["Signed by the owner", "Valid ID of the owner and of the representative"],
  },
];
