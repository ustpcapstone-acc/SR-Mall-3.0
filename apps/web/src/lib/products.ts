/**
 * Store products (Tenant.products), stock and catalog visibility rules.
 * Client/server safe.
 */
import type { ProductStatus } from "@/types/storefront";
import { toCsv } from "@/lib/collections";
import { realPicture } from "@/lib/media";

export interface ProductLike {
  id?: string;
  name?: string;
  stock?: number | string | null;
  status?: ProductStatus | string | null;
}

export const PRODUCT_STATUS_OPTIONS: { value: ProductStatus; label: string }[] = [
  { value: "AVAILABLE", label: "Available" },
  { value: "OUT_OF_STOCK", label: "Out of stock" },
  { value: "HIDDEN", label: "Hidden from catalog" },
];

/** Hidden products never appear on public pages. */
export const isListed = (p: ProductLike) => (p.status || "AVAILABLE") !== "HIDDEN";

/** Units on hand, or null when the shop doesn't track stock. */
export function stockCount(p: ProductLike): number | null {
  if (p.stock === null || p.stock === undefined || p.stock === "") return null;
  const n = Math.floor(Number(p.stock));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Marked out of stock, or a tracked stock of 0. */
export const isOutOfStock = (p: ProductLike) => p.status === "OUT_OF_STOCK" || stockCount(p) === 0;

/** Short availability text, e.g. "12 available", "Out of stock", "In stock". */
export function availabilityLabel(p: ProductLike): string {
  if (isOutOfStock(p)) return "Out of stock";
  const n = stockCount(p);
  return n === null ? "In stock" : `${n} available`;
}

/** A shop is told to restock when this many or fewer are left. */
export const LOW_STOCK_AT = 5;

/** The most one product can hold (the same limit the server keeps). */
export const MAX_STOCK = 1_000_000;

/** OK: plenty. LOW: few left. OUT: none. NONE: the shop doesn't count it. HIDDEN: not for sale. */
export type StockState = "OK" | "LOW" | "OUT" | "NONE" | "HIDDEN";

export function stockState(p: ProductLike): StockState {
  if (p.status === "HIDDEN") return "HIDDEN";
  if (isOutOfStock(p)) return "OUT";
  const n = stockCount(p);
  if (n === null) return "NONE";
  return n <= LOW_STOCK_AT ? "LOW" : "OK";
}

/** What the shop reads on a product: "12 left", "Low: 4 left", "Out of stock". */
export function stockText(p: ProductLike): string {
  const state = stockState(p);
  if (state === "HIDDEN") return "Hidden from shoppers";
  if (state === "OUT") return "Out of stock";
  if (state === "NONE") return "Stock not counted";
  const n = stockCount(p)!;
  return state === "LOW" ? `Low: ${n} left` : `${n} left`;
}

/** Counts for the inventory summary. Hidden products are not for sale, so they are left out of the stock figures. */
export function stockSummary(products: ProductLike[]) {
  const by: Record<StockState, number> = { OK: 0, LOW: 0, OUT: 0, NONE: 0, HIDDEN: 0 };
  let units = 0;
  for (const p of products) {
    const state = stockState(p);
    by[state]++;
    if (state === "OK" || state === "LOW") units += stockCount(p) ?? 0;
  }
  const forSale = products.length - by.HIDDEN;
  return { ...by, units, forSale, counted: by.OK + by.LOW + by.OUT, total: products.length };
}

/** The change for a new count. Counting some in again brings back a product marked "Out of stock". */
export function stockChange(p: ProductLike, count: number): { stock: number; status?: ProductStatus } {
  const stock = Math.max(0, Math.min(MAX_STOCK, Math.floor(Number(count) || 0)));
  return { stock, ...(stock > 0 && p.status === "OUT_OF_STOCK" && { status: "AVAILABLE" as ProductStatus }) };
}

/** Counted products for sale, the emptiest first: out of stock, then the fewest left. */
export function lowestStock<P extends ProductLike>(products: P[], limit = 6): P[] {
  return products
    .filter((p) => ["OK", "LOW", "OUT"].includes(stockState(p)))
    .sort((a, b) => (stockState(a) === "OUT" ? 0 : stockCount(a)! + 1) - (stockState(b) === "OUT" ? 0 : stockCount(b)! + 1))
    .slice(0, limit);
}

const STATE_WORDS: Record<StockState, string> = {
  OK: "In stock",
  LOW: "Low stock",
  OUT: "Out of stock",
  NONE: "Not counted",
  HIDDEN: "Hidden",
};

/** The inventory as a CSV file that Excel and Google Sheets open directly. */
export function inventoryCsv(products: (ProductLike & { category?: string; price?: string })[]) {
  return toCsv([
    ["Product", "Category", "Price (PHP)", "Stock", "Status"],
    ...products.map((p) => [p.name?.trim() || "Unnamed product", p.category ?? "", p.price ?? "", String(stockCount(p) ?? ""), STATE_WORDS[stockState(p)]]),
  ]);
}

/** What a shop should still fix on a product, in plain words. */
export function productWarnings(p: ProductLike & { image_url?: string | null }): string[] {
  const out: string[] = [];
  if (!p.name?.trim()) out.push("Add a name.");
  if (!realPicture(p.image_url)) out.push("Add a photo.");
  return out;
}

/** The change behind "Out of stock" and "Back in stock". */
export function toggleStock(p: ProductLike): { status: ProductStatus; stock?: null } {
  if (!isOutOfStock(p)) return { status: "OUT_OF_STOCK" };
  // A counted stock of 0 would keep it sold out: stop counting until a new number is typed.
  return { status: "AVAILABLE", ...(stockCount(p) === 0 && { stock: null }) };
}

/** A second product like this one, ready to be changed. */
export const copyProduct = <P extends ProductLike>(p: P, id: string): P => ({
  ...p,
  id,
  name: p.name?.trim() ? `${p.name.trim()} (copy)` : "",
});

/** The list with one item moved a step up (-1) or down (1). */
export function moveItem<T extends { id: string }>(list: T[], id: string, step: -1 | 1): T[] {
  const from = list.findIndex((item) => item.id === id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** Link to a product's page. */
export const productHref = (shopId: string, productId: string) =>
  `/products/${encodeURIComponent(shopId)}/${encodeURIComponent(productId)}`;

/**
 * Has the shop been given a real unit yet? New shops carry a placeholder
 * ("PENDING", "PENDING_ASSIGNMENT") until the admin assigns one, and that
 * placeholder was showing on public cards as "Unit PENDING".
 */
export function hasAssignedUnit(unitId?: string | null): unitId is string {
  return !!unitId && !/^pending/i.test(unitId.trim());
}
