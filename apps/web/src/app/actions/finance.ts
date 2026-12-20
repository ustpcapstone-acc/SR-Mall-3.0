"use server";

import { logSpace } from "@/lib/space-log-server";
import { audited } from "@/lib/audit-server";
import { billsInWorkspace } from "@/lib/workspace-server";
import { requireStaffAny, requireStore, requireTenantRecord } from "@/lib/action-guard";
import { AccessDenied } from "@/lib/auth-server";
import { REASON_LIMITS, checkReceipt, toLogEntry, type PaymentAction, type ReceiptForm } from "@/lib/payments";
import { PROOF_FOLDER, QR_METHODS, RESEND_DAYS, isOwnUpload } from "@/lib/payment-proof";
import { TERMS_ERROR } from "@/lib/terms";
import { PAYMENT_STAFF, logPayment, staffActor } from "@/lib/payments-server";
import { daysUntil, isOverdueBill, peso } from "@/lib/leasing";
import { RentBillError, applyRentPayment, reverseRentPayment } from "@/lib/rent-bills-server";
import { isAdvanceBill, rentLateWithoutBill } from "@/lib/rent-bills";
import { formatPHDate } from "@/lib/ph-date";
import { prisma } from "@srmall/database";
import { safeUserSelect } from "@/lib/user-select";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { sendNotifyEmail } from "@/lib/notify-email";
import { notify } from "@/lib/notify";
import { sendPaymentReceipt } from "@/lib/payment-receipt";
import { systemNow, systemTime } from "@/lib/clock";

export async function getTenantInvoices(tenantId: string) {
  try {
    const account = await requireTenantRecord(tenantId, { sections: ["payments"], staff: PAYMENT_STAFF });
    // Store staff see only the invoices of the space they work in.
    const staffLease = account.tenantStaff?.leaseId;
    const invoices = await (prisma as any).invoice.findMany({
      where: { tenantId, ...(staffLease && { OR: [{ leaseId: null }, { leaseId: staffLease }] }) },
      orderBy: { createdAt: "desc" },
    });
    return invoices;
  } catch (error: any) {
    console.error("Failed to fetch tenant invoices:", error);
    return [];
  }
}

/** A tenant's picture of their payment (deposit slip or screenshot) for one bill. */
export async function submitDepositSlip(
  invoiceId: string,
  url: string,
  storageKey?: string,
  /** The QR code they paid with, when they used one. */
  method?: string,
  /** The tenant ticked the payment proof terms. */
  acceptedTerms?: boolean,
) {
  try {
    if (acceptedTerms !== true) return { success: false, error: TERMS_ERROR };
    const owner = await (prisma as any).invoice.findUnique({ where: { id: invoiceId }, select: { tenantId: true, leaseId: true } });
    const account = await requireTenantRecord(owner?.tenantId ?? "", { sections: ["payments"] });
    if (account.tenantStaff && owner?.leaseId && owner.leaseId !== account.tenantStaff.leaseId) {
      return { success: false, error: "You don't have access to this." };
    }
    // Only a picture uploaded here counts, never a link from somewhere else.
    const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_CLOUD_NAME;
    if (!isOwnUpload(url, storageKey, PROOF_FOLDER, cloudName)) {
      return { success: false, error: "Upload the picture of your proof again." };
    }
    // A paid bill, or one already being checked, can't be changed by a new proof.
    const sent = await prisma.invoice.updateMany({
      where: { id: invoiceId, status: { in: UNPAID } },
      data: {
        depositSlipUrl: url,
        storageKey: storageKey || null,
        paymentMethod: QR_METHODS.find((m) => m === method) ?? null,
        referenceNo: null,
        status: "REVIEWING",
      },
    });
    if (!sent.count) return { success: false, error: "This bill is already paid or being checked." };
    const invoice = await (prisma as any).invoice.findUnique({
      where: { id: invoiceId },
      include: {
        tenant: {
          include: { user: { select: { id: true, name: true, email: true } } },
        },
      },
    });

    await logSpace({
      section: "STORE_PAYMENTS",
      action: "SENT",
      leaseId: owner?.leaseId,
      summary: `Sent the payment proof for ${invoice.invoiceNumber}, ${peso(invoice.amount)}`,
    });

    // 💰 Tell every admin a proof of payment is waiting for verification.
    await notify("DEPOSIT_SLIP_SUBMITTED", {
      title: "Payment proof to check",
      message: `${invoice.invoiceNumber}: ₱${invoice.amount} for ${
        invoice.tenant?.shopName || "a shop"
      } (Unit ${invoice.tenant?.unitId || "n/a"}) was uploaded and is now awaiting verification.`,
      // Opens this tenant, on the Payments tab.
      link: `/admindashboard/tenant-monitoring?tenant=${invoice.tenantId}`,
    });

    revalidatePath("/tenantdashboard/payments");
    revalidatePath("/admindashboard/tenant-monitoring");
    return { success: true, invoice };
  } catch (error: any) {
    console.error("Failed to submit payment proof:", error);
    return { success: false, error: error.message };
  }
}

export async function getAllInvoices() {
  try {
    await requireStaffAny(...PAYMENT_STAFF);
    const invoices = await (prisma as any).invoice.findMany({
      include: {
        tenant: {
          select: {
            shopName: true,
            unitId: true,
            user: { select: { email: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    return invoices;
  } catch (error: any) {
    console.error("Failed to fetch all invoices:", error);
    return [];
  }
}

// ─── Accepting, rejecting and voiding payments ───────────────────────────────

/** Unpaid and not waiting on a proof. */
const UNPAID = ["PENDING", "OVERDUE", "REJECTED"];

class PaymentError extends Error {}

/** `repeated`: the reference is already on another paid bill; staff may confirm it. */
type Result = { success: true; note?: string } | { success: false; error: string; repeated?: boolean };

const BILL = {
  id: true,
  invoiceNumber: true,
  tenantId: true,
  amount: true,
  status: true,
  month: true,
  unitId: true,
  depositSlipUrl: true,
  paymentMethod: true,
  referenceNo: true,
  paidAt: true,
  leaseId: true,
  periodStart: true,
  periodEnd: true,
  description: true,
  tenant: { select: { shopName: true, unitId: true, userId: true, user: { select: safeUserSelect } } },
} as const;

async function findBill(invoiceId: string) {
  const bill = await prisma.invoice.findUnique({ where: { id: String(invoiceId) }, select: BILL });
  if (!bill) throw new PaymentError("This bill no longer exists.");
  return bill;
}

type Bill = Awaited<ReturnType<typeof findBill>>;

/**
 * Change a bill and write down who did it, together or not at all. The change
 * only happens while the bill still has one of the `from` statuses, so two
 * people can't both act on it.
 */
async function changeBill(
  bill: Bill,
  from: string[],
  data: Record<string, unknown>,
  staffId: string,
  entry: { action: PaymentAction; method?: string | null; referenceNo?: string | null; paidOn?: Date | null; reason?: string | null; slipUrl?: string | null },
) {
  const by = await staffActor(staffId);
  return prisma.$transaction(async (tx) => {
    const done = await tx.invoice.updateMany({ where: { id: bill.id, status: { in: from } }, data });
    if (!done.count) throw new PaymentError("This bill changed since you opened it. Close this and check it again.");
    await logPayment(tx, {
      ...entry,
      invoiceId: bill.id,
      invoiceNumber: bill.invoiceNumber,
      tenantId: bill.tenantId,
      amount: bill.amount,
      by,
    });
    // A rent bill moves its lease: forward when paid, back when voided.
    if (entry.action === "VOIDED") await reverseRentPayment(tx, bill);
    else if (entry.action === "RECORDED" || entry.action === "SLIP_APPROVED") {
      if (!(await applyRentPayment(tx, bill))) return "The lease has already ended, so its date was not changed.";
    }
    return undefined;
  });
}

function failed(e: unknown, fallback: string): Result {
  if (e instanceof AccessDenied || e instanceof PaymentError || e instanceof RentBillError) return { success: false, error: e.message };
  console.error("[PAYMENT]", e);
  return { success: false, error: fallback };
}

/**
 * A warning when this reference is already on another paid bill: the same proof
 * may have been used twice. One transfer covering two bills is possible, so
 * staff can accept it after reading the warning.
 */
async function repeatedReference(billId: string, method: string, referenceNo: string): Promise<Result | null> {
  // Cash receipt numbers are the office's own, not proof of a transfer.
  if (method === "Cash") return null;
  const other = await prisma.invoice.findFirst({
    where: { id: { not: billId }, status: "PAID", referenceNo: { equals: referenceNo, mode: "insensitive" } },
    select: { invoiceNumber: true, tenant: { select: { shopName: true } } },
  });
  if (!other) return null;
  return {
    success: false,
    repeated: true,
    error: `Reference ${referenceNo} is already on paid bill ${other.invoiceNumber} (${other.tenant?.shopName || "a shop"}). Check that this is not the same payment.`,
  };
}

function reasonOf(value: string) {
  const reason = String(value ?? "").trim().slice(0, REASON_LIMITS.max);
  if (reason.length < REASON_LIMITS.min) throw new PaymentError("Write the reason.");
  return reason;
}

function refresh() {
  revalidatePath("/tenantdashboard/payments");
  revalidatePath("/admindashboard/tenant-monitoring");
  revalidatePath("/admindashboard/renewals");
  revalidatePath("/tenantdashboard/rent-a-space");
}

/** Bell notice to the tenant about one of their bills. */
async function tellTenant(bill: Bill, title: string, message: string) {
  if (!bill.tenant?.userId) return;
  await notify("INVOICE_STATUS_CHANGED", {
    recipients: [bill.tenant.userId],
    // Bills without a unit belong to the tenant's main unit.
    unitId: bill.unitId ?? bill.tenant.unitId,
    title,
    message,
    link: "/tenantdashboard/payments",
  });
}

/** Money received at the office for an unpaid bill. */
export async function recordPaymentAction(invoiceId: string, form: ReceiptForm): Promise<Result> {
  try {
    const staff = await requireStaffAny(...PAYMENT_STAFF, "dashboard");
    const bill = await findBill(invoiceId);
    if (bill.status === "PAID") return { success: false, error: "This bill is already paid." };
    if (bill.status === "REVIEWING") return { success: false, error: "A payment proof is waiting for this bill. Approve or reject it instead." };
    const receipt = checkReceipt(form, bill.amount);
    if (typeof receipt === "string") return { success: false, error: receipt };
    const { method, referenceNo, paidAt } = receipt;
    if (!form.allowRepeat) {
      const warning = await repeatedReference(bill.id, method, referenceNo);
      if (warning) return warning;
    }

    const note = await changeBill(bill, UNPAID, { status: "PAID", paymentMethod: method, referenceNo, paidAt }, staff.id, {
      action: "RECORDED",
      method,
      referenceNo,
      paidOn: paidAt,
    });

    // Bell notice, plus the emailed receipt (always: it's their proof of payment).
    const tenantUserId = bill.tenant?.userId;
    if (tenantUserId) {
      await notify("PAYMENT_CONFIRMED", {
        recipients: [tenantUserId],
        unitId: bill.unitId ?? bill.tenant.unitId,
        title: "Payment Confirmed",
        message: `Reference ${referenceNo} for ${bill.tenant.shopName || "your store"} (Unit ${
          bill.unitId ?? bill.tenant.unitId ?? "n/a"
        }) was recorded against invoice ${bill.invoiceNumber}. Your balance has been updated.`,
        link: "/tenantdashboard/payments",
        email: false,
      });
    }
    after(() => sendPaymentReceipt(bill, { method, referenceNo, paidAt }));

    refresh();
    return { success: true, note };
  } catch (e) {
    return failed(e, "Couldn't record the payment.");
  }
}

/** The payment proof matches the money received: the bill is paid. */
export async function approveSlipAction(invoiceId: string, form: ReceiptForm): Promise<Result> {
  try {
    const staff = await requireStaffAny(...PAYMENT_STAFF);
    const bill = await findBill(invoiceId);
    if (bill.status !== "REVIEWING") return { success: false, error: "There is no payment proof waiting for this bill." };
    const receipt = checkReceipt(form, bill.amount);
    if (typeof receipt === "string") return { success: false, error: receipt };
    const { method, referenceNo, paidAt } = receipt;
    if (!form.allowRepeat) {
      const warning = await repeatedReference(bill.id, method, referenceNo);
      if (warning) return warning;
    }

    const note = await changeBill(bill, ["REVIEWING"], { status: "PAID", paymentMethod: method, referenceNo, paidAt }, staff.id, {
      action: "SLIP_APPROVED",
      method,
      referenceNo,
      paidOn: paidAt,
      slipUrl: bill.depositSlipUrl,
    });
    await tellTenant(
      bill,
      "Invoice Approved",
      `${bill.invoiceNumber} for ${bill.month} (${peso(bill.amount)}) is approved. Your payment has been recorded.`,
    );
    after(() => sendPaymentReceipt(bill, { method, referenceNo, paidAt }));
    refresh();
    return { success: true, note };
  } catch (e) {
    return failed(e, "Couldn't approve the payment proof.");
  }
}

/** The proof is wrong or unreadable: the bill goes back to unpaid, with the reason. */
export async function rejectSlipAction(invoiceId: string, why: string): Promise<Result> {
  try {
    const staff = await requireStaffAny(...PAYMENT_STAFF);
    const reason = reasonOf(why);
    const bill = await findBill(invoiceId);
    if (bill.status !== "REVIEWING") return { success: false, error: "There is no payment proof waiting for this bill." };

    await changeBill(bill, ["REVIEWING"], { status: "PENDING", depositSlipUrl: null, storageKey: null, paymentMethod: null }, staff.id, {
      action: "SLIP_REJECTED",
      method: bill.paymentMethod,
      reason,
      // The picture stays on record here.
      slipUrl: bill.depositSlipUrl,
    });
    await tellTenant(
      bill,
      "Payment proof rejected",
      `Your proof for ${bill.invoiceNumber} (${bill.month}) was not accepted: ${reason} Please send it again or pay at the office.${
        bill.periodStart && bill.leaseId ? ` If your rent is already late, send it within ${RESEND_DAYS} days to keep your space.` : ""
      }${isAdvanceBill(bill) ? " You can also cancel this advance payment under Payments." : ""}`,
    );
    refresh();
    return { success: true };
  } catch (e) {
    return failed(e, "Couldn't reject the payment proof.");
  }
}

/**
 * Undo a payment recorded by mistake: the bill is unpaid again. The old payment
 * details stay in the payment history. For a rent bill the lease goes back to
 * the start of its period, and only the latest paid period can be voided.
 */
export async function voidPaymentAction(invoiceId: string, why: string): Promise<Result> {
  try {
    const staff = await requireStaffAny(...PAYMENT_STAFF);
    const reason = reasonOf(why);
    const bill = await findBill(invoiceId);
    if (bill.status !== "PAID") return { success: false, error: "Only a paid bill has a payment to void." };

    await changeBill(
      bill,
      ["PAID"],
      { status: "PENDING", paymentMethod: null, referenceNo: null, depositSlipUrl: null, storageKey: null },
      staff.id,
      {
        action: "VOIDED",
        method: bill.paymentMethod,
        referenceNo: bill.referenceNo,
        paidOn: bill.paidAt,
        reason,
        slipUrl: bill.depositSlipUrl,
      },
    );
    await tellTenant(
      bill,
      "Payment voided",
      `The payment on ${bill.invoiceNumber} (${bill.month}, ${peso(bill.amount)}) was voided: ${reason} The bill shows as unpaid.${
        bill.periodStart && bill.leaseId ? ` Your rent for that period, from ${formatPHDate(bill.periodStart)}, is due again.` : ""
      }`,
    );
    refresh();
    return { success: true };
  } catch (e) {
    return failed(e, "Couldn't void the payment.");
  }
}

/** Who did what to one tenant's bills, newest first. */
export async function getPaymentLogAction(tenantId: string) {
  try {
    await requireStaffAny(...PAYMENT_STAFF);
    const rows = await prisma.paymentLog.findMany({
      where: { tenantId: String(tenantId) },
      orderBy: { createdAt: "desc" },
      take: 500,
    });
    return { success: true as const, data: rows.map(toLogEntry) };
  } catch (e) {
    console.error("[PAYMENT_LOG]", e);
    return { success: false as const, error: "Couldn't load the payment history of these bills." };
  }
}

export async function generateInvoice(data: {
  tenantId: string;
  month: string;
  amount: number;
  dueDate: Date;
  description?: string;
}) {
  try {
    const staff = await requireStaffAny(...PAYMENT_STAFF);
    const invoiceNumber = `#INV-${systemTime().toString().slice(-6)}`;
    const shop = await prisma.tenant.findUnique({ where: { id: data.tenantId }, select: { shopName: true } });
    const added = (prisma as any).invoice.create({
      data: {
        invoiceNumber,
        tenantId: data.tenantId,
        month: data.month,
        amount: data.amount,
        dueDate: data.dueDate,
        description: data.description,
        status: "PENDING",
      },
      include: {
        tenant: {
          include: {
            user: { select: safeUserSelect },
          },
        },
      },
    });
    const invoice: any = await audited(
      staff.id,
      {
        area: "PAYMENTS",
        action: "SENT",
        summary: `Added bill ${invoiceNumber} of ${shop?.shopName || "New shop"} for ${data.month}, PHP ${Number(data.amount).toLocaleString("en-PH", { minimumFractionDigits: 2 })}`,
      },
      added,
    );

    // Bell notice for the tenant (the "bill posted" email is sent below).
    if (invoice?.tenant?.userId) {
      const peso = `₱${Number(data.amount).toLocaleString("en-PH", { minimumFractionDigits: 2 })}`;
      await notify("INVOICE_ISSUED", {
        recipients: [invoice.tenant.userId],
        unitId: invoice.unitId ?? invoice.tenant.unitId,
        title: `New bill · ${data.month}`,
        message: `${invoiceNumber} for ${peso} is due ${new Date(data.dueDate).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" })}.`,
        link: "/tenantdashboard/payments",
        email: false,
      });
    }

    // Notify Tenant of Bill Posted
    if (invoice?.tenant?.user?.email) {
      after(() =>
        sendNotifyEmail({
          type: "BILL_POSTED",
          email: invoice.tenant.user.email,
          data: {
            unitId: invoice.tenant.unitId,
            shopName: invoice.tenant.shopName,
            amount: data.amount,
            month: data.month,
          },
        }).catch((err: any) =>
          console.error("Failed to dispatch bill posted email:", err),
        ),
      );
    }

    revalidatePath("/tenantdashboard/payments");
    revalidatePath("/admindashboard/tenant-monitoring");
    return { success: true, invoice };
  } catch (error: any) {
    console.error("Failed to create invoice:", error);
    return { success: false, error: error.message };
  }
}

export async function getTenantPaymentScheduleAction(userId: string) {
  try {
    await requireStore(userId, { sections: ["overview", "payments"], staff: PAYMENT_STAFF });
    const tenant = await (prisma as any).tenant.findUnique({
      where: { userId },
      include: {
        invoices: {
          orderBy: { dueDate: "asc" },
        },
      },
    });

    if (!tenant) {
      return { success: false, error: "Tenant record not found" };
    }

    // Rent and bills are those of the unit being viewed.
    const { bills, lease } = await billsInWorkspace(tenant.id, tenant.invoices || []);
    const invoices: any[] = bills;
    const now = systemNow();
    // Rent is owed from the lease's paid-through date, with or without a bill.
    const rentLate = !!lease && rentLateWithoutBill(lease, invoices, now);
    const unit = lease?.unitId ?? tenant.unitId;

    const slot = unit
      ? await (prisma as any).areaSlot.findFirst({
          where: { unit_id: unit },
        })
      : null;

    const baseRent = lease?.monthlyRent || slot?.base_rent || 0;

    // Real payment dates (newer column; raw SQL until the client is regenerated).
    const paidAtRows = await prisma
      .$queryRawUnsafe<{ id: string; paidAt: Date }[]>(
        `SELECT "id", "paidAt" FROM "Invoice" WHERE "tenantId" = $1 AND "paidAt" IS NOT NULL`,
        tenant.id,
      )
      .catch(() => [] as { id: string; paidAt: Date }[]);
    const paidAtById = new Map(paidAtRows.map((r) => [r.id, r.paidAt]));
    const paidDate = (inv: any) => paidAtById.get(inv.id) || inv.updatedAt || inv.createdAt;

    // Separate paid invoices and unpaid invoices
    const paidInvoices = invoices
      .filter((inv: any) => inv.status === "PAID")
      .sort(
        (a: any, b: any) =>
          new Date(paidDate(b)).getTime() - new Date(paidDate(a)).getTime(),
      );

    const lastPaidInvoice = paidInvoices[0] || null;
    const lastPaymentDate = lastPaidInvoice
      ? paidDate(lastPaidInvoice)
      : null;

    // Unpaid invoices sorted by dueDate ascending (earliest due first)
    const unpaidInvoices = invoices
      .filter((inv: any) => inv.status !== "PAID" && inv.status !== "VOID")
      .sort(
        (a: any, b: any) =>
          new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime(),
      );

    let nextPaymentDate: Date | string;
    let paymentMonth: string;
    let paymentAmount: number;
    let paymentStatus: "Paid" | "Pending" | "Overdue" | "Reviewing";
    let invoiceNumber: string | null = null;

    const monthOf = (d: Date) => d.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "Asia/Manila" });

    if (lease && rentLate && !(unpaidInvoices[0] && new Date(unpaidInvoices[0].dueDate) < lease.endDate)) {
      nextPaymentDate = lease.endDate;
      paymentMonth = monthOf(lease.endDate);
      paymentAmount = baseRent;
      paymentStatus = "Overdue";
    } else if (unpaidInvoices.length > 0) {
      const nextInv = unpaidInvoices[0];
      nextPaymentDate = nextInv.dueDate;
      paymentMonth = nextInv.month;
      paymentAmount = nextInv.amount;
      invoiceNumber = nextInv.invoiceNumber;

      if (isOverdueBill(nextInv.status, nextInv.dueDate, now)) {
        paymentStatus = "Overdue";
      } else if (nextInv.status === "REVIEWING") {
        paymentStatus = "Reviewing";
      } else {
        paymentStatus = "Pending";
      }
    } else if (lease) {
      const dueToday = daysUntil(lease.endDate, now) === 0;
      nextPaymentDate = lease.endDate;
      paymentMonth = monthOf(lease.endDate);
      paymentStatus = dueToday ? "Pending" : "Paid";
      paymentAmount = dueToday ? baseRent : lastPaidInvoice?.amount || baseRent;
    } else if (paidInvoices.length > 0) {
      paymentStatus = "Paid";
      paymentAmount = lastPaidInvoice.amount || baseRent;

      const lastDue = new Date(lastPaidInvoice.dueDate);
      const nextDue = new Date(lastDue);
      nextDue.setMonth(nextDue.getMonth() + 1);

      if (nextDue.getTime() < now.getTime()) {
        const nextMonthDate = new Date(
          now.getFullYear(),
          now.getMonth() + 1,
          5,
        );
        nextPaymentDate = nextMonthDate;
        paymentMonth = nextMonthDate.toLocaleString("en-US", {
          month: "long",
          year: "numeric",
        });
      } else {
        nextPaymentDate = nextDue;
        paymentMonth = nextDue.toLocaleString("en-US", {
          month: "long",
          year: "numeric",
        });
      }
    } else {
      const defaultDue = new Date(now.getFullYear(), now.getMonth(), 5);
      if (defaultDue.getTime() < now.getTime()) {
        defaultDue.setMonth(defaultDue.getMonth() + 1);
      }
      nextPaymentDate = defaultDue;
      paymentMonth = defaultDue.toLocaleString("en-US", {
        month: "long",
        year: "numeric",
      });
      paymentAmount = baseRent;
      paymentStatus = "Pending";
    }

    const totalUnpaidBalance = unpaidInvoices.reduce(
      (sum: number, inv: any) => sum + inv.amount,
      rentLate ? baseRent : 0,
    );

    return {
      success: true,
      data: {
        nextPaymentDate,
        paymentMonth,
        paymentAmount,
        paymentStatus,
        lastPaymentDate,
        invoiceNumber,
        totalUnpaidBalance,
        totalInvoices: invoices.length,
        paidInvoicesCount: paidInvoices.length,
        unitId: tenant.unitId,
        baseRent,
      },
    };
  } catch (error: any) {
    console.error("Failed to fetch tenant payment schedule:", error);
    return { success: false, error: error.message };
  }
}

