import "server-only";

/**
 * The receipt emailed to a tenant when one of their bills is paid: recorded at
 * the office, or their payment proof approved. Always sent (it is a receipt,
 * not an alert), to the email on the tenant account.
 */
import { sendMallEmail } from "@/lib/mall-email";
import { addDays, peso } from "@/lib/leasing";
import { formatPHDate } from "@/lib/ph-date";
import { amountInWords } from "@/lib/amount-words";

export type PaidBill = {
  invoiceNumber: string;
  amount: number;
  month: string;
  description: string | null;
  unitId: string | null;
  periodStart: Date | null;
  periodEnd: Date | null;
  tenant: { shopName: string | null; unitId: string | null; user: { name?: string | null; email?: string | null } | null } | null;
};

export async function sendPaymentReceipt(bill: PaidBill, paid: { method: string; referenceNo: string | null; paidAt: Date }) {
  const email = bill.tenant?.user?.email;
  if (!email) return;
  const unit = bill.unitId ?? bill.tenant?.unitId ?? null;
  // periodEnd is the first day after the period.
  const period =
    bill.periodStart && bill.periodEnd
      ? `${formatPHDate(bill.periodStart)} to ${formatPHDate(addDays(bill.periodEnd, -1))}`
      : null;
  try {
    await sendMallEmail(email, `Receipt for ${bill.month}: ${peso(bill.amount)} paid`, {
      eyebrow: "Payment receipt",
      title: "Thank you, your bill is paid",
      message: `Hello ${bill.tenant?.user?.name || "there"}, the mall office received your payment for ${bill.month}. Keep this email as your receipt.`,
      cheque: {
        title: "PAYMENT RECEIPT",
        number: bill.invoiceNumber,
        date: `Paid on ${formatPHDate(paid.paidAt)}`,
        stub: [
          ["Receipt for bill", bill.invoiceNumber],
          ["Shop", bill.tenant?.shopName],
          ["Unit", unit],
          ["Amount paid", peso(bill.amount)],
        ],
        receivedFrom: [bill.tenant?.shopName, unit ? `Unit ${unit}` : null].filter(Boolean).join(", ") || bill.tenant?.user?.name || "-",
        amount: peso(bill.amount),
        words: amountInWords(bill.amount),
        forText: period ? `${bill.description || bill.month}, ${period}` : bill.description || bill.month,
        code: [bill.invoiceNumber, paid.method, paid.referenceNo ? `REF ${paid.referenceNo}` : null, "NOT NEGOTIABLE"].filter(Boolean).join("   ").toUpperCase(),
      },
      details: [
        ["Receipt for bill", bill.invoiceNumber],
        ["Shop", bill.tenant?.shopName],
        ["Unit", unit],
        ["Bill", bill.description || bill.month],
        ["Period", period],
        ["Amount paid", peso(bill.amount)],
        ["Paid on", formatPHDate(paid.paidAt)],
        ["Payment method", paid.method],
        ["Reference number", paid.referenceNo],
      ],
      link: "/tenantdashboard/payments",
      ctaLabel: "View my payments",
    });
  } catch (err) {
    console.error("[PAYMENT_RECEIPT_EMAIL]", bill.invoiceNumber, err);
  }
}
