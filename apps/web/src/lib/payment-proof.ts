/**
 * Paying a bill with a proof picture: the mall's payment QR codes, which
 * uploads count as a proof, and the quick reasons for rejecting one.
 * Safe to import from client and server code.
 */

export const PROOF_FOLDER = "receipts";
export const QR_FOLDER = "payment-qr";

/** The online ways to pay that can have a QR code. */
export const QR_METHODS = ["GCash", "Maya", "Bank transfer"] as const;

export const QR_LIMITS = { rows: 6, name: 80, number: 40 };

/** One way to pay, as saved in LeaseSettings.qrPayments. */
export type QrPayment = {
  id: string;
  method: (typeof QR_METHODS)[number];
  accountName: string;
  accountNumber: string;
  imageUrl: string;
  imageKey: string;
};

export type QrPaymentList = {
  items: QrPayment[];
  updatedAt: string | null;
  updatedBy: string | null;
};

/** After a proof is rejected, how long a late lease is kept so it can be sent again. */
export const RESEND_DAYS = 3;

/** What a tenant agrees to before sending a proof of payment. */
export const PROOF_TERMS = [
  "Your receipt must be clear and show the amount, date and reference number.",
  "The amount must match your bill.",
  "If your receipt is not accurate, your payment will be rejected. You will see the reason on your bill.",
  "You can pay again: send a new receipt for the same bill. If your money already arrived, do not send money twice.",
  `If your rent is already late, send the new receipt within ${RESEND_DAYS} days to keep your space.`,
  "Your bill is paid only after the mall office approves your receipt.",
];

export const REJECT_REASONS = [
  "Wrong picture.",
  "The picture is not clear.",
  "The amount does not match the bill.",
  "The money has not been received.",
];

/**
 * Whether a link and key sent by the browser are one of our own picture uploads
 * in `folder`. Anything else (another site, another folder) is refused.
 */
export function isOwnUpload(url: unknown, key: unknown, folder: string, cloudName?: string) {
  if (typeof url !== "string" || typeof key !== "string") return false;
  const local = new RegExp(`^local:(${folder}/[A-Za-z0-9_-]+\\.(?:jpg|jpeg|png|webp))$`).exec(key);
  if (local) return url === `/uploads/${local[1]}`;
  const cloud = new RegExp(`^cloudinary:image:(${folder}/[A-Za-z0-9_-]+)$`).exec(key);
  if (!cloud || !cloudName) return false;
  const base = `https://res.cloudinary.com/${cloudName}/image/upload/`;
  if (!url.startsWith(base)) return false;
  return new RegExp(`^(?:v\\d+/)?${cloud[1]}\\.(?:jpg|jpeg|png|webp)$`).test(url.slice(base.length));
}

const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

/** The saved list, ignoring anything that isn't shaped like one. */
export function parseQrPayments(value: unknown): QrPaymentList {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const items = (Array.isArray(v.items) ? v.items : []).filter(
    (i): i is QrPayment =>
      !!i && typeof i === "object" && QR_METHODS.includes(i.method) && typeof i.imageUrl === "string" && !!i.imageUrl,
  );
  return {
    items: items.slice(0, QR_LIMITS.rows),
    updatedAt: typeof v.updatedAt === "string" ? v.updatedAt : null,
    updatedBy: typeof v.updatedBy === "string" ? v.updatedBy : null,
  };
}

/** The checked list staff want to save, or what is wrong with it. */
export function checkQrPayments(input: unknown, cloudName?: string): QrPayment[] | string {
  if (!Array.isArray(input)) return "Nothing to save.";
  if (input.length > QR_LIMITS.rows) return `Add at most ${QR_LIMITS.rows} ways to pay.`;
  const out: QrPayment[] = [];
  for (const [index, row] of input.entries()) {
    const label = `Way to pay ${index + 1}`;
    const method = QR_METHODS.find((m) => m === row?.method);
    if (!method) return `${label}: choose GCash, Maya or Bank transfer.`;
    const accountName = text(row.accountName, QR_LIMITS.name);
    if (!accountName) return `${label}: enter the account name.`;
    const accountNumber = text(row.accountNumber, QR_LIMITS.number);
    if (!accountNumber) return `${label}: enter the account number.`;
    if (!isOwnUpload(row.imageUrl, row.imageKey, QR_FOLDER, cloudName)) return `${label}: upload the QR picture.`;
    out.push({
      id: text(row.id, 40) || `qr-${index + 1}`,
      method,
      accountName,
      accountNumber,
      imageUrl: row.imageUrl,
      imageKey: row.imageKey,
    });
  }
  if (new Set(out.map((q) => q.id)).size !== out.length) return "Two ways to pay have the same id. Reopen this window and try again.";
  return out;
}

type Reviewable = {
  status: string;
  dueDate: string | Date;
  paidAt?: string | Date | null;
  createdAt?: string | Date;
  updatedAt?: string | Date;
};

export type BillFilter = "check" | "unpaid" | "paid" | "all";

const UNPAID_STATUSES = ["PENDING", "OVERDUE", "REJECTED"];

/** Latest first: the day it was paid, the day its proof was sent, or the due date while unpaid. */
export function sortBills<B extends Reviewable>(bills: B[]) {
  const time = (d?: string | Date | null) => (d ? new Date(d).getTime() : 0);
  const day = (b: B) => time((b.status === "PAID" && (b.paidAt || b.updatedAt)) || (b.status === "REVIEWING" && b.updatedAt) || b.dueDate);
  return [...bills].sort((a, b) => day(b) - day(a) || time(b.createdAt) - time(a.createdAt));
}

export function filterBills<B extends Reviewable>(bills: B[], filter: BillFilter) {
  if (filter === "check") return bills.filter((b) => b.status === "REVIEWING");
  if (filter === "unpaid") return bills.filter((b) => UNPAID_STATUSES.includes(b.status));
  if (filter === "paid") return bills.filter((b) => b.status === "PAID");
  return bills;
}
