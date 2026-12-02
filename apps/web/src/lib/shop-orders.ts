/**
 * Shop reservations and payments: a shopper reserves or buys a product in the
 * chat, pays the shop by GCash and sends the receipt; the shop checks it. The
 * flow copies the rent advance payment: pick what to pay, pay, send proof, the
 * other side approves or rejects. Safe to import from client and server code.
 */
import { stockCount } from "@/lib/products";
import { isOwnUpload } from "@/lib/payment-proof";

export const ORDER_STATUSES = ["AWAITING_PAYMENT", "CHECKING", "RESERVED", "PAID", "COMPLETED", "REJECTED", "CANCELLED", "EXPIRED"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export type PaymentType = "DOWN" | "FULL";

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  AWAITING_PAYMENT: "Waiting for payment",
  CHECKING: "Receipt to check",
  RESERVED: "Reserved",
  PAID: "Paid in full",
  COMPLETED: "Done",
  REJECTED: "Receipt rejected",
  CANCELLED: "Cancelled",
  EXPIRED: "Expired",
};

/** The same steps in the shopper's words. */
export const SHOPPER_STATUS_LABEL: Record<OrderStatus, string> = {
  AWAITING_PAYMENT: "Waiting for your payment",
  CHECKING: "The shop is checking your receipt",
  RESERVED: "Reserved. Pick it up and pay the balance",
  PAID: "Paid. Ready for pickup",
  COMPLETED: "Done",
  REJECTED: "Receipt not accepted. Send a new one",
  CANCELLED: "Cancelled",
  EXPIRED: "Expired. No receipt was sent in time",
};

/** Orders still waiting on the shopper or the shop. */
export const OPEN_ORDER: OrderStatus[] = ["AWAITING_PAYMENT", "CHECKING", "REJECTED"];

/** Hours an unpaid order is kept. */
export const ORDER_HOURS = 24;
/** Days a shopper may send a new receipt after one was rejected. */
export const RESEND_ORDER_DAYS = 3;
export const MAX_OPEN_ORDERS = 5;
export const MAX_QUANTITY = 99;
export const DOWN_PERCENT = { min: 10, max: 90, standard: 30 };
export const GCASH_LIMITS = { name: 80 };

/** Where a shop's GCash QR picture is kept (its own folder: the mall's QR codes are for payments staff only). */
export const SHOP_QR_FOLDER = "shop-qr";
/** Where a shopper's GCash receipt is kept (not the tenant bill receipts folder). */
export const ORDER_PROOF_FOLDER = "order-receipts";

/** What a shopper agrees to before sending a receipt. */
export const ORDER_TERMS = [
  "Your receipt must be clear and show the amount, date and reference number.",
  "The amount must match what you were asked to pay.",
  "The money goes straight to the shop's GCash. SR Mall does not hold your money.",
  "Your order is confirmed only after the shop approves your receipt.",
  "If your receipt is rejected you will see the reason, and you can send a new one. If your money already arrived, do not send it twice.",
  "Refunds and pickup are agreed with the shop.",
];

export const ORDER_REJECT_REASONS = [
  "Wrong picture.",
  "The picture is not clear.",
  "The amount does not match.",
  "The money has not been received.",
];

/** Buttons under a chat message. */
export type OrderOffer = { type: "ORDER"; shopId: string; productId: string; name: string };

export const isOrderOffer = (value: unknown): value is OrderOffer => {
  const o = value as Partial<OrderOffer> | null;
  return !!o && o.type === "ORDER" && typeof o.shopId === "string" && typeof o.productId === "string" && typeof o.name === "string";
};

export type ShopPaymentSettingsData = {
  gcashName: string;
  gcashNumber: string;
  qrUrl: string | null;
  qrKey: string | null;
  downPaymentPercent: number;
  autoReply: boolean;
  acceptReservations: boolean;
};

export const DEFAULT_PAYMENT_SETTINGS: ShopPaymentSettingsData = {
  gcashName: "",
  gcashNumber: "",
  qrUrl: null,
  qrKey: null,
  downPaymentPercent: DOWN_PERCENT.standard,
  autoReply: true,
  acceptReservations: false,
};

/** The shop can take reservations: switched on, with a name and number to pay. */
export const canTakeOrders = (s: Pick<ShopPaymentSettingsData, "acceptReservations" | "gcashName" | "gcashNumber">) =>
  s.acceptReservations && s.gcashName.trim() !== "" && s.gcashNumber.trim() !== "";

/** A Philippine mobile number as 09XXXXXXXXX, or null when it isn't one. */
export function normalizeGcashNumber(raw: unknown): string | null {
  const digits = String(raw ?? "").replace(/[\s\-().]/g, "");
  const local = /^\+?63(9\d{9})$/.exec(digits)?.[1] ?? /^0(9\d{9})$/.exec(digits)?.[1];
  return local ? `0${local}` : null;
}

/** "0917 123 4567" */
export const showGcashNumber = (n: string) => (/^09\d{9}$/.test(n) ? `${n.slice(0, 4)} ${n.slice(4, 7)} ${n.slice(7)}` : n);

const cents = (value: number) => Math.round(value * 100);

/** The checked settings a shop typed, or what is wrong. */
export function checkPaymentSettings(form: Partial<ShopPaymentSettingsData>, cloudName?: string): ShopPaymentSettingsData | string {
  const gcashName = String(form?.gcashName ?? "").replace(/\s+/g, " ").trim().slice(0, GCASH_LIMITS.name);
  const typed = String(form?.gcashNumber ?? "").trim();
  const gcashNumber = typed ? normalizeGcashNumber(typed) : "";
  if (typed && !gcashNumber) return "Enter a Philippine mobile number, like 0917 123 4567.";
  const downPaymentPercent = Number(form?.downPaymentPercent);
  if (!Number.isInteger(downPaymentPercent) || downPaymentPercent < DOWN_PERCENT.min || downPaymentPercent > DOWN_PERCENT.max) {
    return `The down payment must be ${DOWN_PERCENT.min}% to ${DOWN_PERCENT.max}% of the price.`;
  }
  let qrUrl: string | null = null;
  let qrKey: string | null = null;
  if (form?.qrUrl) {
    if (!isOwnUpload(form.qrUrl, form.qrKey, SHOP_QR_FOLDER, cloudName)) return "Upload the GCash QR picture again.";
    qrUrl = form.qrUrl;
    qrKey = form.qrKey ?? null;
  }
  const acceptReservations = form?.acceptReservations === true;
  if (acceptReservations && (!gcashName || !gcashNumber)) return "Add your GCash name and number before you accept reservations.";
  return { gcashName, gcashNumber: gcashNumber || "", qrUrl, qrKey, downPaymentPercent, autoReply: form?.autoReply !== false, acceptReservations };
}

/** A product's price typed as text ("49", "1,200.50") as a number; null for "Ask for price" and the like. */
export function parsePrice(raw: unknown): number | null {
  const n = Number(String(raw ?? "").replace(/[₱,\s]/g, ""));
  return Number.isFinite(n) && n > 0 && n <= 10_000_000 ? Math.round(n * 100) / 100 : null;
}

/** The most one order can ask for: the stock, when the shop counts it. */
export function maxQuantity(product: { stock?: number | string | null; status?: string | null }): number {
  const n = stockCount(product);
  return Math.max(0, Math.min(MAX_QUANTITY, n === null ? MAX_QUANTITY : n));
}

/** What the shopper pays now, and what is left for pickup. */
export function orderAmounts(unitPrice: number, quantity: number, type: PaymentType, percent: number) {
  const total = cents(unitPrice) * quantity;
  const due = type === "FULL" ? total : Math.min(total, Math.max(100, Math.round((total * percent) / 100)));
  return { total: total / 100, amountDue: due / 100, balance: (total - due) / 100 };
}

export const peso = (n: number) => `₱${Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The words posted in the chat for each step. */
type OrderWords = { orderNumber: string; quantity: number; productName: string; paymentType: string; amountDue: number; total: number };

export const orderMessages = {
  created: (o: OrderWords) =>
    `Order ${o.orderNumber}: ${o.quantity} x ${o.productName}. ${
      o.paymentType === "DOWN" ? `Down payment ${peso(o.amountDue)} of ${peso(o.total)}.` : `Full payment ${peso(o.total)}.`
    } Pay with GCash, then send your receipt.`,
  proof: (o: { orderNumber: string }) => `Receipt received for order ${o.orderNumber}. The shop will check it.`,
  approved: (o: OrderWords) =>
    o.paymentType === "DOWN"
      ? `Reserved. The shop accepted your down payment of ${peso(o.amountDue)} for ${o.quantity} x ${o.productName} (order ${o.orderNumber}). Pick it up and pay the remaining ${peso(o.total - o.amountDue)}.`
      : `Paid. The shop accepted your payment of ${peso(o.amountDue)} for ${o.quantity} x ${o.productName} (order ${o.orderNumber}). You can pick it up.`,
  rejected: (o: { orderNumber: string }, reason: string) =>
    `The shop could not accept your receipt for order ${o.orderNumber}: ${reason} You can send a new receipt.`,
  balance: (o: { orderNumber: string }) => `Balance received. Order ${o.orderNumber} is paid in full.`,
  completed: (o: { orderNumber: string }) => `Order ${o.orderNumber} is complete. Thank you!`,
  cancelled: (o: { orderNumber: string }, reason: string) => `Order ${o.orderNumber} was cancelled: ${reason}`,
};

/**
 * A saved product list carried an older stock number than the shop now has: an
 * order took pieces off while the Storefront page was open. The newer number
 * wins, so saving the page can't give the pieces back.
 */
export function keepNewerStock<P extends { id?: string; name?: string; stock?: unknown; stock_rev?: unknown }>(
  incoming: P[],
  saved: P[],
): { products: P[]; names: string[] } {
  const rev = (p: { stock_rev?: unknown }) => Math.max(0, Math.floor(Number(p.stock_rev) || 0));
  const names: string[] = [];
  const before = new Map(saved.filter((p) => p?.id).map((p) => [p.id as string, p]));
  const products = incoming.map((p) => {
    const now = p?.id ? before.get(p.id) : undefined;
    if (!now || rev(now) <= rev(p)) return p;
    if (now.stock !== p.stock) names.push(String(p.name || "A product"));
    return { ...p, stock: now.stock, stock_rev: now.stock_rev };
  });
  return { products, names };
}
