"use server";

/**
 * Document Management. The mall office creates a document it needs, with its
 * requirements, deadline and (if it likes) a form to fill in, and assigns it to
 * tenants. Each tenant uploads a copy from their Documents page; the office
 * accepts it or sends it back with a reason.
 */
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { Prisma, prisma } from "@srmall/database";
import { AccessDenied } from "@/lib/auth-server";
import { requireStaffAny } from "@/lib/action-guard";
import { requireTenantOwner } from "@/lib/workspace-server";
import { notify } from "@/lib/notify";
import { recordAudit } from "@/lib/audit-server";
import { destroyFile, privateFileUrl } from "@/lib/upload-server";
import { formatPHDate, toPHDateInput } from "@/lib/ph-date";
import { systemNow } from "@/lib/clock";
import { RETURN_REASON_MAX, TENANT_DOC_FOLDER, YMD_RE } from "@/lib/tenant-onboarding";
import {
  DESCRIPTION_MAX,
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
  return fail(fallback);
};

const TENANT_PAGE = "/tenantdashboard/documents";
const ADMIN_PAGE = "/admindashboard/documents";

const staffOnly = () => requireStaffAny("tenant_monitoring");
const dateText = (ymd: string) => formatPHDate(`${ymd}T00:00:00+08:00`);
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
};

/** Tenant accounts that can sign in and upload (a customer still applying can't). */
const CAN_ASSIGN = { status: { in: ["ACTIVE", "PENDING"] }, user: { role: "TENANT" } } satisfies Prisma.TenantWhereInput;

type FileInfo = { name: string; size: number };

export type AssignedTenant = {
  id: string;
  tenantId: string;
  shopName: string;
  ownerName: string;
  status: RequiredDocStatus;
  file: FileInfo | null;
  submittedAt: string | null;
  returnedReason: string | null;
};

export type AdminRequiredDocument = {
  id: string;
  title: string;
  description: string;
  requirements: string;
  dueOn: string | null;
  file: FileInfo | null;
  tenants: AssignedTenant[];
};

export type TenantOption = { id: string; shopName: string; ownerName: string };

/** Everything on the admin Documents page. */
export async function getRequiredDocumentsAction() {
  try {
    await staffOnly();
    const who = { shopName: true, user: { select: { name: true, email: true } } } as const;
    const [docs, tenants] = await Promise.all([
      prisma.requiredDocument.findMany({
        orderBy: { createdAt: "desc" },
        include: { tenants: { include: { tenant: { select: who } } } },
      }),
      prisma.tenant.findMany({ where: CAN_ASSIGN, select: { id: true, ...who }, orderBy: { shopName: "asc" } }),
    ]);
    const list: AdminRequiredDocument[] = docs.map((d) => ({
      id: d.id,
      title: d.title,
      description: d.description ?? "",
      requirements: d.requirements ?? "",
      dueOn: d.dueOn,
      file: fileInfo(d.file),
      tenants: d.tenants
        .map((t) => ({
          id: t.id,
          tenantId: t.tenantId,
          shopName: t.tenant.shopName || "Unnamed shop",
          ownerName: t.tenant.user.name || t.tenant.user.email,
          status: t.status as RequiredDocStatus,
          file: fileInfo(t.file),
          submittedAt: t.submittedAt?.toISOString() ?? null,
          returnedReason: t.returnedReason,
        }))
        .sort((a, b) => a.shopName.localeCompare(b.shopName)),
    }));
    const options: TenantOption[] = tenants.map((t) => ({
      id: t.id,
      shopName: t.shopName || "Unnamed shop",
      ownerName: t.user.name || t.user.email,
    }));
    return { success: true as const, data: { list, tenants: options } };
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
  /** YYYY-MM-DD, or empty for no deadline. */
  dueOn: string;
  tenantIds: string[];
  /** A newly uploaded form. Leave out to keep the one on file. */
  file?: StoredDocument;
  removeFile?: boolean;
};

/** Adds a document, or changes one, and tells the tenants it concerns. */
export async function saveRequiredDocumentAction(input: RequiredDocumentInput) {
  try {
    const staff = await staffOnly();
    const title = String(input?.title ?? "").trim();
    const description = String(input?.description ?? "").trim();
    const requirements = String(input?.requirements ?? "").replace(/\r\n/g, "\n").trim();
    const dueOn = String(input?.dueOn ?? "").trim() || null;
    if (title.length < 2) return fail("Enter the document title.");
    if (title.length > TITLE_MAX) return fail(`Keep the title to ${TITLE_MAX} characters.`);
    if (description.length > DESCRIPTION_MAX) return fail(`Keep the description to ${DESCRIPTION_MAX} characters.`);
    if (requirements.length > REQUIREMENTS_MAX) return fail(`Keep the requirements to ${REQUIREMENTS_MAX} characters.`);
    if (dueOn && (!YMD_RE.test(dueOn) || Number.isNaN(Date.parse(dueOn)))) return fail("Choose a valid deadline.");

    const old = input.id
      ? await prisma.requiredDocument.findUnique({ where: { id: String(input.id) }, include: { tenants: true } })
      : null;
    if (input.id && !old) return fail("This document was deleted.");
    const newDeadline = !!dueOn && dueOn !== old?.dueOn;
    if (newDeadline && dueOn < toPHDateInput(systemNow())) return fail("The deadline can't be in the past.");

    const file = input.file ? storedDocument(input.file) : null;
    if (input.file && !file) return fail("This file can't be used. Upload it again.");
    const formChanged = !!file || !!input.removeFile;

    const asked = [...new Set((Array.isArray(input.tenantIds) ? input.tenantIds : []).map(String))];
    const already = new Set((old?.tenants ?? []).map((t) => t.tenantId));
    const added = await prisma.tenant.findMany({
      where: { AND: [CAN_ASSIGN, { id: { in: asked.filter((id) => !already.has(id)) } }] },
      select: { id: true, userId: true },
    });

    const data = {
      title,
      description: description || null,
      requirements: requirements || null,
      dueOn,
      ...(file ? { file } : input.removeFile ? { file: Prisma.DbNull } : {}),
    };
    const saved = await prisma.$transaction(async (tx) => {
      const doc = old
        ? await tx.requiredDocument.update({ where: { id: old.id }, data })
        : await tx.requiredDocument.create({ data: { ...data, createdById: staff.id } });
      // A tenant who already sent a file stays, so their copy is never lost here.
      if (old) {
        await tx.requiredDocumentTenant.deleteMany({
          where: { documentId: old.id, submittedAt: null, tenantId: { notIn: asked } },
        });
      }
      if (added.length) {
        await tx.requiredDocumentTenant.createMany({
          data: added.map((t) => ({ documentId: doc.id, tenantId: t.id })),
          skipDuplicates: true,
        });
      }
      return doc;
    });

    await recordAudit(staff.id, {
      area: "TENANTS",
      action: old ? "CHANGED" : "CREATED",
      targetId: saved.id,
      summary: `${old ? "Changed" : "Added"} the required document ${title}${
        added.length ? `, assigned to ${added.length} tenant${added.length === 1 ? "" : "s"}` : ""
      }`,
    });

    after(async () => {
      if (old && formChanged) await removeFiles([old.file]);
      if (added.length) {
        await notify("MERCHANT_APPLICATION_UPDATE", {
          recipients: added.map((t) => t.userId),
          title: `Document needed: ${title}`,
          message: `The mall office asks for your ${title}.${dueOn ? ` Submit it by ${dateText(dueOn)}.` : ""} Upload it in Documents.`,
          link: TENANT_PAGE,
        });
      }
      if (old && newDeadline) {
        const waiting = await prisma.requiredDocumentTenant.findMany({
          where: {
            documentId: old.id,
            status: { in: ["WAITING", "RETURNED"] },
            tenantId: { notIn: added.map((t) => t.id) },
          },
          select: { tenant: { select: { userId: true } } },
        });
        if (waiting.length) {
          await notify("MERCHANT_APPLICATION_UPDATE", {
            recipients: waiting.map((w) => w.tenant.userId),
            title: `New deadline: ${title}`,
            message: `Please submit your ${title} by ${dateText(dueOn)}.`,
            link: TENANT_PAGE,
          });
        }
      }
    });
    refreshPages();
    return { success: true as const, id: saved.id };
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

/** Mall office: a 5-minute link to the attached form, or to a tenant's copy. */
export async function openRequiredDocumentAction(kind: "FORM" | "COPY", id: string) {
  try {
    await staffOnly();
    const row =
      kind === "FORM"
        ? await prisma.requiredDocument.findUnique({ where: { id: String(id) }, select: { file: true } })
        : await prisma.requiredDocumentTenant.findUnique({ where: { id: String(id) }, select: { file: true } });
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
  dueOn: string | null;
  /** The form the office attached. */
  form: FileInfo | null;
  status: RequiredDocStatus;
  file: FileInfo | null;
  submittedAt: string | null;
  returnedReason: string | null;
};

/** Tenant owner: what the mall office asked this tenant for, soonest deadline first. */
export async function getMyRequiredDocumentsAction() {
  try {
    const owner = await requireTenantOwner();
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
        dueOn: r.document.dueOn,
        form: fileInfo(r.document.file),
        status: r.status as RequiredDocStatus,
        file: fileInfo(r.file),
        submittedAt: r.submittedAt?.toISOString() ?? null,
        returnedReason: r.returnedReason,
      }))
      .sort((a, b) => (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999") || a.title.localeCompare(b.title));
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
      await notify("NEW_TENANT_APPLICATION", {
        roles: ["ADMIN"],
        title: `Document to check: ${owner.shopName || "Tenant"}`,
        message: `${owner.shopName || "A tenant"} ${row.file ? "replaced" : "submitted"} their ${row.document.title}.`,
        link: ADMIN_PAGE,
      });
    });
    refreshPages();
    return { success: true as const };
  } catch (e) {
    return errorOf(e, "Couldn't send the document. Please try again.");
  }
}
