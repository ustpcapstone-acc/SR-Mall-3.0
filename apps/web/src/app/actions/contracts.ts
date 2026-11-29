"use server";

/**
 * Lease contracts. Staff with Leasing make them and upload the signed copy;
 * staff who handle payments or tenants can read them, and so can the shop owner
 * for their own space.
 */
import { prisma } from "@srmall/database";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { holds } from "@/lib/action-guard";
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
import { createContract } from "@/lib/contracts-server";
import { peso } from "@/lib/leasing";
import { getLeaseSettings } from "@/lib/leasing-server";
import { notify } from "@/lib/notify";
import { staffActor } from "@/lib/payments-server";
import { phDayStart, toPHDateInput } from "@/lib/ph-date";
import { privateFileUrl } from "@/lib/upload-server";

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
        nextStart: toPHDateInput(contractedUntil(lease.contracts) ?? lease.startDate),
        lease: {
          id: lease.id,
          unitId: lease.unitId,
          shopName: lease.shop?.shopName || lease.tenant.shopName || "New shop",
          active,
          monthlyRent: lease.monthlyRent,
        },
        rows: lease.contracts.map((c) => ({
          id: c.id,
          contractNumber: c.contractNumber,
          unitId: c.unitId,
          startDate: c.startDate.toISOString(),
          endDate: c.endDate.toISOString(),
          months: c.months,
          monthlyRent: c.monthlyRent,
          deposit: c.deposit,
          status: contractStatus({ ...c, signed: !!c.signedFileUrl }, active),
          details: c.details as unknown as ContractDetails,
          signedOn: c.signedOn?.toISOString() ?? null,
          cancelReason: c.cancelReason,
          createdAt: c.createdAt.toISOString(),
        })),
      },
    };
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
      const held = await tx.lease.updateMany({ where: { id: String(leaseId), status: "ACTIVE" }, data: { updatedAt: new Date() } });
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
    if (typed > toPHDateInput(new Date())) return fail("The signing date can't be in the future.");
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
        data: { cancelledAt: new Date(), cancelReason: reason },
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
