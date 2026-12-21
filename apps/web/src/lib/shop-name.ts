/** What staff type to delete a shop: its name, or this when it has none yet. */
export const nameToType = (shopName: string | null | undefined) => shopName?.trim() || "New shop";

const plain = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

export const sameShopName = (typed: string | null | undefined, shopName: string | null | undefined) =>
  plain(String(typed ?? "")) === plain(nameToType(shopName));
