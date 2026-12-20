/**
 * Shop sales (Tenant.postSales) and approved promos (TenantPromo) as one list of
 * deals for the public pages: only those running now, ending soonest first.
 * Client/server safe.
 */
import { systemNow } from "@/lib/clock";
import { isSaleActive, saleEndsAt } from "@/lib/post-sales";
import { realPicture } from "@/lib/media";

export type Deal = {
  id: string;
  kind: "SALE" | "PROMO";
  title: string;
  details: string;
  /** Photo or video; empty when the shop added none. */
  media: string;
  shopId: string;
  shopName: string;
  category: string;
  endsAt: string;
};

/** A deal ending within this many days counts as ending soon. */
export const ENDING_SOON_DAYS = 3;

/** A shop as getAllStorefrontsAction returns it, and a promo as getApprovedTenantPromos does. */
export type DealShop = { id: string; shop_name?: string | null; category?: string | null; post_sales?: unknown };
export type DealPromo = {
  id: string;
  title?: string | null;
  description?: string | null;
  category?: string | null;
  promoImage?: string | null;
  promoVideo?: string | null;
  endDate: string | Date;
  tenantId?: string;
  tenant?: { id?: string; shopName?: string | null } | null;
};
type Post = { id?: string; title?: unknown; details?: unknown; image_url?: string | null; date?: string | null; starts_at?: string | null; ends_at?: string | null };

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export function buildDeals(shops: DealShop[], promos: DealPromo[], now: Date = systemNow()): Deal[] {
  const sales: Deal[] = (shops ?? []).flatMap((shop) =>
    (Array.isArray(shop?.post_sales) ? (shop.post_sales as Post[]) : [])
      .filter((post) => post && text(post.title) && isSaleActive(post, now))
      .map((post) => ({
        id: `sale-${shop.id}-${post.id}`,
        kind: "SALE" as const,
        title: text(post.title),
        details: text(post.details),
        media: realPicture(post.image_url) ?? "",
        shopId: String(shop.id),
        shopName: text(shop.shop_name) || "A shop",
        category: text(shop.category),
        endsAt: saleEndsAt(post).toISOString(),
      })),
  );
  const offers: Deal[] = (promos ?? [])
    .filter((p) => p && text(p.title) && new Date(p.endDate).getTime() >= now.getTime())
    .map((p) => ({
      id: `promo-${p.id}`,
      kind: "PROMO" as const,
      title: text(p.title),
      details: text(p.description),
      media: realPicture(p.promoImage) ?? realPicture(p.promoVideo) ?? "",
      shopId: String(p.tenant?.id ?? p.tenantId ?? ""),
      shopName: text(p.tenant?.shopName) || "A shop",
      category: text(p.category),
      endsAt: new Date(p.endDate).toISOString(),
    }));
  return [...sales, ...offers].sort((a, b) => a.endsAt.localeCompare(b.endsAt));
}

/** Whole Philippine days from today to the deal's last day. */
export function daysLeft(deal: Deal, now: Date = systemNow()) {
  const day = (d: Date) => new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
  return Math.round((Date.parse(day(new Date(deal.endsAt))) - Date.parse(day(now))) / 86_400_000);
}

export function endsText(deal: Deal, now: Date = systemNow()) {
  const left = daysLeft(deal, now);
  if (left <= 0) return "Ends today";
  if (left === 1) return "Ends tomorrow";
  const date = new Date(deal.endsAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "Asia/Manila" });
  return `Ends ${date}`;
}

/** The categories the deals use, most deals first. */
export function dealCategories(deals: Deal[]) {
  const count = new Map<string, number>();
  for (const d of deals) if (d.category) count.set(d.category, (count.get(d.category) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c]) => c);
}
