"use server";

import { logSpace } from "@/lib/space-log-server";
import { prisma } from "@srmall/database";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { requireTenantRecord } from "@/lib/action-guard";
import { AccessDenied } from "@/lib/auth-server";
import { contractedUntil } from "@/lib/contracts";
import { addDays, peso, type InvoiceLine } from "@/lib/leasing";
import { getLeaseSettings, invoiceNumber } from "@/lib/leasing-server";
import { notify } from "@/lib/notify";
import { formatPHDate } from "@/lib/ph-date";
import { PROOF_FOLDER, QR_METHODS, isOwnUpload } from "@/lib/payment-proof";
import { OPEN_BILL, advanceBlocker, advanceDescription, advanceQuote, isAdvanceBill, isRentBill, sameDay } from "@/lib/rent-bills";
import { TERMS_ERROR } from "@/lib/terms";
import { systemNow } from "@/lib/clock";

type Result = { success: true } | { success: false; error: string };

export type AdvanceForm = {
  leaseId: string;
  months: number;
  /** What the tenant was shown and paid. Both must still be right. */
  amount: number;
  periodStart: string;
  /** The uploaded picture of the proof. */
  url: string;
  storageKey: string;
  /** The QR code they paid with, when they used one. */
  method?: string;
  /** The tenant ticked the payment proof terms. */
  acceptedTerms?: boolean;
};

/** An unpaid advance that isn't waiting to be checked. */
const CANCELLABLE = OPEN_BILL.filter((status) => status !== "REVIEWING");

class AdvanceError extends Error {}

const fail = (error: string): Result => ({ success: false, error });

function failed(e: unknown, fallback: string): Result {
  if (e instanceof AccessDenied || e instanceof AdvanceError) return fail(e.message);
  console.error("[ADVANCE]", e);
  return fail(fallback);
}

function refresh() {
  revalidatePath("/tenantdashboard/payments");
  revalidatePath("/admindashboard/tenant-monitoring");
  revalidatePath("/admindashboard/payments");
  revalidatePath("/admindashboard/renewals");
}

/** The signed-in owner, or their staff working in that lease's space. */
async function requireLeaseTenant(tenantId: string, leaseId: string | null) {
  const account = await requireTenantRecord(tenantId, { sections: ["payments"] });
  if (account.tenantStaff && account.tenantStaff.leaseId !== leaseId) throw new AccessDenied();
  return account;
}

/**
 * Pay rent ahead online. The bill is made here, with the proof, so a tenant who
 * only looks at the totals leaves nothing behind. Staff approve or reject it
 * like any other proof; approving moves the lease's paid-through date.
 */
export async function payAdvanceAction(form: AdvanceForm): Promise<Result> {
  try {
    if (form?.acceptedTerms !== true) return fail(TERMS_ERROR);
    const lease = await prisma.lease.findUnique({ where: { id: String(form.leaseId) }, select: { id: true, tenantId: true } });
    await requireLeaseTenant(lease?.tenantId ?? "", lease?.id ?? null);
    if (!lease) return fail("This lease no longer exists.");
    const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_CLOUD_NAME;
    if (!isOwnUpload(form.url, form.storageKey, PROOF_FOLDER, cloudName)) return fail("Upload the picture of your proof again.");
    const settings = await getLeaseSettings();
    const months = Number(form.months);

    const sent = await prisma.$transaction(async (tx) => {
      // Holds the lease, so a second send waits and then sees the first bill.
      const held = await tx.lease.updateMany({ where: { id: lease.id, status: "ACTIVE" }, data: { updatedAt: systemNow() } });
      if (!held.count) throw new AdvanceError("This lease has ended.");
      const found = await tx.lease.findUniqueOrThrow({
        where: { id: lease.id },
        select: {
          status: true,
          unitId: true,
          endDate: true,
          monthlyRent: true,
          tenant: { select: { shopName: true } },
          contracts: { where: { cancelledAt: null }, select: { startDate: true, endDate: true } },
        },
      });
      const current = { ...found, contractEnd: contractedUntil(found.contracts) };
      // An unsent monthly draft for this period would bill it twice. It is
      // prepared again if this advance is cancelled.
      await tx.rentDraft.deleteMany({ where: { leaseId: lease.id, status: "PENDING", periodStart: current.endDate } });
      const open = await tx.invoice.findMany({
        where: { leaseId: lease.id, status: { in: OPEN_BILL } },
        select: { leaseId: true, periodStart: true, periodEnd: true },
      });
      const blocker = advanceBlocker(current, open.some(isRentBill), settings);
      if (blocker) throw new AdvanceError(blocker);
      const quote = advanceQuote(current, months);
      if (!quote) throw new AdvanceError("Choose how many months to pay.");
      if (quote.amount !== Number(form.amount) || !sameDay(quote.periodStart, String(form.periodStart))) {
        throw new AdvanceError("Your rent or due date has changed. Close this and check the new total. If you already paid, contact the mall office.");
      }

      const { periodStart, periodEnd, amount } = quote;
      const period = `${formatPHDate(periodStart)} to ${formatPHDate(addDays(periodEnd, -1))}`;
      const lines: InvoiceLine[] = [
        { description: `Advance rent for Unit ${current.unitId}, ${period}`, quantity: months, unitPrice: current.monthlyRent, amount },
      ];
      const invoice = await tx.invoice.create({
        data: {
          invoiceNumber: invoiceNumber(),
          tenantId: lease.tenantId,
          leaseId: lease.id,
          unitId: current.unitId,
          month: months === 1 ? periodStart.toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short", year: "numeric" }) : period,
          amount,
          status: "REVIEWING",
          dueDate: periodStart,
          periodStart,
          periodEnd,
          lineItems: lines,
          description: advanceDescription(current.unitId, months),
          depositSlipUrl: form.url,
          storageKey: form.storageKey,
          paymentMethod: QR_METHODS.find((m) => m === form.method) ?? null,
        },
        select: { invoiceNumber: true, amount: true },
      });
      return { invoice, unitId: current.unitId, shopName: current.tenant.shopName };
    });

    await logSpace({
      section: "STORE_PAYMENTS",
      action: "SENT",
      leaseId: lease.id,
      summary: `Sent an advance payment for ${months} month${months === 1 ? "" : "s"}, ${sent.invoice.invoiceNumber}, ${peso(sent.invoice.amount)}`,
    });
    after(() =>
      notify("DEPOSIT_SLIP_SUBMITTED", {
        title: "Advance payment proof to check",
        message: `${sent.invoice.invoiceNumber}: ${peso(sent.invoice.amount)} for ${sent.shopName || "a shop"} (Unit ${sent.unitId}), ${months} month${months === 1 ? "" : "s"} ahead, is awaiting verification.`,
        // Opens this tenant, on the Payments tab.
        link: `/admindashboard/tenant-monitoring?tenant=${lease.tenantId}`,
      }),
    );
    refresh();
    return { success: true };
  } catch (e) {
    return failed(e, "Couldn't send your advance payment. Please try again.");
  }
}

/**
 * Drop an advance whose proof was rejected, so the rent can be billed month by
 * month again. The bill is kept as cancelled.
 */
export async function cancelAdvanceAction(invoiceId: string): Promise<Result> {
  try {
    const bill = await prisma.invoice.findUnique({
      where: { id: String(invoiceId) },
      select: {
        id: true,
        invoiceNumber: true,
        tenantId: true,
        leaseId: true,
        periodStart: true,
        periodEnd: true,
        description: true,
        amount: true,
        status: true,
        tenant: { select: { shopName: true } },
      },
    });
    const account = await requireLeaseTenant(bill?.tenantId ?? "", bill?.leaseId ?? null);
    if (!bill) return fail("This bill no longer exists.");
    if (!isAdvanceBill(bill)) return fail("Only an advance payment can be cancelled here.");
    if (bill.status === "REVIEWING") return fail("Your proof is being checked, so this can't be cancelled now.");
    if (!CANCELLABLE.includes(bill.status)) return fail("Only an unpaid advance payment can be cancelled.");
    const user = await prisma.user.findUnique({ where: { id: account.id }, select: { name: true, email: true } });

    await prisma.$transaction(async (tx) => {
      const done = await tx.invoice.updateMany({ where: { id: bill.id, status: { in: CANCELLABLE } }, data: { status: "VOID" } });
      if (!done.count) throw new AdvanceError("This bill just changed. Reload the page and check it again.");
      // Payment history and the space's activity log: the audit log is for mall staff.
      await tx.paymentLog.create({
        data: {
          invoiceId: bill.id,
          invoiceNumber: bill.invoiceNumber,
          tenantId: bill.tenantId,
          shopName: bill.tenant.shopName,
          action: "BILL_CANCELLED",
          amount: bill.amount,
          reason: "Advance payment cancelled by the tenant.",
          actorId: account.id,
          actorName: user?.name || user?.email || null,
        },
      });
    });
    await logSpace({
      section: "STORE_PAYMENTS",
      action: "CANCELLED",
      leaseId: bill.leaseId,
      summary: `Cancelled the advance payment ${bill.invoiceNumber}, ${peso(bill.amount)}`,
    });
    refresh();
    return { success: true };
  } catch (e) {
    return failed(e, "Couldn't cancel the advance payment.");
  }
}
