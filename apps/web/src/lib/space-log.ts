/**
 * The activity log of one rented space: who in the store (the owner or which
 * staff account) did what, and when. Kept in the AuditLog table under its own
 * areas, with the lease as the target, so each space has its own list and the
 * mall office's audit log stays separate. lib/space-log-server writes it.
 * Safe to import from client and server code.
 */
import type { AuditAction, AuditChange } from "@/lib/audit";

/** Every area of this log starts with this; the mall's audit log leaves them out. */
export const SPACE_AREA = "STORE_";

export const SPACE_LOG_SECTIONS = {
  STORE_SIGN_IN: "Sign-ins",
  STORE_STOREFRONT: "Storefront and products",
  STORE_ORDERS: "Orders",
  STORE_PAYMENTS: "Rent payments",
  STORE_ADS: "Ads and promos",
  STORE_MESSAGES: "Messages",
  STORE_REVIEWS: "Reviews",
  STORE_COMPLAINTS: "Complaints",
  STORE_STAFF: "Staff and roles",
} as const;
export type SpaceLogSection = keyof typeof SPACE_LOG_SECTIONS;

export type SpaceLogFilter = { search?: string; section?: string; actorId?: string; from?: string; to?: string; page?: number };
export type SpaceLogRow = {
  id: string;
  createdAt: string;
  actorName: string;
  actorEmail: string | null;
  actorRole: string;
  section: SpaceLogSection;
  action: AuditAction;
  summary: string;
  changes: AuditChange[];
  reason: string | null;
};

type Item = Record<string, unknown>;
const text = (v: unknown) => (v === null || v === undefined || v === "" ? "-" : String(v).slice(0, 200));
const list = (v: unknown): Item[] => (Array.isArray(v) ? (v as Item[]) : []);
/** Compared without minding key order: the database sorts the keys of saved JSON. */
const stable = (v: unknown): string =>
  JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
/** The most product lines in one entry. */
const MOST = 30;

export type StorefrontBefore = {
  shopName?: string | null;
  description?: string | null;
  category?: string | null;
  isOpen?: boolean;
  logoUrl?: string | null;
  galleryUrls?: unknown;
  products?: unknown;
  postSales?: unknown;
};
export type StorefrontAfter = {
  shop_name?: string;
  description?: string | null;
  category?: string | null;
  is_open?: boolean;
  logo_url?: string | null;
  gallery_urls?: unknown;
  products?: unknown;
  post_sales?: unknown;
};

/** What a storefront save really changed, in words. Only fields the form sent are compared. */
export function storefrontChanges(before: StorefrontBefore, after: StorefrontAfter): AuditChange[] {
  const out: AuditChange[] = [];
  const add = (field: string, a: unknown, b: unknown) => {
    if (b !== undefined && text(a) !== text(b)) out.push({ field, before: text(a), after: text(b) });
  };
  add("Shop name", before.shopName, after.shop_name?.trim());
  add("Description", before.description, after.description);
  add("Category", before.category, after.category);
  if (after.is_open !== undefined) add("Shop is", before.isOpen ? "Open" : "Closed", after.is_open ? "Open" : "Closed");
  if (after.logo_url !== undefined && (before.logoUrl || "") !== (after.logo_url || "")) {
    out.push({ field: "Logo", before: before.logoUrl ? "Set" : "-", after: after.logo_url ? "Changed" : "Removed" });
  }
  if (after.gallery_urls !== undefined && stable(before.galleryUrls ?? []) !== stable(after.gallery_urls ?? [])) {
    out.push({ field: "Photos", before: String(list(before.galleryUrls).length), after: `${list(after.gallery_urls).length}, changed` });
  }

  if (after.products !== undefined) {
    const keyOf = (p: Item) => String(p.id ?? p.name);
    const old = new Map(list(before.products).map((p) => [keyOf(p), p]));
    const rows: AuditChange[] = [];
    for (const p of list(after.products)) {
      const was = old.get(keyOf(p));
      old.delete(keyOf(p));
      const name = text(p.name);
      if (!was) {
        rows.push({ field: `Product added: ${name}`, before: "-", after: `Price ${text(p.price)}, stock ${text(p.stock)}` });
        continue;
      }
      const named = rows.length;
      for (const key of ["name", "price", "stock", "status", "category"] as const) {
        // A status that was never saved counts as available.
        const read = (x: Item) => (key === "status" ? (x.status ?? "AVAILABLE") : x[key]);
        const [a, b] = [read(was), read(p)];
        if (text(a) !== text(b)) rows.push({ field: `${name}, ${key}`, before: text(a), after: text(b) });
      }
      const rest = (x: Item) => stable({ ...x, name: 0, price: 0, stock: 0, status: 0, category: 0 });
      if (rows.length === named && rest(was) !== rest(p)) rows.push({ field: `${name}, details or picture`, before: "-", after: "Changed" });
    }
    for (const p of old.values()) rows.push({ field: `Product removed: ${text(p.name)}`, before: `Price ${text(p.price)}, stock ${text(p.stock)}`, after: "-" });
    out.push(...rows.slice(0, MOST));
    if (rows.length > MOST) out.push({ field: "More product changes", before: "-", after: String(rows.length - MOST) });
  }

  if (after.post_sales !== undefined && stable(before.postSales ?? []) !== stable(after.post_sales ?? [])) {
    out.push({ field: "Sales posts", before: String(list(before.postSales).length), after: `${list(after.post_sales).length}, changed` });
  }
  return out;
}
