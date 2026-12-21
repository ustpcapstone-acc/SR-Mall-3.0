"use server";

import { getPublicViewConfigAction, getPublicViewCarouselAction } from "./cms";
import { getActiveMallAds, getApprovedTenantPromos } from "./ads";
import { getPublicAreaSlots } from "./space-slot";
import { getAllStorefrontsAction } from "./tenant";
import { prisma } from "@srmall/database";
import { topRatedShops } from "@/lib/top-rated";
import type { DigitalStorefront } from "@/types/storefront";

/** A quote shorter than this says little; a longer one doesn't fit the card. */
const QUOTE_LENGTH = { min: 10, max: 140 };

/**
 * One recent good comment for each top rated shop, by shop id. Only published
 * reviews, which visitors can already read on the shop's page.
 */
async function topShopQuotes(shops: DigitalStorefront[]): Promise<Record<string, string>> {
  try {
    const found = await Promise.all(
      topRatedShops(shops).map(async (shop) => {
        const tenantId = shop.tenant_id ?? shop.id;
        const recent = await prisma.review.findMany({
          where: {
            tenantId,
            shopId: shop.id === tenantId ? null : shop.id,
            isApproved: true,
            isSpam: false,
            reportedAt: null,
            rating: { gte: 4 },
            comment: { not: null },
          },
          orderBy: { createdAt: "desc" },
          take: 20,
          select: { comment: true },
        });
        const quote = recent
          .map((r) => (r.comment || "").replace(/\s+/g, " ").trim())
          .find((c) => c.length >= QUOTE_LENGTH.min && c.length <= QUOTE_LENGTH.max);
        return quote ? [[shop.id, quote] as const] : [];
      }),
    );
    return Object.fromEntries(found.flat());
  } catch (error) {
    // The cards are complete without a quote.
    console.error("Top shop quotes error:", error);
    return {};
  }
}

/*
 * Everything the home page needs on first load, in one round trip.
 *
 * Next.js runs a page's server actions one at a time, so six separate reads
 * queued behind each other (about 1 s on the live site). Here they run in
 * parallel on the server. Each read is the same action the page used before,
 * so results (and what visitors are allowed to see) are unchanged.
 */
export async function getHomePageDataAction() {
  const [config, ads, promos, carousel, slots, storefronts] = await Promise.all([
    getPublicViewConfigAction(),
    getActiveMallAds(),
    getApprovedTenantPromos(),
    getPublicViewCarouselAction(),
    getPublicAreaSlots(),
    getAllStorefrontsAction(),
  ]);
  const quotes = await topShopQuotes(storefronts.data ?? []);
  return { config, ads, promos, carousel, slots, storefronts, quotes };
}
