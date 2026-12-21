/**
 * Which shops the home page calls "top rated". Client/server safe, and worked
 * out from the same rating and review count the shop cards show.
 */
import type { DigitalStorefront } from "@/types/storefront";

/** Fewer reviews than this say too little: one 5-star review is not a top shop. */
export const TOP_RATED_MIN_REVIEWS = 5;
/** A shop below this is not "top rated", even when few others have reviews. */
export const TOP_RATED_MIN_RATING = 4;
/** How many are shown. With fewer than this the section stays hidden. */
export const TOP_RATED_SHOWN = 3;

/** One decimal, as shown on the page. */
const shownRating = (shop: DigitalStorefront) => Math.round((shop.avgRating || 0) * 10) / 10;

/** The best rated shops, first to last; empty until enough shops qualify. */
export function topRatedShops(shops: DigitalStorefront[]): DigitalStorefront[] {
  const top = shops
    .filter((s) => (s.reviewCount || 0) >= TOP_RATED_MIN_REVIEWS && shownRating(s) >= TOP_RATED_MIN_RATING)
    // The same rating on the page: the shop with more reviews goes first.
    .sort(
      (a, b) =>
        shownRating(b) - shownRating(a) ||
        (b.reviewCount || 0) - (a.reviewCount || 0) ||
        a.shop_name.localeCompare(b.shop_name),
    )
    .slice(0, TOP_RATED_SHOWN);
  return top.length === TOP_RATED_SHOWN ? top : [];
}
