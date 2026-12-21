"use server";

/**
 * Leasing: tenants request spaces, staff approve them after the tenant pays on
 * site (which creates the lease and a paid e-invoice), staff record renewals,
 * and both sides read e-invoices. Every action checks the signed-in account.
 */
import { auditChanges, auditFacts } from "@/lib/audit";
import { auditEntry, auditedIfChanged, auditor } from "@/lib/audit-server";
import { previousShopOfUnit, shopNames } from "@/lib/shops";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { prisma, type Prisma } from "@srmall/database";
import { CUSTOMER_ROLES } from "@/lib/account-roles";
import { cancelInvitations } from "@/lib/account-roles-server";
import { recordTenantExit } from "@/lib/tenant-history";
import { floorLabel } from "@/lib/floors";
import { listFloors } from "@/lib/floors-server";
import { AccessDenied, currentAccount, forgetAccount, requireStaff } from "@/lib/auth-server";
import { notify } from "@/lib/notify";
import { phDayStart, formatPHDate } from "@/lib/ph-date";
import { TENANT_DOCUMENTS, type TenantDocument } from "@/lib/tenant-onboarding";
import {
  MAX_MONTHS,
  PAYMENT_METHODS,
  TERM_CHOICES,
  addDays,
  addMonths,
  daysUntil,
  cleanSettings,
  graceEndDate,
  invoiceStatus,
  peso,
  renewalStage,
  type EInvoiceStatus,
  type InvoiceLine,
  type LeaseSettingsData,
  type RenewalStage,
} from "@/lib/leasing";
import {
  createPaidInvoice,
  endLease,
  getLeaseSettings,
  reconcileLeases,
  sendInvoiceNotice,
  syncTenantUnit,
} from "@/lib/leasing-server";
import { logPayment, staffActor } from "@/lib/payments-server";
import { OPEN_BILL, checkLeaseEdit, monthsCovered, sameDay, paidThroughAfter, type LeaseEdit } from "@/lib/rent-bills";
import { removalHold } from "@/lib/rent-bills-server";
import { requireStaffAny } from "@/lib/action-guard";
import { approvedUnitOf, approvedUnits, releaseApprovedUnit } from "@/lib/approved-unit-server";
import { requireTenantOwner } from "@/lib/workspace-server";
import { privateFileUrl } from "@/lib/upload-server";
import { checkContract, contractStatus, contractedUntil, periodText, type ContractStatus } from "@/lib/contracts";
import { createContract } from "@/lib/contracts-server";
import { systemNow, systemTime } from "@/lib/clock";

type Fail = { success: false; error: string };
const fail = (error: string): Fail => ({ success: false, error });

function errorOf(e: unknown, fallback: string): Fail {
  if (e instanceof AccessDenied || e instanceof UserError) return fail(e.message);
  console.error("[LEASING]", e);
  return fail(fallback);
}

class UserError extends Error {}

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** Renting spaces is for the store owner, not their staff. */
const myTenant = requireTenantOwner;

// ---------------------------------------------------------------------------
// Tenant side
// ---------------------------------------------------------------------------

export type AvailableSpace = {
  unitId: string;
  floor: string;
  category: string;
  sqm: number;
  monthlyRent: number;
  image: string | null;
  features: string[];
};

export type MyRequest = {
  id: string;
  unitId: string;
  months: number;
  note: string | null;
  status: string;
  adminComment: string | null;
  createdAt: string;
  decidedAt: string | null;
  /** Open request for the unit an approved reservation holds for this tenant. */
  held: boolean;
};

export type InvoiceRow = {
  id: string;
  invoiceNumber: string;
  unitId: string | null;
  month: string;
  amount: number;
  status: EInvoiceStatus;
  issuedAt: string;
  paidAt: string | null;
};

export type MyLease = {
  id: string;
  unitId: string;
  /** Name of the shop in this unit ("" until the tenant names it). */
  shopName: string;
  /** The shop the unit belongs to; null: the main shop. */
  shopId: string | null;
  floor: string | null;
  startDate: string;
  endDate: string;
  monthlyRent: number;
  status: string;
  stage: RenewalStage | null;
  graceEnds: string;
  endReason: string | null;
  endedAt: string | null;
};

function toInvoiceRow(i: {
  id: string;
  invoiceNumber: string;
  unitId: string | null;
  month: string;
  amount: number;
  status: string;
  dueDate: Date;
  createdAt: Date;
  paidAt: Date | null;
}): InvoiceRow {
  return {
    id: i.id,
    invoiceNumber: i.invoiceNumber,
    unitId: i.unitId,
    month: i.month,
    amount: Number(i.amount) || 0,
    status: invoiceStatus(i.status, i.dueDate),
    issuedAt: i.createdAt.toISOString(),
    paidAt: i.paidAt?.toISOString() ?? null,
  };
}

const INVOICE_SELECT = {
  id: true,
  invoiceNumber: true,
  unitId: true,
  month: true,
  amount: true,
  status: true,
  dueDate: true,
  createdAt: true,
  paidAt: true,
} as const;

/** Everything the tenant's Rent a Space page shows. */
export async function getRentASpaceAction() {
  try {
    const tenant = await myTenant();
    const settings = await getLeaseSettings();
    const [slots, requests, leases, invoices, shop] = await Promise.all([
      prisma.areaSlot.findMany({
        where: { status: "AVAILABLE" },
        orderBy: [{ floor: "asc" }, { unit_id: "asc" }],
        select: { unit_id: true, floor: true, category: true, sqm_size: true, base_rent: true, space_images: true, features: true },
      }),
      prisma.rentRequest.findMany({ where: { tenantId: tenant.id }, orderBy: { createdAt: "desc" }, take: 50 }),
      prisma.lease.findMany({ where: { tenantId: tenant.id }, orderBy: [{ status: "asc" }, { startDate: "desc" }] }),
      prisma.invoice.findMany({
        where: { tenantId: tenant.id, leaseId: { not: null } },
        orderBy: { createdAt: "desc" },
        select: INVOICE_SELECT,
      }),
      prisma.tenant.findUnique({ where: { id: tenant.id }, select: { logoUrl: true, description: true, products: true } }),
    ]);
    const separateShops = await prisma.unitShop.findMany({
      where: { tenantId: tenant.id },
      orderBy: { createdAt: "asc" },
      select: { id: true, shopName: true },
    });
    const approved = await approvedUnitOf(tenant.userId);
    const shopName = await shopNames(tenant.id);
    const floors = new Map(
      (
        await prisma.areaSlot.findMany({
          where: { unit_id: { in: leases.map((l) => l.unitId) } },
          select: { unit_id: true, floor: true },
        })
      ).map((s) => [s.unit_id, s.floor]),
    );

    return {
      success: true as const,
      data: {
        shopName: tenant.shopName,
        /** The mall office verified the account; until then no rent requests. */
        verified: tenant.status === "ACTIVE",
        /** The last lease ended: the shop is closed, not waiting for verification. */
        ended: tenant.status === "PAST",
        /** What the storefront still lacks (for the Home checklist). */
        storefront: {
          logo: !!shop?.logoUrl,
          description: !!shop?.description?.trim(),
          product: Array.isArray(shop?.products) && shop.products.length > 0,
        },
        /** The tenant's shops besides the main one (named after the account). */
        separateShops,
        settings,
        spaces: slots.map<AvailableSpace>((s) => ({
          unitId: s.unit_id,
          floor: s.floor,
          category: s.category,
          sqm: s.sqm_size,
          monthlyRent: s.base_rent,
          image: s.space_images[0] ?? null,
          features: s.features,
        })),
        requests: requests.map<MyRequest>((r) => ({
          id: r.id,
          unitId: r.unitId,
          months: r.months,
          note: r.note,
          status: r.status,
          adminComment: r.adminComment,
          createdAt: r.createdAt.toISOString(),
          decidedAt: r.decidedAt?.toISOString() ?? null,
          held: r.status === "PENDING" && r.unitId === approved,
        })),
        leases: leases.map<MyLease>((l) => ({
          id: l.id,
          unitId: l.unitId,
          shopName: shopName(l.shopId),
          shopId: l.shopId,
          floor: floors.get(l.unitId) ?? null,
          startDate: l.startDate.toISOString(),
          endDate: l.endDate.toISOString(),
          monthlyRent: l.monthlyRent,
          status: l.status,
          stage: l.status === "ACTIVE" ? renewalStage(l.endDate, settings) : null,
          graceEnds: graceEndDate(l.endDate, settings).toISOString(),
          endReason: l.endReason,
          endedAt: l.endedAt?.toISOString() ?? null,
        })),
        invoices: invoices.map(toInvoiceRow),
      },
    };
  } catch (e) {
    return errorOf(e, "Couldn't load spaces.");
  }
}

export async function createRentRequestAction(input: { unitId: string; months: number; note?: string }) {
  try {
    const tenant = await myTenant();
    if (tenant.status === "PENDING") {
      return fail("Your account isn't verified yet. Upload your documents on Home; once the mall office verifies them you can rent a space.");
    }
    if (tenant.status !== "ACTIVE") return fail("Your account can't send rent requests right now. Please contact the mall office.");
    const unitId = String(input?.unitId ?? "");
    const months = Number(input?.months);
    const note = String(input?.note ?? "").trim().slice(0, 1000) || null;
    if (!(TERM_CHOICES as readonly number[]).includes(months)) return fail("Choose a lease term.");

    const slot = await prisma.areaSlot.findUnique({ where: { unit_id: unitId }, select: { status: true } });
    if (!slot) return fail("This space no longer exists.");
    if (slot.status !== "AVAILABLE") return fail(`Unit ${unitId} is no longer available.`);

    const pending = await prisma.rentRequest.count({ where: { tenantId: tenant.id, status: "PENDING" } });
    if (pending >= 5) return fail("You have 5 open requests. Wait for a decision or cancel one first.");

    try {
      await prisma.rentRequest.create({ data: { tenantId: tenant.id, unitId, months, note, createdAt: systemNow() } });
    } catch (e) {
      if ((e as { code?: string })?.code === "P2002") return fail(`You already have an open request for Unit ${unitId}.`);
      throw e;
    }

    after(() =>
      notify("SPACE_RESERVATION", {
        roles: ["ADMIN"],
        title: `Rent request: Unit ${unitId}`,
        message: `${tenant.shopName} asked to rent Unit ${unitId} for ${months} month${months === 1 ? "" : "s"}. Approve it once they have paid at the office.`,
        link: "/admindashboard/rent-requests",
      }),
    );
    revalidatePath("/admindashboard/rent-requests");
    return { success: true as const };
  } catch (e) {
    return errorOf(e, "Couldn't send your request. Please try again.");
  }
}

export async function cancelRentRequestAction(id: string) {
  try {
    const tenant = await myTenant();
    const where = { id: String(id), tenantId: tenant.id, status: "PENDING" };
    const done = await prisma.$transaction(async (tx) => {
      const req = await tx.rentRequest.findFirst({ where, select: { unitId: true } });
      const changed = await tx.rentRequest.updateMany({ where, data: { status: "CANCELLED", decidedAt: systemNow() } });
      if (req && changed.count) await releaseApprovedUnit(tx, tenant.id, tenant.userId, req.unitId);
      return changed;
    });
    if (!done.count) return fail("This request was already decided.");
    revalidatePath("/admindashboard/rent-requests");
    return { success: true as const };
  } catch (e) {
    return errorOf(e, "Couldn't cancel the request.");
  }
}

// ---------------------------------------------------------------------------
// E-invoice (tenant: their own; staff with Leasing: any)
// ---------------------------------------------------------------------------

export type EInvoice = {
  invoiceNumber: string;
  status: EInvoiceStatus;
  issuedAt: string;
  paidAt: string | null;
  dueDate: string;
  periodStart: string | null;
  periodEnd: string | null;
  unitId: string | null;
  floor: string | null;
  lines: InvoiceLine[];
  total: number;
  paymentMethod: string | null;
  referenceNo: string | null;
  billedTo: { shopName: string; companyName: string | null; address: string | null; contact: string | null; email: string | null };
};

export async function getEInvoiceAction(invoiceId: string): Promise<{ success: true; data: EInvoice } | Fail> {
  try {
    const account = await currentAccount();
    if (!account) throw new AccessDenied("Please sign in again.");
    const inv = await prisma.invoice.findUnique({
      where: { id: String(invoiceId) },
      include: {
        tenant: {
          select: {
            userId: true,
            shopName: true,
            companyName: true,
            businessAddress: true,
            unitId: true,
            user: { select: { name: true, email: true } },
          },
        },
      },
    });
    if (!inv) return fail("Invoice not found.");
    const isOwner = account.type === "TENANT" && inv.tenant.userId === account.id;
    // Tenant staff with Payments: invoices of their space (or older ones without a space).
    const ts = account.tenantStaff;
    const isStaff =
      !!ts && ts.permissions.includes("payments") && ts.tenantId === inv.tenantId && (!inv.leaseId || inv.leaseId === ts.leaseId);
    if (!isOwner && !isStaff) await requireStaffAny("leasing", "payments");

    const unitId = inv.unitId || inv.tenant.unitId || null;
    const slot = unitId ? await prisma.areaSlot.findUnique({ where: { unit_id: unitId }, select: { floor: true } }) : null;
    const stored = Array.isArray(inv.lineItems) ? (inv.lineItems as InvoiceLine[]) : [];
    const lines = stored.length
      ? stored
      : [{ description: inv.description || `Rent, ${inv.month}`, quantity: 1, unitPrice: inv.amount, amount: inv.amount }];

    return {
      success: true,
      data: {
        invoiceNumber: inv.invoiceNumber,
        status: invoiceStatus(inv.status, inv.dueDate),
        issuedAt: inv.createdAt.toISOString(),
        paidAt: inv.paidAt?.toISOString() ?? null,
        dueDate: inv.dueDate.toISOString(),
        periodStart: inv.periodStart?.toISOString() ?? null,
        periodEnd: inv.periodEnd?.toISOString() ?? null,
        unitId,
        floor: slot ? floorLabel(slot.floor, await listFloors()) : null,
        lines,
        total: inv.amount,
        paymentMethod: inv.paymentMethod,
        referenceNo: inv.referenceNo,
        billedTo: {
          shopName: inv.tenant.shopName,
          companyName: inv.tenant.companyName,
          address: inv.tenant.businessAddress,
          contact: inv.tenant.user?.name ?? null,
          email: inv.tenant.user?.email ?? null,
        },
      },
    };
  } catch (e) {
    return errorOf(e, "Couldn't load the invoice.");
  }
}

// ---------------------------------------------------------------------------
// Staff: rent requests
// ---------------------------------------------------------------------------

export type RentRequestRow = MyRequest & {
  tenant: {
    id: string;
    shopName: string;
    companyName: string | null;
    category: string;
    phone: string | null;
    businessAddress: string | null;
    ownerName: string | null;
    ownerEmail: string;
    status: string;
    documents: { type: string; label: string; name: string }[];
    activeSpaces: string[];
  };
  space: { floor: string; category: string; sqm: number; monthlyRent: number; status: string } | null;
};

export async function listRentRequestsAction(): Promise<{ success: true; data: RentRequestRow[] } | Fail> {
  try {
    await requireStaff("leasing");
    const rows = await prisma.rentRequest.findMany({
      orderBy: { createdAt: "desc" },
      take: 300,
      include: {
        tenant: {
          select: {
            id: true,
            shopName: true,
            companyName: true,
            category: true,
            phone: true,
            businessAddress: true,
            status: true,
            userId: true,
            documents: true,
            requiredDocuments: { select: { id: true, file: true, document: { select: { title: true } } } },
            user: { select: { name: true, email: true } },
            leases: { where: { status: "ACTIVE" }, select: { unitId: true } },
          },
        },
      },
    });
    const slots = new Map(
      (
        await prisma.areaSlot.findMany({
          where: { unit_id: { in: [...new Set(rows.map((r) => r.unitId))] } },
          select: { unit_id: true, floor: true, category: true, sqm_size: true, base_rent: true, status: true },
        })
      ).map((s) => [s.unit_id, s]),
    );
    const approved = await approvedUnits([...new Set(rows.filter((r) => r.status === "PENDING").map((r) => r.tenant.userId))]);
    const label = (type: string) => TENANT_DOCUMENTS.find((d) => d.type === type)?.label ?? type;

    const data = rows.map<RentRequestRow>((r) => {
      const s = slots.get(r.unitId);
      const docs = Array.isArray(r.tenant.documents) ? (r.tenant.documents as TenantDocument[]) : [];
      return {
        id: r.id,
        unitId: r.unitId,
        months: r.months,
        note: r.note,
        status: r.status,
        adminComment: r.adminComment,
        createdAt: r.createdAt.toISOString(),
        decidedAt: r.decidedAt?.toISOString() ?? null,
        held: r.status === "PENDING" && approved.get(r.tenant.userId) === r.unitId,
        tenant: {
          id: r.tenant.id,
          shopName: r.tenant.shopName,
          companyName: r.tenant.companyName,
          category: r.tenant.category,
          phone: r.tenant.phone,
          businessAddress: r.tenant.businessAddress,
          ownerName: r.tenant.user.name,
          ownerEmail: r.tenant.user.email,
          status: r.tenant.status,
          documents: [
            // Files for the documents the admin requires, then the ones sent before that.
            ...r.tenant.requiredDocuments
              .filter((a) => a.file)
              .map((a) => ({ type: `${REQUIRED_PREFIX}${a.id}`, label: a.document.title, name: (a.file as { name?: string }).name ?? "document" })),
            ...docs.map((d) => ({ type: d.type, label: label(d.type), name: d.name })),
          ],
          activeSpaces: r.tenant.leases.map((l) => l.unitId),
        },
        space: s ? { floor: s.floor, category: s.category, sqm: s.sqm_size, monthlyRent: s.base_rent, status: s.status } : null,
      };
    });
    // Pending first, oldest pending at the top so nobody waits forever.
    data.sort((a, b) =>
      a.status === "PENDING" && b.status === "PENDING"
        ? a.createdAt.localeCompare(b.createdAt)
        : (a.status === "PENDING" ? 0 : 1) - (b.status === "PENDING" ? 0 : 1),
    );
    return { success: true, data };
  } catch (e) {
    return errorOf(e, "Couldn't load rent requests.");
  }
}

/** Marks a file for a document the admin requires, next to the older kinds of file. */
const REQUIRED_PREFIX = "required:";

/** Short-lived link to one of a tenant's documents. */
export async function getTenantDocumentLinkAction(tenantId: string, type: string) {
  try {
    // Rent Requests (Leasing) and Tenant Monitoring both show these.
    await requireStaffAny("leasing", "tenant_monitoring");
    if (String(type).startsWith(REQUIRED_PREFIX)) {
      const row = await prisma.requiredDocumentTenant.findFirst({
        where: { id: String(type).slice(REQUIRED_PREFIX.length), tenantId: String(tenantId) },
        select: { file: true },
      });
      const file = row?.file as { url: string; key?: string } | null | undefined;
      if (!file) return fail("Document not found.");
      return { success: true as const, url: await privateFileUrl(file.url, file.key) };
    }
    const tenant = await prisma.tenant.findUnique({ where: { id: String(tenantId) }, select: { documents: true } });
    const docs = Array.isArray(tenant?.documents) ? (tenant!.documents as TenantDocument[]) : [];
    const doc = docs.find((d) => d.type === type);
    if (!doc) return fail("Document not found.");
    return { success: true as const, url: await privateFileUrl(doc.url, doc.key) };
  } catch (e) {
    return errorOf(e, "Couldn't open the document.");
  }
}

export type PaymentForm = {
  months: number;
  amount: number;
  /** YYYY-MM-DD, Manila */
  paidOn: string;
  method: string;
  referenceNo?: string;
};

function checkPayment(p: PaymentForm) {
  const months = Number(p?.months);
  const amount = Math.round(Number(p?.amount) * 100) / 100;
  const method = String(p?.method ?? "");
  const paidOn = String(p?.paidOn ?? "");
  if (!Number.isInteger(months) || months < 1 || months > MAX_MONTHS) throw new UserError(`Months must be 1 to ${MAX_MONTHS}.`);
  if (!Number.isFinite(amount) || amount <= 0) throw new UserError("Enter the amount received.");
  if (!(PAYMENT_METHODS as readonly string[]).includes(method)) throw new UserError("Choose how they paid.");
  if (!YMD.test(paidOn)) throw new UserError("Enter the payment date.");
  const paidAt = phDayStart(paidOn);
  if (Number.isNaN(paidAt.getTime()) || paidAt.getTime() > systemTime() + 24 * 3600_000) {
    throw new UserError("The payment date can't be in the future.");
  }
  return { months, amount, method, paidAt, referenceNo: String(p?.referenceNo ?? "").trim().slice(0, 100) || null };
}

export async function approveRentRequestAction(
  requestId: string,
  form: PaymentForm & { startOn: string; monthlyRent: number; contractMonths: number; deposit: number; comment?: string },
) {
  try {
    const staff = await requireStaff("leasing");
    const pay = checkPayment(form);
    const monthlyRent = Math.round(Number(form?.monthlyRent) * 100) / 100;
    if (!Number.isFinite(monthlyRent) || monthlyRent <= 0) return fail("Enter the monthly rent.");
    if (!YMD.test(String(form?.startOn ?? ""))) return fail("Enter the lease start date.");
    const start = phDayStart(form.startOn);
    const contract = checkContract(
      { startOn: form.startOn, months: form.contractMonths, monthlyRent, deposit: form.deposit },
      [],
    );
    if (typeof contract === "string") return fail(contract);
    if (pay.months > contract.months) return fail("The payment covers more months than the contract. Choose a longer contract.");
    const { graceDays } = await getLeaseSettings();
    const comment = String(form?.comment ?? "").trim().slice(0, 1000) || null;
    const by = await staffActor(staff.id);
    const audit = await auditor(staff.id);

    const result = await prisma.$transaction(async (tx) => {
      const req = await tx.rentRequest.findUnique({
        where: { id: String(requestId) },
        include: {
          tenant: { select: { id: true, userId: true, shopName: true, status: true, user: { select: { role: true } } } },
        },
      });
      if (!req || req.status !== "PENDING") throw new UserError("This request was already decided.");
      // A lease belongs to a tenant account; roles only change through approval.
      if (req.tenant.user.role !== "TENANT") {
        throw new UserError("This account isn't a tenant yet. Approve its application in Tenant Monitoring first.");
      }
      if (req.tenant.status === "PENDING") {
        throw new UserError("This tenant's account isn't verified yet. Verify it in Tenant Monitoring first.");
      }
      if (req.tenant.status !== "ACTIVE") {
        throw new UserError(`This tenant's account is ${req.tenant.status.toLowerCase()}. Reactivate it first.`);
      }

      const claimed = await tx.areaSlot.updateMany({
        // Free, or already held for this tenant by an approved reservation.
        where: { unit_id: req.unitId, OR: [{ status: "AVAILABLE" }, { status: "OCCUPIED", tenant_id: req.tenant.userId }] },
        data: { status: "OCCUPIED", tenant_id: req.tenant.userId },
      });
      if (!claimed.count) throw new UserError(`Unit ${req.unitId} is not available any more. Reject this request instead.`);

      const lease = await tx.lease.create({
        data: {
          tenantId: req.tenant.id,
          unitId: req.unitId,
          // A unit rented again goes back to the shop it had before.
          shopId: await previousShopOfUnit(tx, req.tenant.id, req.unitId),
          startDate: start,
          endDate: addMonths(start, pay.months),
          monthlyRent,
        },
      });
      const made = await createContract(tx, { ...contract, leaseId: lease.id, graceDays, createdByName: by.name });
      const invoice = await createPaidInvoice(tx, {
        ...pay,
        tenantId: req.tenant.id,
        leaseId: lease.id,
        unitId: req.unitId,
        monthlyRent,
        periodStart: start,
        kind: "New lease",
      }, by);
      await tx.rentRequest.update({
        where: { id: req.id },
        data: { status: "APPROVED", adminComment: comment, decidedById: staff.id, decidedAt: systemNow(), leaseId: lease.id },
      });
      // Anyone else waiting on this space hears it's gone.
      const others = await tx.rentRequest.findMany({
        where: { unitId: req.unitId, status: "PENDING", id: { not: req.id } },
        select: { id: true, tenant: { select: { userId: true } } },
      });
      await tx.rentRequest.updateMany({
        where: { id: { in: others.map((o) => o.id) } },
        data: { status: "REJECTED", adminComment: "This space was rented to another tenant.", decidedById: staff.id, decidedAt: systemNow() },
      });
      await syncTenantUnit(tx, req.tenant.id);
      await tx.auditLog.create({
        data: audit({
          area: "LEASES",
          action: "CREATED",
          targetId: lease.id,
          summary: `Started a lease for ${req.tenant.shopName || "New shop"}, Unit ${req.unitId}`,
          changes: auditFacts("after", [
            ["Monthly rent", peso(monthlyRent)],
            ["Starts", formatPHDate(lease.startDate)],
            ["Paid through", formatPHDate(lease.endDate)],
            ["Contract", `${made.contractNumber}, ${periodText(made.startDate, made.endDate)}`],
            ["Security deposit", peso(contract.deposit)],
          ]),
          reason: comment,
        }),
      });
      return { req, lease, invoice, contract: made, others: others.map((o) => o.tenant.userId) };
    });

    const { req, lease, invoice, contract: signing } = result;
    after(async () => {
      await notify("MERCHANT_APPLICATION_UPDATE", {
        recipients: [req.tenant.userId],
        unitId: req.unitId,
        title: `Rent request approved: Unit ${req.unitId}`,
        message: `Unit ${req.unitId} is yours from ${formatPHDate(lease.startDate)}, paid through ${formatPHDate(lease.endDate)}. Please sign contract ${signing.contractNumber} (under Rent a Space) at the mall office.${comment ? ` Note from the office: ${comment}` : ""}`,
        link: "/tenantdashboard/rent-a-space",
        email: false,
      });
      await sendInvoiceNotice(req.tenant.userId, invoice, req.unitId);
      if (result.others.length) {
        await notify("MERCHANT_APPLICATION_UPDATE", {
          recipients: result.others,
          title: `Rent request closed: Unit ${req.unitId}`,
          message: `Unit ${req.unitId} was rented to another tenant. You can request a different space.`,
          link: "/tenantdashboard/rent-a-space",
          email: false,
        });
      }
    });
    revalidateLeasing();
    return { success: true as const, invoiceId: invoice.id, leaseId: lease.id };
  } catch (e) {
    if ((e as { code?: string })?.code === "P2002") return fail("This space already has an active lease.");
    return errorOf(e, "Couldn't approve the request.");
  }
}

export async function rejectRentRequestAction(requestId: string, reason: string) {
  try {
    const staff = await requireStaff("leasing");
    const why = String(reason ?? "").trim().slice(0, 1000);
    if (why.length < 3) return fail("Write the reason. The tenant will see it.");
    const req = await prisma.rentRequest.findUnique({
      where: { id: String(requestId) },
      select: { status: true, unitId: true, tenantId: true, tenant: { select: { userId: true, shopName: true } } },
    });
    const done = await auditedIfChanged(
      staff.id,
      {
        area: "LEASES",
        action: "REJECTED",
        targetId: String(requestId),
        summary: `Rejected the rent request of ${req?.tenant.shopName || "New shop"} for Unit ${req?.unitId ?? "-"}`,
        reason: why,
      },
      async (tx) => {
        const changed = await tx.rentRequest.updateMany({
          where: { id: String(requestId), status: "PENDING" },
          data: { status: "REJECTED", adminComment: why, decidedById: staff.id, decidedAt: systemNow() },
        });
        if (req && changed.count) await releaseApprovedUnit(tx, req.tenantId, req.tenant.userId, req.unitId);
        return changed;
      },
    );
    if (!done.count || !req) return fail("This request was already decided.");
    after(() =>
      notify("MERCHANT_APPLICATION_UPDATE", {
        recipients: [req.tenant.userId],
        title: `Rent request declined: Unit ${req.unitId}`,
        message: `Your request for Unit ${req.unitId} was declined. Reason: ${why}`,
        link: "/tenantdashboard/rent-a-space",
        email: false,
      }),
    );
    revalidateLeasing();
    return { success: true as const };
  } catch (e) {
    return errorOf(e, "Couldn't reject the request.");
  }
}

// ---------------------------------------------------------------------------
// Staff: renewals
// ---------------------------------------------------------------------------

export type RenewalRow = {
  id: string;
  unitId: string;
  floor: string | null;
  tenantId: string;
  shopName: string;
  ownerName: string | null;
  startDate: string;
  endDate: string;
  graceEnds: string;
  monthlyRent: number;
  status: string;
  stage: RenewalStage | null;
  endReason: string | null;
  endedAt: string | null;
  /** Ended, and Recover can bring back the shop, the unit or both. */
  recoverable: boolean;
  lastInvoiceId: string | null;
  /** A rent bill sent for the coming period and not yet paid. */
  openBill: { invoiceNumber: string; amount: number; months: number; checking: boolean; periodEnd: string } | null;
  /** Why an overdue lease is not being removed yet. */
  hold: string | null;
  /** The newest contract that isn't cancelled. */
  contract: { status: ContractStatus; endDate: string } | null;
};

/** The unpaid rent bill that starts on a lease's paid-through day. */
function openBillOf(lease: {
  endDate: Date;
  invoices: { invoiceNumber: string; amount: number; status: string; periodStart: Date | null; periodEnd: Date | null }[];
}) {
  const bill = lease.invoices.find(
    (i) => OPEN_BILL.includes(i.status) && i.periodStart && i.periodEnd && sameDay(i.periodStart, lease.endDate),
  );
  return bill
    ? {
        invoiceNumber: bill.invoiceNumber,
        amount: bill.amount,
        months: monthsCovered(bill.periodStart!, bill.periodEnd!),
        checking: bill.status === "REVIEWING",
        periodEnd: bill.periodEnd!.toISOString(),
      }
    : null;
}

export async function listRenewalsAction(): Promise<
  | {
      success: true;
      data: {
        leases: RenewalRow[];
        settings: LeaseSettingsData;
        /** Occupied units with no lease: nobody is reminded about them. */
        unleased: string[];
      };
    }
  | Fail
> {
  try {
    await requireStaffAny("leasing", "payments");
    await reconcileLeases();
    const settings = await getLeaseSettings();
    const since = new Date(systemTime() - 90 * 24 * 3600_000);
    const leases = await prisma.lease.findMany({
      where: { OR: [{ status: "ACTIVE" }, { status: "ENDED", endedAt: { gte: since } }] },
      orderBy: { endDate: "asc" },
      include: {
        tenant: { select: { shopName: true, status: true, user: { select: { name: true } } } },
        invoices: {
          orderBy: { createdAt: "desc" },
          select: { id: true, invoiceNumber: true, amount: true, status: true, periodStart: true, periodEnd: true },
        },
        contracts: {
          where: { cancelledAt: null },
          orderBy: { endDate: "desc" },
          take: 1,
          select: { startDate: true, endDate: true, signedFileUrl: true },
        },
      },
    });
    const slots = await prisma.areaSlot.findMany({
      where: { unit_id: { in: leases.map((l) => l.unitId) } },
      select: { unit_id: true, floor: true, status: true },
    });
    const floors = new Map(slots.map((s) => [s.unit_id, s.floor]));
    const free = new Set(slots.filter((s) => s.status === "AVAILABLE").map((s) => s.unit_id));
    // The daily job leaves an overdue lease alone while one of these holds.
    const holds = new Map(
      await Promise.all(
        leases
          .filter((l) => l.status === "ACTIVE" && renewalStage(l.endDate, settings) === "OVERDUE")
          .map(async (l) => [l.id, await removalHold(l.id, settings)] as const),
      ),
    );
    const leased = new Set(leases.filter((l) => l.status === "ACTIVE").map((l) => l.unitId));
    const occupied = await prisma.areaSlot.findMany({ where: { status: "OCCUPIED" }, select: { unit_id: true }, orderBy: { unit_id: "asc" } });
    return {
      success: true,
      data: {
        settings,
        unleased: occupied.map((s) => s.unit_id).filter((id) => !leased.has(id)),
        leases: leases.map((l) => ({
          id: l.id,
          unitId: l.unitId,
          floor: floors.get(l.unitId) ?? null,
          tenantId: l.tenantId,
          shopName: l.tenant.shopName,
          ownerName: l.tenant.user.name,
          startDate: l.startDate.toISOString(),
          endDate: l.endDate.toISOString(),
          graceEnds: graceEndDate(l.endDate, settings).toISOString(),
          monthlyRent: l.monthlyRent,
          status: l.status,
          stage: l.status === "ACTIVE" ? renewalStage(l.endDate, settings) : null,
          endReason: l.endReason,
          endedAt: l.endedAt?.toISOString() ?? null,
          recoverable: l.status === "ENDED" && (l.tenant.status === "PAST" || (l.tenant.status === "ACTIVE" && free.has(l.unitId))),
          lastInvoiceId: l.invoices.find((i) => i.status === "PAID")?.id ?? null,
          openBill: openBillOf(l),
          hold: holds.get(l.id) ?? null,
          contract: l.contracts[0]
            ? {
                status: contractStatus({ ...l.contracts[0], signed: !!l.contracts[0].signedFileUrl }, l.status === "ACTIVE"),
                endDate: l.contracts[0].endDate.toISOString(),
              }
            : null,
        })),
      },
    };
  } catch (e) {
    return errorOf(e, "Couldn't load renewals.");
  }
}

/** Money for an active lease: settles an open rent bill first, then extends the paid-through date. */
async function renewLease(
  tx: Prisma.TransactionClient,
  leaseId: string,
  pay: ReturnType<typeof checkPayment>,
  by: Awaited<ReturnType<typeof staffActor>>,
  audit: Awaited<ReturnType<typeof auditor>>,
) {
  const lease = await tx.lease.findUnique({
    where: { id: String(leaseId) },
    include: {
      tenant: { select: { userId: true, shopName: true } },
      contracts: { where: { cancelledAt: null }, select: { startDate: true, endDate: true } },
    },
  });
  if (!lease || lease.status !== "ACTIVE") {
    throw new UserError("This lease has ended. The tenant needs to send a new rent request.");
  }
  // A bill already sent for the coming period is paid by this money first.
  const open = (
    await tx.invoice.findMany({
      where: { leaseId: lease.id, status: { in: OPEN_BILL }, periodStart: { not: null }, periodEnd: { not: null } },
      select: { id: true, invoiceNumber: true, amount: true, status: true, periodStart: true, periodEnd: true },
    })
  ).find((b) => sameDay(b.periodStart!, lease.endDate));
  const covered = open ? monthsCovered(open.periodStart!, open.periodEnd!) : 0;
  const rest = pay.months - covered;
  const restAmount = Math.round((pay.amount - (open?.amount ?? 0)) * 100) / 100;
  if (open) {
    if (open.status === "REVIEWING") {
      throw new UserError(`A deposit slip is waiting for bill ${open.invoiceNumber}. Approve or reject it on Payments first.`);
    }
    const exact = `bill ${open.invoiceNumber}, ${peso(open.amount)} for ${covered} month${covered === 1 ? "" : "s"}`;
    if (rest < 0) throw new UserError(`There is an open ${exact}. Record at least ${covered} months.`);
    if (rest === 0 && restAmount !== 0) throw new UserError(`The amount must match the open ${exact}.`);
    if (rest > 0 && restAmount <= 0) throw new UserError(`The amount must cover the open ${exact}, plus the extra months.`);
  }
  const newEnd = paidThroughAfter(lease.endDate, pay.months, open ? { months: covered, periodEnd: open.periodEnd! } : null);
  // Several months can't run past the contract. One month at a time still can,
  // so a tenant waiting for a new contract isn't removed for being unable to pay.
  const until = contractedUntil(lease.contracts);
  if (until && pay.months > 1 && daysUntil(newEnd, until) > 0) {
    throw new UserError(
      `This goes past the contract, which covers up to ${formatPHDate(addDays(until, -1))}. Make the new contract first, or record 1 month at a time.`,
    );
  }
  const moved = await tx.lease.updateMany({
    where: { id: lease.id, status: "ACTIVE", endDate: lease.endDate },
    data: { endDate: newEnd, noticesSent: [] },
  });
  if (!moved.count) throw new UserError("Someone just updated this lease. Reload and try again.");
  await tx.auditLog.create({
    data: audit({
      area: "LEASES",
      action: "CHANGED",
      targetId: lease.id,
      summary: `Renewed the lease of ${lease.tenant.shopName || "New shop"}, Unit ${lease.unitId}`,
      changes: [
        ...auditChanges([["Paid through", formatPHDate(lease.endDate), formatPHDate(newEnd)]]),
        ...auditFacts("after", [["Amount received", peso(pay.amount)]]),
      ],
    }),
  });
  if (open) {
    const settled = await tx.invoice.updateMany({
      where: { id: open.id, status: open.status },
      data: { status: "PAID", paidAt: pay.paidAt, paymentMethod: pay.method, referenceNo: pay.referenceNo },
    });
    if (!settled.count) throw new UserError("The open bill just changed. Reload and try again.");
    await logPayment(tx, {
      invoiceId: open.id,
      invoiceNumber: open.invoiceNumber,
      tenantId: lease.tenantId,
      action: "RECORDED",
      amount: open.amount,
      method: pay.method,
      referenceNo: pay.referenceNo,
      paidOn: pay.paidAt,
      by,
    });
    if (!rest) return { lease, newEnd, invoice: { id: open.id, invoiceNumber: open.invoiceNumber, amount: open.amount }, received: pay.amount };
  }
  const invoice = await createPaidInvoice(tx, {
    ...pay,
    months: open ? rest : pay.months,
    amount: open ? restAmount : pay.amount,
    tenantId: lease.tenantId,
    leaseId: lease.id,
    unitId: lease.unitId,
    monthlyRent: lease.monthlyRent,
    periodStart: open ? open.periodEnd! : lease.endDate,
    kind: "Renewal",
  }, by);
  return { lease, newEnd, invoice, received: pay.amount };
}

/** A renewal's thank-you and e-invoice. */
async function sendRenewalNotices(out: Awaited<ReturnType<typeof renewLease>>) {
  await notify("PAYMENT_CONFIRMED", {
    recipients: [out.lease.tenant.userId],
    unitId: out.lease.unitId,
    title: `Lease renewed: Unit ${out.lease.unitId}`,
    message: `Thank you. Unit ${out.lease.unitId} is now paid through ${formatPHDate(out.newEnd)} (${peso(out.received)}).`,
    link: "/tenantdashboard/rent-a-space",
    email: false,
  });
  await sendInvoiceNotice(out.lease.tenant.userId, out.invoice, out.lease.unitId);
}

export async function recordRenewalAction(leaseId: string, form: PaymentForm) {
  try {
    const staff = await requireStaffAny("leasing", "payments");
    const pay = checkPayment(form);
    const by = await staffActor(staff.id);
    const audit = await auditor(staff.id);
    const out = await prisma.$transaction((tx) => renewLease(tx, leaseId, pay, by, audit));
    after(() => sendRenewalNotices(out));
    revalidateLeasing();
    return { success: true as const, invoiceId: out.invoice.id, paidThrough: out.newEnd.toISOString() };
  } catch (e) {
    return errorOf(e, "Couldn't record the renewal.");
  }
}

/** Staff correct a mistake on an active lease: the paid-through date or the monthly rent. */
export async function editLeaseAction(leaseId: string, form: LeaseEdit) {
  try {
    const staff = await requireStaff("leasing");
    const lease = await prisma.lease.findUnique({
      where: { id: String(leaseId) },
      select: {
        id: true,
        unitId: true,
        status: true,
        startDate: true,
        endDate: true,
        monthlyRent: true,
        tenant: { select: { userId: true, shopName: true } },
        invoices: { where: { status: { in: OPEN_BILL }, periodStart: { not: null } }, select: { invoiceNumber: true, periodStart: true } },
      },
    });
    if (!lease || lease.status !== "ACTIVE") return fail("This lease has ended.");
    const open = lease.invoices.find((i) => sameDay(i.periodStart!, lease.endDate));
    const edit = checkLeaseEdit(lease, form, open?.invoiceNumber ?? null);
    if (typeof edit === "string") return fail(edit);

    const saved = await auditedIfChanged(
      staff.id,
      {
        area: "LEASES",
        action: "CHANGED",
        targetId: lease.id,
        summary: `Corrected the lease of ${lease.tenant.shopName || "New shop"}, Unit ${lease.unitId}`,
        changes: auditChanges([
          ["Paid through", formatPHDate(lease.endDate), formatPHDate(edit.endDate)],
          ["Monthly rent", peso(lease.monthlyRent), peso(edit.monthlyRent)],
        ]),
        reason: edit.reason,
      },
      (tx) =>
        tx.lease.updateMany({
          // Only if nobody paid or changed it since it was read.
          where: { id: lease.id, status: "ACTIVE", endDate: lease.endDate, monthlyRent: lease.monthlyRent },
          data: {
            endDate: edit.endDate,
            monthlyRent: edit.monthlyRent,
            // A new date starts its reminders again.
            ...(edit.dateChanged && { noticesSent: [] }),
          },
        }),
    );
    if (!saved.count) return fail("Someone just updated this lease. Reload and try again.");
    // A bill not sent yet is made again from the new figures.
    await prisma.rentDraft.deleteMany({ where: { leaseId: lease.id, status: "PENDING" } });
    // A skipped one stays skipped, but never comes back with the old rent.
    await prisma.rentDraft.updateMany({ where: { leaseId: lease.id, status: "SKIPPED" }, data: { amount: edit.monthlyRent } });
    after(() =>
      notify("EXPIRING_CONTRACTS", {
        recipients: [lease.tenant.userId],
        unitId: lease.unitId,
        title: `Lease updated: Unit ${lease.unitId}`,
        message: `The mall office corrected your lease. It is paid through ${formatPHDate(edit.endDate)} and the monthly rent is ${peso(edit.monthlyRent)}.`,
        link: "/tenantdashboard/rent-a-space",
      }),
    );
    revalidateLeasing();
    return { success: true as const };
  } catch (e) {
    return errorOf(e, "Couldn't save the lease.");
  }
}

/** Staff ends a lease by hand (tenant moves out). */
export async function endLeaseAction(leaseId: string, reason: string) {
  try {
    const staff = await requireStaff("leasing");
    const why = String(reason ?? "").trim().slice(0, 500);
    if (why.length < 3) return fail("Write the reason.");
    const lease = await prisma.lease.findUnique({
      where: { id: String(leaseId) },
      select: { unitId: true, monthlyRent: true, endDate: true, tenant: { select: { userId: true, shopName: true } } },
    });
    if (!lease) return fail("This lease already ended.");
    const entry = await auditEntry(staff.id, {
      area: "LEASES",
      action: "ENDED",
      targetId: String(leaseId),
      summary: `Ended the lease of ${lease.tenant.shopName || "New shop"}, Unit ${lease.unitId}`,
      changes: auditFacts("before", [
        ["Monthly rent", peso(lease.monthlyRent)],
        ["Paid through", formatPHDate(lease.endDate)],
      ]),
      reason: why,
    });
    if (!(await endLease(String(leaseId), why, entry))) return fail("This lease already ended.");
    after(() =>
      notify("EXPIRING_CONTRACTS", {
        recipients: [lease.tenant.userId],
        title: `Lease ended: Unit ${lease.unitId}`,
        message: `Your lease for Unit ${lease.unitId} was ended by the management office. Reason: ${why} Your shop is not deleted. Contact the office if you want it back.`,
        link: "/tenantdashboard/rent-a-space",
      }),
    );
    revalidateLeasing();
    return { success: true as const };
  } catch (e) {
    return errorOf(e, "Couldn't end the lease.");
  }
}

/**
 * A tenant without a lease (verified, no space) leaves the mall: same result as
 * ending the last lease. Any unit still held under the account is freed.
 */
export async function moveToHistoryAction(tenantId: string, reason: string) {
  try {
    const staff = await requireStaff("leasing");
    const why = String(reason ?? "").trim().slice(0, 500);
    if (why.length < 3) return fail("Write the reason.");
    const tenant = await prisma.tenant.findUnique({
      where: { id: String(tenantId) },
      select: { id: true, userId: true, shopName: true, status: true, leases: { where: { status: "ACTIVE" }, select: { id: true } } },
    });
    if (!tenant || ["PAST", "PENDING", "REJECTED"].includes(tenant.status)) return fail("This account is not a current tenant.");
    if (tenant.leases.length) return fail("This tenant still has a lease. End the lease instead.");
    const entry = await auditEntry(staff.id, {
      area: "TENANTS",
      action: "ENDED",
      targetId: tenant.id,
      summary: `Moved ${tenant.shopName || "New shop"} to Tenant History`,
      changes: auditChanges([["Status", tenant.status, "PAST"]]),
      reason: why,
    });
    await prisma.$transaction(async (tx) => {
      const moved = await tx.tenant.updateMany({
        where: { id: tenant.id, status: tenant.status, leases: { none: { status: "ACTIVE" } } },
        data: { status: "PAST", unitId: "PENDING_ASSIGNMENT", isOpen: false },
      });
      if (!moved.count) throw new UserError("This tenant just changed. Reload and try again.");
      await tx.areaSlot.updateMany({
        where: { status: "OCCUPIED", tenant_id: { in: [tenant.id, tenant.userId] } },
        data: { status: "AVAILABLE", tenant_id: null },
      });
      await tx.auditLog.create({ data: entry });
    });
    await recordTenantExit(tenant.id, "MARKED_PAST", { endedById: staff.id, note: why });
    after(() =>
      notify("EXPIRING_CONTRACTS", {
        recipients: [tenant.userId],
        title: "Your shop is closed",
        message: `The management office closed ${tenant.shopName || "your shop"}. Reason: ${why} Nothing was deleted. Contact the office to open it again.`,
        link: "/tenantdashboard/rent-a-space",
      }),
    );
    revalidateLeasing();
    return { success: true as const };
  } catch (e) {
    return errorOf(e, "Couldn't move this tenant.");
  }
}

export type RecoveryInfo = {
  shopName: string;
  /** Already a current tenant: only the unit comes back. */
  shopActive: boolean;
  unpaid: number;
  /** Units that ended together with this one and are still free: recovered one by one on Renewals. */
  otherUnits: string[];
  /** The lease that ended, when there is one. */
  lease: {
    id: string;
    unitId: string;
    /** Nobody else has the unit. */
    free: boolean;
    paidThrough: string;
    monthlyRent: number;
    /** Past the grace period: it needs a payment to come back. */
    overdue: boolean;
    /** The fewest months that bring it back inside the grace period. */
    monthsNeeded: number;
    openBill: { invoiceNumber: string; amount: number; months: number; checking: boolean } | null;
  } | null;
};

/** What Recover can bring back for a shop that left, or for one ended lease. */
export async function getRecoveryAction(tenantId: string, leaseId?: string): Promise<{ success: true; data: RecoveryInfo } | Fail> {
  try {
    await requireStaff("leasing");
    const [tenant, settings] = await Promise.all([
      prisma.tenant.findUnique({
        where: { id: String(tenantId) },
        select: {
          shopName: true,
          status: true,
          leases: {
            where: { status: "ENDED", ...(leaseId && { id: String(leaseId) }) },
            orderBy: { endedAt: "desc" },
            take: 20,
            include: {
              invoices: {
                orderBy: { createdAt: "desc" },
                select: { id: true, invoiceNumber: true, amount: true, status: true, periodStart: true, periodEnd: true },
              },
            },
          },
        },
      }),
      getLeaseSettings(),
    ]);
    if (!tenant) return fail("This shop was deleted, so it can't be recovered.");
    const lease = tenant.leases[0];
    const dayBefore = (lease?.endedAt?.getTime() ?? 0) - 86_400_000;
    const others = tenant.leases.slice(1).filter((l) => l.unitId !== lease.unitId && (l.endedAt?.getTime() ?? 0) >= dayBefore);
    const [slots, owed] = await Promise.all([
      prisma.areaSlot.findMany({
        where: { unit_id: { in: [lease, ...others].flatMap((l) => (l ? [l.unitId] : [])) }, status: "AVAILABLE" },
        select: { unit_id: true },
      }),
      prisma.invoice.aggregate({
        where: { tenantId: String(tenantId), status: { notIn: ["PAID", "PAST", "REJECTED", "VOID"] } },
        _sum: { amount: true },
      }),
    ]);
    const free = new Set(slots.map((s) => s.unit_id));
    const open = lease ? openBillOf(lease) : null;
    const overdue = !!lease && renewalStage(lease.endDate, settings) === "OVERDUE";
    let monthsNeeded = open?.months ?? 1;
    if (lease && overdue) {
      while (
        monthsNeeded < MAX_MONTHS &&
        renewalStage(paidThroughAfter(lease.endDate, monthsNeeded, open), settings) === "OVERDUE"
      ) {
        monthsNeeded++;
      }
    }
    return {
      success: true,
      data: {
        shopName: tenant.shopName,
        shopActive: tenant.status !== "PAST",
        unpaid: owed._sum.amount ?? 0,
        otherUnits: [...new Set(others.map((l) => l.unitId))].filter((u) => free.has(u)),
        lease: lease
          ? {
              id: lease.id,
              unitId: lease.unitId,
              free: free.has(lease.unitId),
              paidThrough: lease.endDate.toISOString(),
              monthlyRent: lease.monthlyRent,
              overdue,
              monthsNeeded,
              openBill: open && { invoiceNumber: open.invoiceNumber, amount: open.amount, months: open.months, checking: open.checking },
            }
          : null,
      },
    };
  } catch (e) {
    return errorOf(e, "Couldn't check this shop.");
  }
}

/**
 * Bring back a shop from Tenant History: the account is a verified tenant again,
 * with its shop, products, reviews and bills. With `leaseId` the ended lease
 * continues in the same unit; past the grace period that needs a payment.
 */
export async function recoverShopAction(input: { tenantId: string; leaseId?: string | null; payment?: PaymentForm | null }) {
  try {
    const staff = await requireStaff("leasing");
    const tenantId = String(input?.tenantId ?? "");
    const leaseId = input?.leaseId ? String(input.leaseId) : null;
    const pay = leaseId && input?.payment ? checkPayment(input.payment) : null;
    const [by, audit, settings] = await Promise.all([staffActor(staff.id), auditor(staff.id), getLeaseSettings()]);

    const out = await prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { id: true, userId: true, shopName: true, status: true, user: { select: { role: true, isBlacklisted: true } } },
      });
      if (!tenant) throw new UserError("This shop was deleted, so it can't be recovered.");
      const wasPast = tenant.status === "PAST";
      if (!wasPast && (!leaseId || tenant.status !== "ACTIVE")) throw new UserError("This shop is not in Tenant History any more. Reload the page.");
      const fromCustomer = CUSTOMER_ROLES.includes(tenant.user.role);
      if (!fromCustomer && tenant.user.role !== "TENANT") throw new UserError("This account is a staff account now, so its shop can't be recovered.");
      if (tenant.user.isBlacklisted) throw new UserError("This account is suspended. Unblock it in User Management first.");

      if (wasPast) {
        const back = await tx.tenant.updateMany({
          where: { id: tenant.id, status: "PAST" },
          data: { status: "ACTIVE", unitId: "PENDING_ASSIGNMENT", isOpen: true },
        });
        if (!back.count) throw new UserError("Someone just recovered this shop. Reload the page.");
        if (fromCustomer) await tx.user.update({ where: { id: tenant.userId }, data: { role: "TENANT" } });
      }

      let unitId: string | null = null;
      let renewed: Awaited<ReturnType<typeof renewLease>> | null = null;
      let others: string[] = [];
      if (leaseId) {
        const lease = await tx.lease.findUnique({ where: { id: leaseId }, select: { tenantId: true, unitId: true, status: true, endDate: true } });
        if (!lease || lease.tenantId !== tenant.id || lease.status !== "ENDED") throw new UserError("This lease can't be recovered. Reload the page.");
        unitId = lease.unitId;
        const claimed = await tx.areaSlot.updateMany({
          where: { unit_id: unitId, status: "AVAILABLE" },
          data: { status: "OCCUPIED", tenant_id: tenant.userId },
        });
        if (!claimed.count) throw new UserError(`Unit ${unitId} is not available any more. Recover the shop without the unit instead.`);
        const reopened = await tx.lease.updateMany({
          where: { id: leaseId, status: "ENDED" },
          data: { status: "ACTIVE", endedAt: null, endReason: null, noticesSent: [] },
        });
        if (!reopened.count) throw new UserError("Someone just recovered this lease. Reload the page.");
        if (pay) renewed = await renewLease(tx, leaseId, pay, by, audit);
        // Otherwise the daily job would end it again tonight.
        if (renewalStage(renewed?.newEnd ?? lease.endDate, settings) === "OVERDUE") {
          throw new UserError(
            pay
              ? `This payment covers up to ${formatPHDate(renewed!.newEnd)}, which is still past the grace period. Add more months.`
              : "The rent is past the grace period. Record a payment to bring the unit back.",
          );
        }
        // Anyone else waiting on this space hears it's gone.
        const waiting = await tx.rentRequest.findMany({
          where: { unitId, status: "PENDING" },
          select: { id: true, tenant: { select: { userId: true } } },
        });
        await tx.rentRequest.updateMany({
          where: { id: { in: waiting.map((w) => w.id) } },
          data: { status: "REJECTED", adminComment: "This space was rented to another tenant.", decidedById: staff.id, decidedAt: systemNow() },
        });
        others = waiting.map((w) => w.tenant.userId).filter((id) => id !== tenant.userId);
        await syncTenantUnit(tx, tenant.id);
        await tx.tenant.update({ where: { id: tenant.id }, data: { isOpen: true } });
      }
      const name = tenant.shopName || "New shop";
      await tx.auditLog.create({
        data: audit({
          area: leaseId ? "LEASES" : "TENANTS",
          action: "RECOVERED",
          targetId: leaseId ?? tenant.id,
          summary: wasPast ? `Recovered the shop ${name}${unitId ? ` with Unit ${unitId}` : ""}` : `Recovered the lease of ${name}, Unit ${unitId}`,
          changes: wasPast ? auditChanges([["Status", "PAST", "ACTIVE"]]) : [],
        }),
      });
      return { tenant, wasPast, fromCustomer, unitId, renewed, others };
    });

    if (out.fromCustomer) await cancelInvitations(out.tenant.userId);
    forgetAccount(out.tenant.userId);
    after(async () => {
      await notify("MERCHANT_APPLICATION_UPDATE", {
        recipients: [out.tenant.userId],
        ...(out.unitId && { unitId: out.unitId }),
        title: out.wasPast ? "Your shop is back" : `Unit ${out.unitId} is yours again`,
        message: out.unitId
          ? `The mall office recovered ${out.wasPast ? `${out.tenant.shopName || "your shop"} and ` : ""}your lease for Unit ${out.unitId}.${out.fromCustomer ? " Sign in again as a tenant." : ""}`
          : `The mall office recovered ${out.tenant.shopName || "your shop"}. Your account is verified, so you can request a space.${out.fromCustomer ? " Sign in again as a tenant." : ""}`,
        link: "/tenantdashboard/rent-a-space",
      });
      if (out.renewed) await sendRenewalNotices(out.renewed);
      if (out.others.length) {
        await notify("MERCHANT_APPLICATION_UPDATE", {
          recipients: out.others,
          title: `Rent request closed: Unit ${out.unitId}`,
          message: `Unit ${out.unitId} was rented to another tenant. You can request a different space.`,
          link: "/tenantdashboard/rent-a-space",
          email: false,
        });
      }
    });
    revalidateLeasing();
    return { success: true as const, unitId: out.unitId };
  } catch (e) {
    if ((e as { code?: string })?.code === "P2002") return fail("This space already has an active lease.");
    return errorOf(e, "Couldn't recover this shop.");
  }
}

export async function saveLeaseSettingsAction(input: LeaseSettingsData) {
  try {
    const staff = await requireStaff("leasing");
    const clean = cleanSettings(input);
    if (typeof clean === "string") return fail(clean);
    const before = await getLeaseSettings();
    const changes = auditChanges([
      ["Reminder days before the due date", before.reminderDays.join(", "), clean.reminderDays.join(", ")],
      ["Grace period in days", before.graceDays, clean.graceDays],
      ["Final warning in days", before.finalWarningDays, clean.finalWarningDays],
      ["Days before the due date a bill is prepared", before.billDaysBefore, clean.billDaysBefore],
    ]);
    const entry = await auditEntry(staff.id, { area: "LEASES", action: "CHANGED", summary: "Changed the lease settings", changes });
    await prisma.$transaction([
      prisma.leaseSettings.upsert({ where: { id: "singleton" }, create: { id: "singleton", ...clean }, update: clean }),
      ...(changes.length ? [prisma.auditLog.create({ data: entry })] : []),
    ]);
    revalidatePath("/admindashboard/renewals");
    return { success: true as const, settings: clean };
  } catch (e) {
    return errorOf(e, "Couldn't save the settings.");
  }
}

function revalidateLeasing() {
  revalidatePath("/admindashboard/rent-requests");
  revalidatePath("/admindashboard/renewals");
  revalidatePath("/admindashboard/space-manager");
  revalidatePath("/tenantdashboard/rent-a-space");
  revalidatePath("/available-spaces");
}
