"use server";

/**
 * Lease contracts. Staff with Leasing make them and upload the signed copy;
 * staff who handle payments or tenants can read them, and so can the shop owner
 * for their own space.
 */
import { prisma, type Prisma } from "@srmall/database";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import type { BillToPay } from "@/app/actions/workspace";
import { holds, requireStaffAny } from "@/lib/action-guard";
import { auditFacts } from "@/lib/audit";
import { auditor } from "@/lib/audit-server";
import { AccessDenied, currentAccount, requireStaff } from "@/lib/auth-server";
import {
  checkContract,
  contractStatus,
  contractedUntil,
  isContractFile,
  periodText,
  type ContractDetails,
  type ContractForm,
  type ContractStatus,
} from "@/lib/contracts";
import { contractSchedule, type TimelineEntry } from "@/lib/contract-schedule";
import { createContract } from "@/lib/contracts-server";
import { invoiceStatus, peso } from "@/lib/leasing";
import { getLeaseSettings } from "@/lib/leasing-server";
import { notify } from "@/lib/notify";
import { PAYMENT_ACTION_LABEL, officeNote, toLogEntry } from "@/lib/payments";
import { PAYMENT_STAFF, staffActor } from "@/lib/payments-server";
import { phDayStart, toPHDateInput } from "@/lib/ph-date";
import { isAdvanceBill } from "@/lib/rent-bills";
import { privateFileUrl } from "@/lib/upload-server";
import { systemNow } from "@/lib/clock";

type Fail = { success: false; error: string };
type Result = { success: true } | Fail;

export type ContractRow = {
  id: string;
  contractNumber: string;
  unitId: string;
  startDate: string;
  endDate: string;
  months: number;
  monthlyRent: number;
  deposit: number;
  status: ContractStatus;
  details: ContractDetails;
  signedOn: string | null;
  cancelReason: string | null;
  createdAt: string;
};

export type ContractList = {
  rows: ContractRow[];
  lease: { id: string; unitId: string; shopName: string; active: boolean; monthlyRent: number };
  /** Staff with Leasing: may make, sign and cancel contracts. */
  canManage: boolean;
  /** The shop owner is looking, not staff. */
  tenantView: boolean;
  /** May open a contract's payment schedule page. */
  canViewSchedule: boolean;
  /** Where the next contract would start (YYYY-MM-DD). */
  nextStart: string;
};

class ContractError extends Error {}

const fail = (error: string): Fail => ({ success: false, error });

function failed(e: unknown, fallback: string): Fail {
  if (e instanceof AccessDenied || e instanceof ContractError) return fail(e.message);
  console.error("[CONTRACT]", e);
  return fail(fallback);
}

function refresh() {
  revalidatePath("/admindashboard");
  revalidatePath("/admindashboard/renewals");
  revalidatePath("/admindashboard/tenant-monitoring");
  revalidatePath("/tenantdashboard/rent-a-space");
  revalidatePath("/tenantdashboard/payments");
}

/** Staff who work with leases, or the owner of the shop that rents the space. */
async function requireReader(ownerUserId: string | undefined) {
  const account = await currentAccount();
  if (account?.type === "ADMIN" && holds(account, "leasing", "payments", "tenant_monitoring")) return account;
  if (account?.type === "TENANT" && !account.tenantStaff && account.id === ownerUserId) return account;
  throw new AccessDenied();
}

type SavedContract = Prisma.ContractGetPayload<object>;

function toRow(c: SavedContract, leaseActive: boolean): ContractRow {
  return {
    id: c.id,
    contractNumber: c.contractNumber,
    unitId: c.unitId,
    startDate: c.startDate.toISOString(),
    endDate: c.endDate.toISOString(),
    months: c.months,
    monthlyRent: c.monthlyRent,
    deposit: c.deposit,
    status: contractStatus({ ...c, signed: !!c.signedFileUrl }, leaseActive),
    details: c.details as unknown as ContractDetails,
    signedOn: c.signedOn?.toISOString() ?? null,
    cancelReason: c.cancelReason,
    createdAt: c.createdAt.toISOString(),
  };
}

export async function listContractsAction(leaseId: string): Promise<{ success: true; data: ContractList } | Fail> {
  try {
    const lease = await prisma.lease.findUnique({
      where: { id: String(leaseId) },
      select: {
        id: true,
        unitId: true,
        status: true,
        startDate: true,
        monthlyRent: true,
        shop: { select: { shopName: true } },
        tenant: { select: { userId: true, shopName: true } },
        contracts: { orderBy: [{ startDate: "desc" }, { createdAt: "desc" }] },
      },
    });
    const account = await requireReader(lease?.tenant.userId);
    if (!lease) return fail("This lease no longer exists.");
    const active = lease.status === "ACTIVE";
    return {
      success: true,
      data: {
        canManage: account.type === "ADMIN" && holds(account, "leasing"),
        tenantView: account.type === "TENANT",
        canViewSchedule: account.type === "TENANT" || holds(account, ...PAYMENT_STAFF),
        nextStart: toPHDateInput(contractedUntil(lease.contracts) ?? lease.startDate),
        lease: {
          id: lease.id,
          unitId: lease.unitId,
          shopName: lease.shop?.shopName || lease.tenant.shopName || "New shop",
          active,
          monthlyRent: lease.monthlyRent,
        },
        rows: lease.contracts.map((c) => toRow(c, active)),
      },
    };
  } catch (e) {
    return failed(e, "Couldn't load the contracts.");
  }
}

export type ContractEvent = { id: string; at: string; text: string; detail: string | null };

export type ContractPage = {
  contract: ContractRow;
  lease: { id: string; unitId: string; shopName: string; active: boolean; monthlyRent: number; paidThrough: string };
  canManage: boolean;
  tenantView: boolean;
  schedule: {
    entries: TimelineEntry[];
    /** Bills of the same time that are not one of its months. */
    others: TimelineEntry[];
    paidMonths: number;
    next: { date: string; amount: number; status: string } | null;
    offDay: boolean;
  };
  /** The tenant's unpaid bills among those shown, to pay from this page. */
  toPay: BillToPay[];
  /** What happened to the contract and its bills, newest first. */
  history: ContractEvent[];
  /** Earlier and later contracts of the same lease. */
  related: { id: string; contractNumber: string; startDate: string; endDate: string; status: ContractStatus }[];
};

/** One contract with its payment schedule, for payment staff or the shop owner. */
export async function getContractPageAction(contractId: string): Promise<{ success: true; data: ContractPage } | Fail> {
  try {
    const contract = await prisma.contract.findUnique({
      where: { id: String(contractId) },
      include: {
        lease: {
          include: {
            shop: { select: { shopName: true } },
            tenant: { select: { userId: true, shopName: true } },
            contracts: { orderBy: [{ startDate: "desc" }, { createdAt: "desc" }] },
          },
        },
      },
    });
    const account = await requireReader(contract?.lease.tenant.userId);
    // The page shows payments, so staff need to be able to see those.
    if (account.type === "ADMIN" && !holds(account, ...PAYMENT_STAFF)) throw new AccessDenied();
    if (!contract) return fail("This contract no longer exists.");
    const lease = contract.lease;
    const tenantView = account.type === "TENANT";
    const active = lease.status === "ACTIVE";

    const bills = await prisma.invoice.findMany({
      where: { tenantId: lease.tenantId, OR: [{ leaseId: lease.id }, { leaseId: null, unitId: contract.unitId }] },
    });
    const schedule = contractSchedule({
      contract: { ...contract, cancelled: !!contract.cancelledAt },
      lease: { active, paidThrough: lease.endDate },
      bills,
    });

    // Its bills for the history, including voided ones of the same time.
    const shown = new Set(schedule.billIds);
    const related = bills.filter((b) => {
      const day = b.periodStart ?? b.dueDate;
      return shown.has(b.id) || (b.status === "VOID" && day >= contract.startDate && day < contract.endDate);
    });
    const logs = (
      await prisma.paymentLog.findMany({
        where: { invoiceId: { in: related.map((b) => b.id) } },
        orderBy: { createdAt: "desc" },
      })
    ).map(toLogEntry);

    // Staff names and staff-only notes stay with staff.
    const by = (name: string | null) => (tenantView || !name ? "" : ` by ${name}`);
    const history: ContractEvent[] = [
      { id: "made", at: contract.createdAt.toISOString(), text: `Contract made${by(contract.createdByName)}`, detail: null },
    ];
    if (contract.signedOn) {
      history.push({ id: "signed", at: contract.signedOn.toISOString(), text: `Contract signed, copy uploaded${by(contract.uploadedByName)}`, detail: null });
    }
    if (contract.cancelledAt) {
      history.push({ id: "cancelled", at: contract.cancelledAt.toISOString(), text: "Contract cancelled", detail: contract.cancelReason });
    }
    for (const b of related) {
      if (logs.some((l) => l.invoiceId === b.id && l.action === "BILL_SENT")) continue;
      history.push({ id: `bill-${b.id}`, at: b.createdAt.toISOString(), text: `Bill ${b.invoiceNumber} made, ${peso(b.amount)}`, detail: null });
    }
    for (const l of logs) {
      const bill = related.find((b) => b.id === l.invoiceId);
      history.push({
        id: l.id,
        at: l.createdAt,
        text: `${PAYMENT_ACTION_LABEL[l.action] ?? l.action}: ${bill?.invoiceNumber ?? "bill"}, ${peso(l.amount)}${by(l.actorName)}`,
        // The tenant is told why a proof was rejected; other reasons are office notes.
        detail: tenantView && l.action !== "SLIP_REJECTED" ? null : l.reason,
      });
    }
    history.sort((a, b) => b.at.localeCompare(a.at));

    const now = systemNow();
    const toPay: BillToPay[] = !tenantView
      ? []
      : bills
          .filter((b) => shown.has(b.id) && ["DUE", "OVERDUE"].includes(invoiceStatus(b.status, b.dueDate, now)))
          .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())
          .map((b) => ({
            id: b.id,
            invoiceNumber: b.invoiceNumber,
            description: b.description || `Rent, ${b.month}`,
            unitId: b.unitId,
            dueDate: b.dueDate.toISOString(),
            amount: Number(b.amount) || 0,
            overdue: invoiceStatus(b.status, b.dueDate, now) === "OVERDUE",
            checking: b.status === "REVIEWING",
            officeNote: b.status === "REVIEWING" ? null : officeNote(logs.find((l) => l.invoiceId === b.id)),
            advance: isAdvanceBill(b),
          }));

    return {
      success: true,
      data: {
        contract: toRow(contract, active),
        lease: {
          id: lease.id,
          unitId: lease.unitId,
          shopName: lease.shop?.shopName || lease.tenant.shopName || "New shop",
          active,
          monthlyRent: lease.monthlyRent,
          paidThrough: lease.endDate.toISOString(),
        },
        canManage: account.type === "ADMIN" && holds(account, "leasing"),
        tenantView,
        schedule,
        toPay,
        history,
        related: lease.contracts
          .filter((c) => c.id !== contract.id)
          .map((c) => {
            const row = toRow(c, active);
            return { id: row.id, contractNumber: row.contractNumber, startDate: row.startDate, endDate: row.endDate, status: row.status };
          }),
      },
    };
  } catch (e) {
    return failed(e, "Couldn't load the contract.");
  }
}

export type ContractOverviewRow = {
  key: string;
  /** Null for a rented space that has no current contract. */
  contractId: string | null;
  contractNumber: string | null;
  leaseId: string;
  shopName: string;
  unitId: string;
  startDate: string | null;
  endDate: string | null;
  monthlyRent: number;
  status: ContractStatus | "NONE";
};

/** Tenant Monitoring: every contract, and the rented spaces still without one. */
export async function getContractOverviewAction(): Promise<{ success: true; data: ContractOverviewRow[] } | Fail> {
  try {
    await requireStaffAny(...PAYMENT_STAFF);
    const leases = await prisma.lease.findMany({
      where: { OR: [{ status: "ACTIVE" }, { contracts: { some: {} } }] },
      include: { shop: { select: { shopName: true } }, tenant: { select: { shopName: true } }, contracts: { orderBy: { startDate: "desc" } } },
    });
    const now = systemNow();
    const rows: ContractOverviewRow[] = [];
    for (const lease of leases) {
      const active = lease.status === "ACTIVE";
      const shopName = lease.shop?.shopName || lease.tenant.shopName || "New shop";
      if (active && !lease.contracts.some((c) => !c.cancelledAt && c.endDate > now)) {
        rows.push({
          key: `lease-${lease.id}`,
          contractId: null,
          contractNumber: null,
          leaseId: lease.id,
          shopName,
          unitId: lease.unitId,
          startDate: null,
          endDate: null,
          monthlyRent: lease.monthlyRent,
          status: "NONE",
        });
      }
      for (const c of lease.contracts) {
        const row = toRow(c, active);
        rows.push({
          key: c.id,
          contractId: c.id,
          contractNumber: c.contractNumber,
          leaseId: lease.id,
          shopName,
          unitId: c.unitId,
          startDate: row.startDate,
          endDate: row.endDate,
          monthlyRent: c.monthlyRent,
          status: row.status,
        });
      }
    }
    rows.sort((a, b) => a.shopName.localeCompare(b.shopName) || (b.startDate ?? "9").localeCompare(a.startDate ?? "9"));
    return { success: true, data: rows };
  } catch (e) {
    return failed(e, "Couldn't load the contracts.");
  }
}

/** A contract for a lease that has none yet, or the one that follows. */
export async function createContractAction(leaseId: string, form: ContractForm): Promise<Result> {
  try {
    const staff = await requireStaff("leasing");
    const by = await staffActor(staff.id);
    const audit = await auditor(staff.id);
    const { graceDays } = await getLeaseSettings();

    const made = await prisma.$transaction(async (tx) => {
      // Holds the lease, so two people can't make overlapping contracts.
      const held = await tx.lease.updateMany({ where: { id: String(leaseId), status: "ACTIVE" }, data: { updatedAt: systemNow() } });
      if (!held.count) throw new ContractError("This lease has ended.");
      const lease = await tx.lease.findUniqueOrThrow({
        where: { id: String(leaseId) },
        select: { id: true, tenant: { select: { userId: true, shopName: true } }, contracts: { select: { startDate: true, endDate: true, cancelledAt: true } } },
      });
      const terms = checkContract(form, lease.contracts);
      if (typeof terms === "string") throw new ContractError(terms);
      const contract = await createContract(tx, { ...terms, leaseId: lease.id, graceDays, createdByName: by.name });
      await tx.auditLog.create({
        data: audit({
          area: "LEASES",
          action: "CREATED",
          targetId: contract.id,
          summary: `Made contract ${contract.contractNumber} for ${lease.tenant.shopName || "New shop"}, Unit ${contract.unitId}`,
          changes: auditFacts("after", [
            ["Covers", periodText(contract.startDate, contract.endDate)],
            ["Monthly rent", peso(terms.monthlyRent)],
            ["Security deposit", peso(terms.deposit)],
          ]),
        }),
      });
      return { contract, userId: lease.tenant.userId };
    });

    after(() =>
      notify("EXPIRING_CONTRACTS", {
        recipients: [made.userId],
        unitId: made.contract.unitId,
        title: `Contract ready: Unit ${made.contract.unitId}`,
        message: `Contract ${made.contract.contractNumber} (${periodText(made.contract.startDate, made.contract.endDate)}) is under Rent a Space. Please sign it at the mall office.`,
        link: "/tenantdashboard/rent-a-space",
      }),
    );
    refresh();
    return { success: true };
  } catch (e) {
    return failed(e, "Couldn't make the contract.");
  }
}

/** The scan or photo of the contract both sides signed. */
export async function saveSignedContractAction(
  contractId: string,
  file: { url: string; storageKey: string; signedOn: string },
): Promise<Result> {
  try {
    const staff = await requireStaff("leasing");
    const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_CLOUD_NAME;
    if (!isContractFile(file?.url, file?.storageKey, cloudName)) return fail("Upload the signed copy again.");
    const typed = String(file.signedOn ?? "");
    const signedOn = /^\d{4}-\d{2}-\d{2}$/.test(typed) ? phDayStart(typed) : null;
    if (!signedOn || Number.isNaN(signedOn.getTime()) || toPHDateInput(signedOn) !== typed) return fail("Enter the day it was signed.");
    if (typed > toPHDateInput(systemNow())) return fail("The signing date can't be in the future.");
    const by = await staffActor(staff.id);
    const audit = await auditor(staff.id);
    const contract = await prisma.contract.findUnique({
      where: { id: String(contractId) },
      select: {
        id: true,
        contractNumber: true,
        unitId: true,
        signedFileUrl: true,
        cancelledAt: true,
        lease: { select: { tenant: { select: { userId: true, shopName: true } } } },
      },
    });
    if (!contract) return fail("This contract no longer exists.");
    if (contract.cancelledAt) return fail("This contract was cancelled.");
    const replaced = !!contract.signedFileUrl;

    await prisma.$transaction(async (tx) => {
      const done = await tx.contract.updateMany({
        where: { id: contract.id, cancelledAt: null },
        data: { signedFileUrl: file.url, signedFileKey: file.storageKey, signedOn, uploadedByName: by.name },
      });
      if (!done.count) throw new ContractError("This contract just changed. Close this and check it again.");
      await tx.auditLog.create({
        data: audit({
          area: "LEASES",
          action: "CHANGED",
          targetId: contract.id,
          summary: `${replaced ? "Replaced" : "Uploaded"} the signed copy of contract ${contract.contractNumber} of ${contract.lease.tenant.shopName || "New shop"}`,
          changes: auditFacts("after", [["Signed on", typed]]),
        }),
      });
    });

    after(() =>
      notify("EXPIRING_CONTRACTS", {
        recipients: [contract.lease.tenant.userId],
        unitId: contract.unitId,
        title: `Signed contract saved: Unit ${contract.unitId}`,
        message: `The signed copy of contract ${contract.contractNumber} is now under Rent a Space.`,
        link: "/tenantdashboard/rent-a-space",
        email: false,
      }),
    );
    refresh();
    return { success: true };
  } catch (e) {
    return failed(e, "Couldn't save the signed copy.");
  }
}

/** For a contract made by mistake. It stays on record as cancelled. */
export async function cancelContractAction(contractId: string, why: string): Promise<Result> {
  try {
    const staff = await requireStaff("leasing");
    const reason = String(why ?? "").trim().slice(0, 500);
    if (reason.length < 3) return fail("Write why you are cancelling it.");
    const audit = await auditor(staff.id);
    const contract = await prisma.contract.findUnique({
      where: { id: String(contractId) },
      select: { id: true, contractNumber: true, unitId: true, lease: { select: { tenant: { select: { userId: true, shopName: true } } } } },
    });
    if (!contract) return fail("This contract no longer exists.");

    await prisma.$transaction(async (tx) => {
      const done = await tx.contract.updateMany({
        where: { id: contract.id, cancelledAt: null },
        data: { cancelledAt: systemNow(), cancelReason: reason },
      });
      if (!done.count) throw new ContractError("This contract was already cancelled.");
      await tx.auditLog.create({
        data: audit({
          area: "LEASES",
          action: "CANCELLED",
          targetId: contract.id,
          summary: `Cancelled contract ${contract.contractNumber} of ${contract.lease.tenant.shopName || "New shop"}, Unit ${contract.unitId}`,
          reason,
        }),
      });
    });

    after(() =>
      notify("EXPIRING_CONTRACTS", {
        recipients: [contract.lease.tenant.userId],
        unitId: contract.unitId,
        title: `Contract cancelled: Unit ${contract.unitId}`,
        message: `Contract ${contract.contractNumber} was cancelled: ${reason}`,
        link: "/tenantdashboard/rent-a-space",
        email: false,
      }),
    );
    refresh();
    return { success: true };
  } catch (e) {
    return failed(e, "Couldn't cancel the contract.");
  }
}

/** A short-lived link to the signed copy. */
export async function getSignedContractLinkAction(contractId: string): Promise<{ success: true; url: string } | Fail> {
  try {
    const contract = await prisma.contract.findUnique({
      where: { id: String(contractId) },
      select: { signedFileUrl: true, signedFileKey: true, lease: { select: { tenant: { select: { userId: true } } } } },
    });
    await requireReader(contract?.lease.tenant.userId);
    if (!contract?.signedFileUrl) return fail("No signed copy yet.");
    return { success: true, url: await privateFileUrl(contract.signedFileUrl, contract.signedFileKey) };
  } catch (e) {
    return failed(e, "Couldn't open the signed copy.");
  }
}
