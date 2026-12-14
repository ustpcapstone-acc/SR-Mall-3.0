"use server";

/**
 * A tenant's business documents (DTI or SEC, BIR 2303, ID, business permit):
 * the owner can see and replace them, and the mall office is told.
 */
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { prisma } from "@srmall/database";
import { AccessDenied } from "@/lib/auth-server";
import { requireTenantOwner } from "@/lib/workspace-server";
import { notify } from "@/lib/notify";
import { privateFileUrl, destroyFile } from "@/lib/upload-server";
import { formatPHDate, toPHDateInput } from "@/lib/ph-date";
import {
  TENANT_DOCUMENTS,
  TENANT_DOC_FOLDER,
  YMD_RE,
  documentCheck,
  isValidDocument,
  type TenantDocType,
  type TenantDocument,
} from "@/lib/tenant-onboarding";

type Fail = { success: false; error: string };
const fail = (error: string): Fail => ({ success: false, error });
const errorOf = (e: unknown, fallback: string): Fail => {
  if (e instanceof AccessDenied) return fail(e.message);
  console.error("[TENANT_DOCUMENTS]", e);
  return fail(fallback);
};

const docsOf = (value: unknown) => (Array.isArray(value) ? (value as TenantDocument[]) : []);

export type MyDocument = {
  type: TenantDocType;
  label: string;
  help: string;
  required: boolean;
  file: { name: string; size: number; uploadedAt: string | null; expiresOn: string | null } | null;
};

/** The signed-in owner's documents, one row per kind we ask for. */
export async function getMyDocumentsAction() {
  try {
    const tenant = await requireTenantOwner();
    const row = await prisma.tenant.findUnique({ where: { id: tenant.id }, select: { documents: true } });
    const docs = docsOf(row?.documents);
    const list: MyDocument[] = TENANT_DOCUMENTS.map((t) => {
      const d = docs.find((x) => x.type === t.type);
      return {
        type: t.type,
        label: t.label,
        help: t.help,
        required: t.required,
        file: d ? { name: d.name, size: d.size, uploadedAt: d.uploadedAt ?? null, expiresOn: d.expiresOn ?? null } : null,
      };
    });
    return { success: true as const, data: { list, check: documentCheck(docs, toPHDateInput(new Date())) } };
  } catch (e) {
    return errorOf(e, "Couldn't load your documents.");
  }
}

/** A 5-minute link to one of the owner's own documents. */
export async function openMyDocumentAction(type: string) {
  try {
    const tenant = await requireTenantOwner();
    const row = await prisma.tenant.findUnique({ where: { id: tenant.id }, select: { documents: true } });
    const doc = docsOf(row?.documents).find((d) => d.type === type);
    if (!doc) return fail("Document not found.");
    return { success: true as const, url: await privateFileUrl(doc.url, doc.key) };
  } catch (e) {
    return errorOf(e, "Couldn't open the document.");
  }
}

/** Adds or replaces one document. A business permit needs its expiry date. */
export async function saveMyDocumentAction(input: TenantDocument) {
  try {
    const tenant = await requireTenantOwner();
    const kind = TENANT_DOCUMENTS.find((t) => t.type === input?.type);
    if (!kind) return fail("Unknown document.");
    const doc: TenantDocument = {
      type: kind.type,
      name: String(input.name ?? "").slice(0, 200) || "document",
      url: String(input.url ?? ""),
      ...(input.key ? { key: String(input.key) } : {}),
      mime: String(input.mime ?? ""),
      size: Number(input.size),
      uploadedAt: new Date().toISOString(),
    };
    if (!isValidDocument(doc)) return fail("This file can't be used. Upload it again.");
    if (kind.type === "BUSINESS_PERMIT") {
      const expiresOn = String(input.expiresOn ?? "");
      if (!YMD_RE.test(expiresOn) || Number.isNaN(Date.parse(expiresOn))) return fail("Enter the date the permit expires.");
      if (expiresOn < toPHDateInput(new Date())) return fail("This permit has already expired. Upload the renewed one.");
      doc.expiresOn = expiresOn;
    }

    const row = await prisma.tenant.findUnique({ where: { id: tenant.id }, select: { documents: true } });
    const docs = docsOf(row?.documents);
    const old = docs.find((d) => d.type === kind.type);
    await prisma.tenant.update({
      where: { id: tenant.id },
      data: { documents: [...docs.filter((d) => d.type !== kind.type), doc] },
    });

    after(async () => {
      // The old file is no longer needed once the new one is saved.
      if (old?.key && old.key !== doc.key) await destroyFile(old.key, [TENANT_DOC_FOLDER]).catch(() => false);
      await notify("NEW_TENANT_APPLICATION", {
        roles: ["ADMIN"],
        title: `${old ? "Document updated" : "Document added"}: ${tenant.shopName || "Tenant"}`,
        message: `${tenant.shopName || "A tenant"} ${old ? "replaced" : "uploaded"} their ${kind.label}${
          doc.expiresOn ? `, valid until ${formatPHDate(`${doc.expiresOn}T00:00:00+08:00`)}` : ""
        }.`,
        link: "/admindashboard/tenant-monitoring",
      });
    });
    revalidatePath("/tenantdashboard/documents");
    revalidatePath("/admindashboard/tenant-monitoring");
    return { success: true as const };
  } catch (e) {
    return errorOf(e, "Couldn't save the document. Please try again.");
  }
}
