/** Shop categories offered in Register Tenant and Profile Settings → Shop. */
export const SHOP_CATEGORIES = [
  "Food & Beverage",
  "Fashion & Apparel",
  "Electronics & Tech",
  "Health & Wellness",
  "Beauty & Cosmetics",
  "Services",
  "Sports Equipment",
  "Books & Hobbies",
  "Other",
] as const;

/** The longest category someone can type under "Other". */
export const CATEGORY_MAX = 40;

/** A chosen or typed category, tidied; `fallback` when there is nothing in it. */
export function cleanCategory(value: unknown, fallback = "Other") {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, CATEGORY_MAX) || fallback;
}
