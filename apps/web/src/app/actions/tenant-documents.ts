"use server";

/**
 * A tenant's business documents (DTI or SEC, BIR 2303, ID, business permit).
 *
 * Uploaded after signing up: from the tenant dashboard Home, or, for a customer
 * whose application is waiting, from the Become a Tenant page. The mall office
 * checks them, can send one back with a reason, and verifies the account
 * (approveTenantAction) once everything required is in.
 */
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { prisma } from "@srmall/database";
import { AccessDenied, currentAccount } from "@/lib/auth-server";
import { requireStaffAny } from "@/lib/action-guard";
import { requireTenantOwner } from "@/lib/workspace-server";
import { notify } from "@/lib/notify";
import { recordAudit } from "@/lib/audit-server";
import { privateFileUrl, destroyFile } from "@/lib/upload-server";
import { formatPHDate, toPHDateInput } from "@/lib/ph-date";
import {
  RETURN_REASON_MAX,
  TENANT_DOCUMENTS,
  TENANT_DOC_FOLDER,
  YMD_RE,
  documentCheck,
  isValidDocument,
  type TenantDocType,
  type TenantDocument,
} from "@/lib/tenant-onboarding";
import { systemNow } from "@/lib/clock";

type Fail = { success: false; error: string };
const fail = (error: string): Fail => ({ success: false, error });
const errorOf = (e: unknown, fallback: string): Fail => {
  if (e instanceof AccessDenied) return fail(e.message);
  console.error("[TENANT_DOCUMENTS]", e);
  return fail(fallback);
};

const docsOf = (value: unknown) => (Array.isArray(value) ? (value as TenantDocument[]) : []);

/**
 * Whose documents these are: the signed-in tenant owner, or a customer whose
 * tenant application is still waiting (their account becomes a tenant account
 * only once verified, so they can't open the tenant dashboard yet).
 */
async function documentOwner() {
  const account = await currentAccount();
  if (account?.type === "CUSTOMER") {
    if (account.isBlacklisted) throw new AccessDenied("Your account is restricted. Please contact the management office.");
    const tenant = await prisma.tenant.findUnique({
      where: { userId: account.id },
      select: { id: true, userId: true, shopName: true, status: true },
    });
    if (tenant?.status === "PENDING") return tenant;
    throw new AccessDenied("Please sign in as a tenant.");
  }
  return requireTenantOwner();
}

export type MyDocument = {
  type: TenantDocType;
  label: string;
  help: string;
  required: boolean;
  file: {
    name: string;
    size: number;
    uploadedAt: string | null;
    expiresOn: string | null;
    /** Why the mall office sent it back, when it did. */
    returnedReason: string | null;
  } | null;
};

/** The owner's documents, one row per kind we ask for, and whether the account is verified. */
export async function getMyDocumentsAction() {
  try {
    const owner = await documentOwner();
    const row = await prisma.tenant.findUnique({ where: { id: owner.id }, select: { documents: true, status: true } });
    const docs = docsOf(row?.documents);
    const list: MyDocument[] = TENANT_DOCUMENTS.map((t) => {
      const d = docs.find((x) => x.type === t.type);
      return {
        type: t.type,
        label: t.label,
        help: t.help,
        required: t.required,
        file: d
          ? {
              name: d.name,
              size: d.size,
              uploadedAt: d.uploadedAt ?? null,
              expiresOn: d.expiresOn ?? null,
              returnedReason: d.returned?.reason ?? null,
            }
          : null,
      };
    });
    return {
      success: true as const,
      data: {
        list,
        check: documentCheck(docs, toPHDateInput(systemNow())),
        /** ACTIVE: the mall office verified the account. */
        verified: row?.status === "ACTIVE",
      },
    };
  } catch (e) {
    return errorOf(e, "Couldn't load your documents.");
  }
}

/** A 5-minute link to one of the owner's own documents. */
export async function openMyDocumentAction(type: string) {
  try {
    const owner = await documentOwner();
    const row = await prisma.tenant.findUnique({ where: { id: owner.id }, select: { documents: true } });
    const doc = docsOf(row?.documents).find((d) => d.type === type);
    if (!doc) return fail("Document not found.");
    return { success: true as const, url: await privateFileUrl(doc.url, doc.key) };
  } catch (e) {
    return errorOf(e, "Couldn't open the document.");
  }
}

/** Adds or replaces one document (which also clears a "sent back"). A business permit needs its expiry date. */
export async function saveMyDocumentAction(input: TenantDocument) {
  try {
    const owner = await documentOwner();
    const kind = TENANT_DOCUMENTS.find((t) => t.type === input?.type);
    if (!kind) return fail("Unknown document.");
    const doc: TenantDocument = {
      type: kind.type,
      name: String(input.name ?? "").slice(0, 200) || "document",
      url: String(input.url ?? ""),
      ...(input.key ? { key: String(input.key) } : {}),
      mime: String(input.mime ?? ""),
      size: Number(input.size),
      uploadedAt: systemNow().toISOString(),
    };
    if (!isValidDocument(doc)) return fail("This file can't be used. Upload it again.");
    if (kind.type === "BUSINESS_PERMIT") {
      const expiresOn = String(input.expiresOn ?? "");
      if (!YMD_RE.test(expiresOn) || Number.isNaN(Date.parse(expiresOn))) return fail("Enter the date the permit expires.");
      if (expiresOn < toPHDateInput(systemNow())) return fail("This permit has already expired. Upload the renewed one.");
      doc.expiresOn = expiresOn;
    }

    const row = await prisma.tenant.findUnique({ where: { id: owner.id }, select: { documents: true, status: true } });
    const docs = docsOf(row?.documents);
    const old = docs.find((d) => d.type === kind.type);
    const next = [...docs.filter((d) => d.type !== kind.type), doc];
    await prisma.tenant.update({ where: { id: owner.id }, data: { documents: next } });
    // Waiting for verification, and this upload completed the list.
    const nowReady = row?.status === "PENDING" && documentCheck(next, toPHDateInput(systemNow())).ready;

    after(async () => {
      // The old file is no longer needed once the new one is saved.
      if (old?.key && old.key !== doc.key) await destroyFile(old.key, [TENANT_DOC_FOLDER]).catch(() => false);
      await notify("NEW_TENANT_APPLICATION", {
        roles: ["ADMIN"],
        title: nowReady
          ? `Ready to verify: ${owner.shopName || "Tenant"}`
          : `${old ? "Document updated" : "Document added"}: ${owner.shopName || "Tenant"}`,
        message: nowReady
          ? `${owner.shopName || "A tenant"} uploaded every required document. Check them and verify the account in Tenant Monitoring.`
          : `${owner.shopName || "A tenant"} ${old ? "replaced" : "uploaded"} their ${kind.label}${
              doc.expiresOn ? `, valid until ${formatPHDate(`${doc.expiresOn}T00:00:00+08:00`)}` : ""
            }.`,
        link: "/admindashboard/tenant-monitoring",
      });
    });
    revalidatePath("/tenantdashboard/documents");
    revalidatePath("/tenantdashboard/home");
    revalidatePath("/admindashboard/tenant-monitoring");
    return { success: true as const, ready: nowReady };
  } catch (e) {
    return errorOf(e, "Couldn't save the document. Please try again.");
  }
}

/**
 * Mall office: send one document back with a reason (blurry, expired, wrong
 * file). The tenant sees it marked on their Home and uploads it again; the
 * account can't be verified until they do.
 */
export async function returnTenantDocumentAction(tenantId: string, type: string, reason: string) {
  try {
    const staff = await requireStaffAny("tenant_monitoring");
    const why = String(reason ?? "").trim().slice(0, RETURN_REASON_MAX);
    if (why.length < 3) return fail("Say what needs fixing, so the tenant knows what to upload.");
    const kind = TENANT_DOCUMENTS.find((t) => t.type === type);
    if (!kind) return fail("Unknown document.");

    const tenant = await prisma.tenant.findUnique({
      where: { id: String(tenantId) },
      select: { id: true, userId: true, shopName: true, status: true, documents: true, user: { select: { role: true } } },
    });
    if (!tenant) return fail("Tenant not found.");
    const docs = docsOf(tenant.documents);
    if (!docs.some((d) => d.type === kind.type)) return fail("There's no file to send back yet.");
    const next = docs.map((d) => (d.type === kind.type ? { ...d, returned: { reason: why, at: systemNow().toISOString() } } : d));
    await prisma.tenant.update({ where: { id: tenant.id }, data: { documents: next } });

    await recordAudit(staff.id, {
      area: "TENANTS",
      action: "REJECTED",
      targetId: tenant.id,
      summary: `Sent back the ${kind.label} of ${tenant.shopName || "a tenant"}: ${why}`,
    });
    after(() =>
      notify("MERCHANT_APPLICATION_UPDATE", {
        recipients: [tenant.userId],
        title: `Please upload your ${kind.label} again`,
        message: `The mall office checked your ${kind.label}: ${why}`,
        // A customer whose application waits uploads from the Become a Tenant page.
        link: tenant.user?.role !== "TENANT" ? "/become-a-tenant" : tenant.status === "PENDING" ? "/tenantdashboard/home" : "/tenantdashboard/documents",
      }),
    );
    revalidatePath("/admindashboard/tenant-monitoring");
    return { success: true as const };
  } catch (e) {
    return errorOf(e, "Couldn't send the document back. Please try again.");
  }
}
