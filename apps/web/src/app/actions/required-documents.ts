"use server";

/**
 * Document Management. The mall office keeps the list of documents an incoming
 * tenant must submit before their account is verified, each with requirements
 * and (if it likes) a form to fill in. Every incoming tenant gets the
 * whole list and uploads a copy of each; the office accepts it or sends it back
 * with a reason. Tenants who are already verified are not asked.
 */
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { Prisma, prisma } from "@srmall/database";
import { AccessDenied } from "@/lib/auth-server";
import { requireStaffAny } from "@/lib/action-guard";
import { isMissingTable } from "@/lib/account-roles-server";
import { addDeletedExample, clearDeletedExample, getDeletedExamples } from "@/lib/approved-unit-settings-server";
import { requireTenantOwner } from "@/lib/workspace-server";
import { notify } from "@/lib/notify";
import { recordAudit } from "@/lib/audit-server";
import { INCOMING_TENANT, askIncomingTenants } from "@/lib/incoming-documents-server";
import { destroyFile, privateFileUrl } from "@/lib/upload-server";
import { toPHDateInput } from "@/lib/ph-date";
import { systemNow } from "@/lib/clock";
import { RETURN_REASON_MAX, TENANT_DOC_FOLDER, documentCheck, type TenantDocument } from "@/lib/tenant-onboarding";
import {
  DESCRIPTION_MAX,
  RECOMMENDED_DOCUMENTS,
  REQUIREMENTS_MAX,
  TITLE_MAX,
  storedDocument,
  type RequiredDocStatus,
  type StoredDocument,
} from "@/lib/required-documents";

type Fail = { success: false; error: string };
const fail = (error: string): Fail => ({ success: false, error });
const errorOf = (e: unknown, fallback: string): Fail => {
  if (e instanceof AccessDenied) return fail(e.message);
  console.error("[REQUIRED_DOCUMENTS]", e);
  return fail(isMissingTable(e) ? "This can't be saved yet: the database update for it is not done." : fallback);
};

const TENANT_PAGE = "/tenantdashboard/documents";
const ADMIN_PAGE = "/admindashboard/documents";

const staffOnly = () => requireStaffAny("tenant_monitoring");
const fileOf = (value: unknown) => (value && typeof value === "object" ? (value as StoredDocument) : null);
/** What the browser may know about a file: never its address. */
const fileInfo = (value: unknown) => {
  const f = fileOf(value);
  return f ? { name: f.name, size: f.size } : null;
};
const removeFiles = (files: unknown[]) =>
  Promise.all(
    files.map((value) => {
      const key = fileOf(value)?.key;
      return key ? destroyFile(key, [TENANT_DOC_FOLDER]).catch(() => false) : false;
    }),
  );
const refreshPages = () => {
  revalidatePath(ADMIN_PAGE);
  revalidatePath(TENANT_PAGE);
  // Both show whether a tenant's documents are complete.
  revalidatePath("/tenantdashboard/home");
  revalidatePath("/admindashboard/tenant-monitoring");
};

type FileInfo = { name: string; size: number };

export type AdminRequiredDocument = {
  id: string;
  title: string;
  description: string;
  requirements: string;
  file: FileInfo | null;
  /** How many tenants sent a file, which deleting it would remove too. */
  submitted: number;
};

/** Everything on the admin Documents page. */
export async function getRequiredDocumentsAction() {
  try {
    await staffOnly();
    const docs = await prisma.requiredDocument.findMany({
      orderBy: { createdAt: "desc" },
      include: { _count: { select: { tenants: { where: { submittedAt: { not: null } } } } } },
    });
    const list: AdminRequiredDocument[] = docs.map((d) => ({
      id: d.id,
      title: d.title,
      description: d.description ?? "",
      requirements: d.requirements ?? "",
      file: fileInfo(d.file),
      submitted: d._count.tenants,
    }));
    return { success: true as const, data: list };
  } catch (e) {
    return errorOf(e, "Couldn't load the documents.");
  }
}

export type RequiredDocumentInput = {
  /** Empty for a new document. */
  id?: string;
  title: string;
  description: string;
  requirements: string;
  /** A newly uploaded form. Leave out to keep the one on file. */
  file?: StoredDocument;
  removeFile?: boolean;
};

/** Adds a document to the list, or changes one, and tells the incoming tenants. */
export async function saveRequiredDocumentAction(input: RequiredDocumentInput) {
  try {
    const staff = await staffOnly();
    const title = String(input?.title ?? "").trim();
    const description = String(input?.description ?? "").trim();
    const requirements = String(input?.requirements ?? "").replace(/\r\n/g, "\n").trim();
    if (title.length < 2) return fail("Enter the document title.");
    if (title.length > TITLE_MAX) return fail(`Keep the title to ${TITLE_MAX} characters.`);
    if (description.length > DESCRIPTION_MAX) return fail(`Keep the description to ${DESCRIPTION_MAX} characters.`);
    if (requirements.length > REQUIREMENTS_MAX) return fail(`Keep the requirements to ${REQUIREMENTS_MAX} characters.`);

    const old = input.id
      ? await prisma.requiredDocument.findUnique({ where: { id: String(input.id) } })
      : null;
    if (input.id && !old) return fail("This document was deleted.");

    const file = input.file ? storedDocument(input.file) : null;
    if (input.file && !file) return fail("This file can't be used. Upload it again.");
    const formChanged = !!file || !!input.removeFile;

    const data = {
      title,
      description: description || null,
      requirements: requirements || null,
      ...(file ? { file } : input.removeFile ? { file: Prisma.DbNull } : {}),
    };
    const saved = old
      ? await prisma.requiredDocument.update({ where: { id: old.id }, data })
      : await prisma.requiredDocument.create({ data: { ...data, createdById: staff.id } });
    await askIncomingTenants();
    // Told about a new document, not about an edit.
    const waiting = old
      ? []
      : await prisma.requiredDocumentTenant.findMany({
          where: { documentId: saved.id, tenant: INCOMING_TENANT },
          select: { tenant: { select: { userId: true } } },
        });

    await recordAudit(staff.id, {
      area: "TENANTS",
      action: old ? "CHANGED" : "CREATED",
      targetId: saved.id,
      summary: `${old ? "Changed" : "Added"} the required document ${title}`,
    });

    after(async () => {
      if (old && formChanged) await removeFiles([old.file]);
      if (!waiting.length) return;
      await notify("MERCHANT_APPLICATION_UPDATE", {
        recipients: waiting.map((w) => w.tenant.userId),
        title: `Document needed: ${title}`,
        message: `The mall office asks for your ${title}. Upload it in Documents.`,
        link: TENANT_PAGE,
      });
    });
    refreshPages();
    return { success: true as const, told: waiting.length };
  } catch (e) {
    return errorOf(e, "Couldn't save the document. Please try again.");
  }
}

/** Removes a document, everyone it was assigned to, and the files they sent. */
export async function deleteRequiredDocumentAction(id: string) {
  try {
    const staff = await staffOnly();
    const doc = await prisma.requiredDocument.findUnique({
      where: { id: String(id) },
      include: { tenants: { select: { file: true } } },
    });
    if (!doc) return fail("This document was already deleted.");
    await prisma.requiredDocument.delete({ where: { id: doc.id } });
    const files = doc.tenants.map((t) => t.file).filter(Boolean);
    await recordAudit(staff.id, {
      area: "TENANTS",
      action: "DELETED",
      targetId: doc.id,
      summary: `Deleted the required document ${doc.title}${
        files.length ? ` and ${files.length} submitted file${files.length === 1 ? "" : "s"}` : ""
      }`,
    });
    after(() => removeFiles([doc.file, ...files]));
    refreshPages();
    return { success: true as const };
  } catch (e) {
    return errorOf(e, "Couldn't delete the document. Please try again.");
  }
}

/** Examples on the Documents page the office deleted, by title. */
export async function getDeletedExamplesAction() {
  try {
    await staffOnly();
    return { success: true as const, data: await getDeletedExamples() };
  } catch (e) {
    return errorOf(e, "Couldn't load the examples.");
  }
}

/** Takes an example off the Documents page. Required documents are not touched. */
export async function deleteExampleAction(title: string) {
  try {
    const staff = await staffOnly();
    if (!RECOMMENDED_DOCUMENTS.some((r) => r.title === title)) return fail("This example doesn't exist.");
    await addDeletedExample(title);
    await recordAudit(staff.id, { area: "TENANTS", action: "DELETED", summary: `Deleted ${title} from the recommended documents` });
    revalidatePath(ADMIN_PAGE);
    return { success: true as const };
  } catch (e) {
    return errorOf(e, "Couldn't delete the example. Please try again.");
  }
}

/** Brings back one deleted example, or all of them. */
export async function restoreExamplesAction(title?: string) {
  try {
    const staff = await staffOnly();
    const one = title === undefined ? null : String(title);
    if (one !== null && !RECOMMENDED_DOCUMENTS.some((r) => r.title === one)) return fail("This example doesn't exist.");
    await clearDeletedExample(one);
    await recordAudit(staff.id, {
      area: "TENANTS",
      action: "CHANGED",
      summary: one ? `Brought back ${one} to the recommended documents` : "Brought back every recommended document",
    });
    revalidatePath(ADMIN_PAGE);
    return { success: true as const };
  } catch (e) {
    return errorOf(e, "Couldn't bring it back. Please try again.");
  }
}

/**
 * Accepts a tenant's copy, or sends it back with a reason. `submittedAt` is the
 * copy the office looked at: a newer upload has to be looked at first.
 */
export async function reviewRequiredDocumentAction(
  assignmentId: string,
  submittedAt: string,
  decision: "ACCEPTED" | "RETURNED",
  reason = "",
) {
  try {
    const staff = await staffOnly();
    if (decision !== "ACCEPTED" && decision !== "RETURNED") return fail("Unknown decision.");
    const accepted = decision === "ACCEPTED";
    const why = String(reason ?? "").trim().slice(0, RETURN_REASON_MAX);
    if (!accepted && why.length < 3) return fail("Say what needs fixing, so the tenant knows what to upload.");
    const seen = new Date(String(submittedAt));
    if (Number.isNaN(seen.getTime())) return fail("There's no file to check yet.");
    const row = await prisma.requiredDocumentTenant.findUnique({
      where: { id: String(assignmentId) },
      include: { document: { select: { title: true } }, tenant: { select: { userId: true, shopName: true } } },
    });
    if (!row) return fail("This document was deleted.");
    const { count } = await prisma.requiredDocumentTenant.updateMany({
      where: { id: row.id, submittedAt: seen, status: { in: accepted ? ["SUBMITTED"] : ["SUBMITTED", "ACCEPTED"] } },
      data: { status: decision, returnedReason: accepted ? null : why, reviewedAt: systemNow() },
    });
    if (!count) return fail("This document changed since you opened it. Open the new file first.");

    const { title } = row.document;
    await recordAudit(staff.id, {
      area: "TENANTS",
      action: accepted ? "APPROVED" : "REJECTED",
      targetId: row.tenantId,
      summary: `${accepted ? "Accepted" : "Sent back"} the ${title} of ${row.tenant.shopName || "a tenant"}${accepted ? "" : `: ${why}`}`,
    });
    after(() =>
      notify("MERCHANT_APPLICATION_UPDATE", {
        recipients: [row.tenant.userId],
        title: accepted ? `${title} accepted` : `Please upload your ${title} again`,
        message: accepted ? `The mall office accepted your ${title}.` : `The mall office checked your ${title}: ${why}`,
        link: TENANT_PAGE,
      }),
    );
    refreshPages();
    return { success: true as const };
  } catch (e) {
    return errorOf(e, "Couldn't save your decision. Please try again.");
  }
}

/** The office adds a copy itself, for example a paper one handed in. It counts as accepted. */
export async function uploadForTenantAction(assignmentId: string, input: StoredDocument) {
  try {
    const staff = await staffOnly();
    const file = storedDocument(input);
    if (!file) return fail("This file can't be used. Upload it again.");
    const row = await prisma.requiredDocumentTenant.findUnique({
      where: { id: String(assignmentId) },
      include: { document: { select: { title: true } }, tenant: { select: { shopName: true, userId: true } } },
    });
    if (!row) return fail("This document was deleted.");
    const now = systemNow();
    const { count } = await prisma.requiredDocumentTenant.updateMany({
      where: { id: row.id, status: { in: ["WAITING", "RETURNED"] }, submittedAt: row.submittedAt },
      data: { file, submittedAt: now, status: "ACCEPTED", returnedReason: null, reviewedAt: now },
    });
    if (!count) return fail("The tenant just sent a file. Open it first.");
    await recordAudit(staff.id, {
      area: "TENANTS",
      action: "RECORDED",
      targetId: row.tenantId,
      summary: `Uploaded the ${row.document.title} for ${row.tenant.shopName || "a tenant"}`,
    });
    after(async () => {
      await removeFiles([row.file]);
      await notify("MERCHANT_APPLICATION_UPDATE", {
        recipients: [row.tenant.userId],
        title: `${row.document.title} on file`,
        message: `The mall office added your ${row.document.title}. You don't need to upload it.`,
        link: TENANT_PAGE,
      });
    });
    refreshPages();
    return { success: true as const };
  } catch (e) {
    return errorOf(e, "Couldn't save the file. Please try again.");
  }
}

/** Mall office: a 5-minute link to the attached form. */
export async function openRequiredFormAction(id: string) {
  try {
    await staffOnly();
    const row = await prisma.requiredDocument.findUnique({ where: { id: String(id) }, select: { file: true } });
    const file = fileOf(row?.file);
    if (!file) return fail("There's no file to open.");
    return { success: true as const, url: await privateFileUrl(file.url, file.key) };
  } catch (e) {
    return errorOf(e, "Couldn't open the file.");
  }
}

export type MyRequiredDocument = {
  id: string;
  title: string;
  description: string;
  requirements: string;
  /** The form the office attached. */
  form: FileInfo | null;
  status: RequiredDocStatus;
  file: FileInfo | null;
  submittedAt: string | null;
  returnedReason: string | null;
};

/** Tenant owner: what the mall office asks this tenant for, by name. */
export async function getMyRequiredDocumentsAction() {
  try {
    const owner = await requireTenantOwner();
    if (owner.status === "PENDING") await askIncomingTenants(owner.id);
    const rows = await prisma.requiredDocumentTenant.findMany({
      where: { tenantId: owner.id },
      include: { document: true },
    });
    const list: MyRequiredDocument[] = rows
      .map((r) => ({
        id: r.id,
        title: r.document.title,
        description: r.document.description ?? "",
        requirements: r.document.requirements ?? "",
        form: fileInfo(r.document.file),
        status: r.status as RequiredDocStatus,
        file: fileInfo(r.file),
        submittedAt: r.submittedAt?.toISOString() ?? null,
        returnedReason: r.returnedReason,
      }))
      .sort((a, b) => a.title.localeCompare(b.title));
    return { success: true as const, data: list };
  } catch (e) {
    return errorOf(e, "Couldn't load the documents the mall office asked for.");
  }
}

/** Tenant owner: a 5-minute link to the office's form, or to their own copy. */
export async function openMyRequiredDocumentAction(kind: "FORM" | "COPY", id: string) {
  try {
    const owner = await requireTenantOwner();
    const row = await prisma.requiredDocumentTenant.findFirst({
      where: { id: String(id), tenantId: owner.id },
      select: { file: true, document: { select: { file: true } } },
    });
    const file = fileOf(kind === "FORM" ? row?.document.file : row?.file);
    if (!file) return fail("There's no file to open.");
    return { success: true as const, url: await privateFileUrl(file.url, file.key) };
  } catch (e) {
    return errorOf(e, "Couldn't open the file.");
  }
}

/** Tenant owner: sends a copy, or replaces one the office hasn't accepted. */
export async function submitRequiredDocumentAction(id: string, input: StoredDocument) {
  try {
    const owner = await requireTenantOwner();
    const file = storedDocument(input);
    if (!file) return fail("This file can't be used. Upload it again.");
    const row = await prisma.requiredDocumentTenant.findFirst({
      where: { id: String(id), tenantId: owner.id },
      include: { document: { select: { title: true } } },
    });
    if (!row) return fail("The mall office no longer asks for this document.");
    const { count } = await prisma.requiredDocumentTenant.updateMany({
      where: { id: row.id, status: { not: "ACCEPTED" }, submittedAt: row.submittedAt },
      data: { file, submittedAt: systemNow(), status: "SUBMITTED", returnedReason: null, reviewedAt: null },
    });
    if (!count) return fail("The mall office already accepted this document.");
    after(async () => {
      await removeFiles([row.file]);
      // Waiting for verification, and this upload completed the list.
      const tenant =
        owner.status === "PENDING"
          ? await prisma.tenant.findUnique({
              where: { id: owner.id },
              select: { documents: true, requiredDocuments: { select: { status: true, document: { select: { title: true } } } } },
            })
          : null;
      const ready =
        !!tenant &&
        documentCheck(
          Array.isArray(tenant.documents) ? (tenant.documents as TenantDocument[]) : [],
          toPHDateInput(systemNow()),
          tenant.requiredDocuments.map((a) => ({ title: a.document.title, status: a.status })),
        ).ready;
      const shop = owner.shopName || "A tenant";
      await notify("NEW_TENANT_APPLICATION", {
        roles: ["ADMIN"],
        title: `${ready ? "Ready to verify" : "Document to check"}: ${owner.shopName || "Tenant"}`,
        message: ready
          ? `${shop} submitted every required document. Check them, then verify the account.`
          : `${shop} ${row.file ? "replaced" : "submitted"} their ${row.document.title}.`,
        link: `/admindashboard/tenant-monitoring?tenant=${owner.id}`,
      });
    });
    refreshPages();
    return { success: true as const };
  } catch (e) {
    return errorOf(e, "Couldn't send the document. Please try again.");
  }
}
