/**
 * A shopper's receipt for an order: what the shop received, when, and what went
 * back. Worked out from the order and its history, so it can't say anything the
 * shop didn't record. Safe to import from client and server code.
 */
import type { OrderStatus, PaymentType } from "@/lib/shop-orders";

export type ReceiptPayment = { label: string; amount: number; method: string; reference: string | null; at: string };

export type OrderReceipt = {
  orderId: string;
  /** The order number, which is also the receipt number. */
  number: string;
  shopId: string;
  shopName: string;
  customerName: string | null;
  productName: string;
  quantity: number;
  unitPrice: number;
  total: number;
  status: OrderStatus;
  orderedAt: string;
  /** When the last payment was received. */
  paidAt: string;
  payments: ReceiptPayment[];
  paid: number;
  /** Still to pay at pickup. */
  balance: number;
  refund: { amount: number; sent: boolean; reference: string | null; at: string | null } | null;
  /** Kept by the shop after the order was cancelled. */
  kept: number;
  hasProof: boolean;
};

type OrderIn = {
  id: string;
  orderNumber: string;
  tenantId: string;
  shopId: string | null;
  customerName: string | null;
  productName: string;
  quantity: number;
  unitPrice: number;
  total: number;
  amountDue: number;
  paymentType: string;
  status: string;
  referenceNo: string | null;
  proofUrl: string | null;
  proofAt: Date | null;
  decidedAt: Date | null;
  createdAt: Date;
  refundStatus: string | null;
  refundAmount: number | null;
  refundRef: string | null;
  refundSentAt: Date | null;
};
type LogIn = { action: string; createdAt: Date };

const money = (n: number) => Math.round(n * 100) / 100;

/** The receipt of an order, or null while the shop has received nothing. */
export function receiptOf(o: OrderIn, history: LogIn[], shopName: string): OrderReceipt | null {
  const logs = [...history].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const down = (o.paymentType as PaymentType) === "DOWN";
  const gcash = { method: "GCash", reference: o.referenceNo };
  const payments: ReceiptPayment[] = [];
  for (const log of logs) {
    const at = log.createdAt.toISOString();
    if (log.action === "APPROVED") payments.push({ label: down ? "Down payment" : "Full payment", amount: o.amountDue, ...gcash, at });
    if (log.action === "PAID_AT_SHOP") payments.push({ label: "Full payment", amount: o.total, method: "Paid at the shop", reference: null, at });
    if (log.action === "BALANCE_RECEIVED") payments.push({ label: "Balance", amount: money(o.total - o.amountDue), method: "Paid to the shop", reference: null, at });
  }
  // Cancelled before the receipt was approved, but the shop said the money arrived.
  if (!payments.length && o.status === "CANCELLED" && logs.some((l) => l.action === "REFUND_DUE" || l.action === "DOWN_KEPT")) {
    payments.push({ label: down ? "Down payment" : "Full payment", amount: o.amountDue, ...gcash, at: (o.proofAt ?? o.decidedAt ?? o.createdAt).toISOString() });
  }
  if (!payments.length) return null;

  const paid = money(payments.reduce((sum, p) => sum + p.amount, 0));
  const refund =
    o.refundStatus && o.refundAmount
      ? { amount: o.refundAmount, sent: o.refundStatus === "SENT", reference: o.refundRef, at: o.refundSentAt?.toISOString() ?? null }
      : null;
  return {
    orderId: o.id,
    number: o.orderNumber,
    shopId: o.shopId ?? o.tenantId,
    shopName,
    customerName: o.customerName,
    productName: o.productName,
    quantity: o.quantity,
    unitPrice: o.unitPrice,
    total: o.total,
    status: o.status as OrderStatus,
    orderedAt: o.createdAt.toISOString(),
    paidAt: payments[payments.length - 1].at,
    payments,
    paid,
    balance: o.status === "RESERVED" ? money(o.total - paid) : 0,
    refund,
    kept: o.status === "CANCELLED" ? money(paid - (refund?.amount ?? 0)) : 0,
    hasProof: !!o.proofUrl,
  };
}

/** Where the money stands, in a few words. */
export function receiptStanding(r: OrderReceipt) {
  if (r.refund) return r.refund.sent ? "Refunded" : "Refund due";
  if (r.status === "CANCELLED") return "Cancelled, payment kept by the shop";
  return r.balance > 0 ? "Down payment received" : "Paid in full";
}

export const RECEIPT_NOTE = "This is a record of what the shop received through SR Mall. It is not an official BIR receipt. Ask the shop for one if you need it.";
