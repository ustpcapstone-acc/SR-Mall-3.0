/**
 * Store products (Tenant.products), stock and catalog visibility rules.
 * Client/server safe.
 */
import type { ProductStatus } from "@/types/storefront";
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
