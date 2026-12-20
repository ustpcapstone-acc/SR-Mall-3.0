/**
 * Shop reservations and payments: a shopper reserves or buys a product in the
 * chat, pays the shop by GCash and sends the receipt; the shop checks it. The
 * flow copies the rent advance payment: pick what to pay, pay, send proof, the
 * other side approves or rejects. Safe to import from client and server code.
 */
import { systemTime } from "@/lib/clock";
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
/** How many days ahead a shopper may pick up, set by the shop. */
export const PICKUP_DAYS = { min: 1, max: 7, standard: 3 };
/** Days the shop waits after the pickup date. */
export const GRACE_DAYS = [1, 2] as const;
export const STANDARD_GRACE = 2;

// Pickup dates are Philippine calendar days, written YYYY-MM-DD.
export const todayPH = (now = systemTime()) => new Date(now + 8 * 3600_000).toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
export const showDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-PH", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
/** The last day the shop holds the item. */
export const lastPickupDay = (pickupDate: string, graceDays: number | null) => addDays(pickupDate, graceDays ?? STANDARD_GRACE);

/** The grace period is over and the item is still at the shop. */
export function isNotPickedUp(o: { status: string; pickupDate: string | null; graceDays: number | null }, today = todayPH()) {
  return (o.status === "RESERVED" || o.status === "PAID") && !!o.pickupDate && today > lastPickupDay(o.pickupDate, o.graceDays);
}

/** Why a chosen pickup date can't be used, or null when it can. */
export function checkPickupDate(day: unknown, pickupDays: number, today = todayPH()): string | null {
  const text = String(day ?? "");
  const last = addDays(today, pickupDays);
  const real = /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) && addDays(text, 0) === text;
  if (!real) return "Choose when you will pick it up.";
  if (text < today || text > last) return `Choose a pickup date from ${showDay(today)} to ${showDay(last)}.`;
  return null;
}

/** The money the shop holds for an order. A receipt not yet approved counts only if the shop says it arrived. */
export function moneyReceived(o: { status: string; amountDue: number; total: number }, receiptArrived = false) {
  if (o.status === "RESERVED") return o.amountDue;
  if (o.status === "PAID") return o.total;
  return o.status === "CHECKING" && receiptArrived ? o.amountDue : 0;
}

/**
 * What goes back when the shop cancels: everything, except a down payment on an
 * item that wasn't picked up, when the shopper was told it is kept.
 */
export function refundFor(
  o: { status: string; amountDue: number; total: number; refundDown: boolean | null },
  opts: { notPickedUp?: boolean; receiptArrived?: boolean } = {},
) {
  if (opts.notPickedUp && o.status === "RESERVED" && o.refundDown === false) return 0;
  return moneyReceived(o, opts.receiptArrived);
}

/** The pickup and refund rule, as the shopper agrees to it. */
export function pickupRule(graceDays: number, refundDown: boolean) {
  const days = `${graceDays} more ${graceDays === 1 ? "day" : "days"}`;
  return (
    `Pick up your item on your chosen date. You have ${days} after it. If you don't pick it up by then, the shop may cancel your order. ` +
    (refundDown
      ? "The shop will then return your payment to your GCash."
      : "A down payment is then kept by the shop and not returned. A full payment is returned to your GCash.") +
    " The shop sends any refund, not SR Mall."
  );
}

/** Where a shop's GCash QR picture is kept (its own folder: the mall's QR codes are for payments staff only). */
export const SHOP_QR_FOLDER = "shop-qr";
/** Where a shopper's GCash receipt is kept (not the tenant bill receipts folder). */
export const ORDER_PROOF_FOLDER = "order-receipts";

/** What a shopper agrees to before sending a receipt. */
export const orderTerms = (graceDays: number, refundDown: boolean) => [
  pickupRule(graceDays, refundDown),
  "If the shop cancels or has no stock, your payment is returned in full.",
  "Your receipt must be clear and show the amount, date and reference number.",
  "The amount must match what you were asked to pay.",
  "The money goes straight to the shop's GCash. SR Mall does not hold your money.",
  "Your order is confirmed only after the shop approves your receipt.",
  "If your receipt is rejected you will see the reason, and you can send a new one. If your money already arrived, do not send it twice.",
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
  pickupDays: number;
  graceDays: number;
  refundDown: boolean;
};

export const DEFAULT_PAYMENT_SETTINGS: ShopPaymentSettingsData = {
  gcashName: "",
  gcashNumber: "",
  qrUrl: null,
  qrKey: null,
  downPaymentPercent: DOWN_PERCENT.standard,
  autoReply: true,
  acceptReservations: false,
  pickupDays: PICKUP_DAYS.standard,
  graceDays: STANDARD_GRACE,
  refundDown: true,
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
  const pickupDays = Number(form?.pickupDays ?? PICKUP_DAYS.standard);
  if (!Number.isInteger(pickupDays) || pickupDays < PICKUP_DAYS.min || pickupDays > PICKUP_DAYS.max) {
    return `Pickup can be set from ${PICKUP_DAYS.min} to ${PICKUP_DAYS.max} days ahead.`;
  }
  const graceDays = Number(form?.graceDays ?? STANDARD_GRACE);
  if (!(GRACE_DAYS as readonly number[]).includes(graceDays)) return "Choose 1 or 2 days of waiting after the pickup date.";
  const refundDown = form?.refundDown !== false;
  const acceptReservations = form?.acceptReservations === true;
  if (acceptReservations && (!gcashName || !gcashNumber)) return "Add your GCash name and number before you accept reservations.";
  return { gcashName, gcashNumber: gcashNumber || "", qrUrl, qrKey, downPaymentPercent, autoReply: form?.autoReply !== false, acceptReservations, pickupDays, graceDays, refundDown };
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

// ── Finding orders and pickups ───────────────────────────────────────────────

type Searchable = {
  customerName: string | null;
  orderNumber: string;
  productName: string;
  referenceNo: string | null;
  refund?: { reference: string | null } | null;
};

/** Orders matching every word typed: name, order number, product or GCash reference. Spaces in numbers don't matter. */
export function searchOrders<T extends Searchable>(orders: T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const joined = words.join("");
  return orders.filter((o) => {
    const fields = [o.customerName, o.orderNumber, o.productName, o.referenceNo, o.refund?.reference].map((f) => (f ?? "").toLowerCase());
    const text = fields.join(" ");
    return words.every((w) => text.includes(w)) || fields.some((f) => f.replace(/\s+/g, "").includes(joined));
  });
}

/** Orders still waiting for pickup, by the day chosen. */
export function pickupsByDay<T extends { status: string; pickupDate: string | null }>(orders: T[]): Map<string, T[]> {
  const days = new Map<string, T[]>();
  for (const o of orders) {
    if (!o.pickupDate || !["CHECKING", "RESERVED", "PAID"].includes(o.status)) continue;
    days.set(o.pickupDate, [...(days.get(o.pickupDate) ?? []), o]);
  }
  return days;
}

/** The days of a month ("YYYY-MM") in weeks starting Sunday; null fills the gaps. */
export function monthWeeks(month: string): (string | null)[][] {
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: (string | null)[] = [...Array<null>(first).fill(null), ...Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`)];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

export const shiftMonth = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};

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
  paidAtShop: (o: { orderNumber: string }) => `Payment received at the shop for order ${o.orderNumber}. It is paid in full.`,
  pickupToday: (o: { orderNumber: string }) => `Order ${o.orderNumber} is set for pickup today.`,
  refundDue: (o: { orderNumber: string }, amount: number) => `A refund of ${peso(amount)} is due for order ${o.orderNumber}. Open My account and give your GCash number so the shop can send it.`,
  downKept: (o: { orderNumber: string }) => `The down payment for order ${o.orderNumber} is kept by the shop because the item was not picked up, as in the terms you agreed to.`,
  refundSent: (o: { orderNumber: string }, amount: number, reference: string) => `The shop sent your refund of ${peso(amount)} for order ${o.orderNumber}. Reference ${reference}.`,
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
