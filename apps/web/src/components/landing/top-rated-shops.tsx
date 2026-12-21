"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Star, Store } from "lucide-react";
import { Reveal } from "@/components/landing/reveal";
import { optimizedImage, realPicture } from "@/lib/media";
import { topRatedShops } from "@/lib/top-rated";
import type { DigitalStorefront } from "@/types/storefront";

/** The three best rated shops. Hidden until three shops have enough reviews. */
export function TopRatedShops({ shops, quotes }: { shops: DigitalStorefront[]; quotes: Record<string, string> }) {
  const top = useMemo(() => topRatedShops(shops), [shops]);
  if (!top.length) return null;

  return (
    <section id="top-rated" className="screen-section scroll-mt-20 bg-kumo-base py-14 sm:py-20">
      <Reveal className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="font-display text-3xl font-semibold tracking-tight text-kumo-default sm:text-4xl lg:text-5xl">
              Top rated shops
            </h2>
            <p className="mt-3 text-base text-kumo-subtle sm:text-lg">The shops our visitors rate highest.</p>
          </div>
          <Link
            href="/tenant-directory"
            className="group inline-flex shrink-0 items-center gap-2 text-sm font-semibold text-primary hover:underline"
          >
            View all shops
            <ArrowRight size={16} aria-hidden className="transition-transform group-hover:translate-x-1" />
          </Link>
        </div>

        <ol className="mt-6 grid gap-4 sm:mt-8 sm:gap-5 md:grid-cols-3">
          {top.map((shop, i) => (
            <li key={shop.id} className="min-w-0">
              <TopShop shop={shop} rank={i + 1} quote={quotes[shop.id]} />
            </li>
          ))}
        </ol>
      </Reveal>
    </section>
  );
}

function TopShop({ shop, rank, quote }: { shop: DigitalStorefront; rank: number; quote?: string }) {
  const [broken, setBroken] = useState<string[]>([]);
  const usable = (url?: string | null) => (realPicture(url) && !broken.includes(url!) ? url! : null);
  const cover = usable(shop.gallery_urls?.[0]);
  const logo = cover ? null : usable(shop.logo_url);
  const picture = cover ?? logo;
  const count = shop.reviewCount || 0;

  return (
    <Link
      href={`/shop/${shop.id}`}
      className="group flex h-full overflow-hidden rounded-2xl border border-kumo-line bg-kumo-base transition-[transform,box-shadow] duration-300 hover:-translate-y-1 hover:shadow-xl focus-visible:outline-2 focus-visible:outline-primary md:flex-col"
    >
      <div className="relative w-28 shrink-0 overflow-hidden bg-kumo-recessed sm:w-44 md:aspect-16/10 md:w-full">
        {picture ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={optimizedImage(picture, cover ? 800 : 300)}
            alt=""
            loading="lazy"
            onError={() => setBroken((b) => [...b, picture])}
            className={
              cover
                ? "absolute inset-0 size-full object-cover transition-transform duration-700 group-hover:scale-105"
                : "absolute inset-0 m-auto h-2/3 w-1/2 object-contain"
            }
          />
        ) : (
          <Store className="absolute inset-0 m-auto size-8 text-kumo-subtle" aria-hidden />
        )}
        <span className="absolute left-2 top-2 flex size-8 items-center justify-center rounded-full bg-primary text-sm font-semibold tabular-nums text-white shadow-md sm:left-3 sm:top-3 sm:size-9 sm:text-base">
          <span className="sr-only">Number </span>
          {rank}
        </span>
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-4 md:p-5">
        <h3 className="line-clamp-2 break-words font-display text-lg font-semibold leading-tight text-kumo-default md:text-xl">
          {shop.shop_name}
        </h3>
        <p className="flex flex-wrap items-center gap-x-1.5 text-sm">
          <Star className="size-4 text-amber-500" fill="currentColor" aria-hidden />
          <span className="font-semibold tabular-nums text-kumo-default">{(shop.avgRating || 0).toFixed(1)}</span>
          <span className="sr-only">out of 5,</span>
          <span className="text-kumo-subtle">
            ({count.toLocaleString("en-US")} reviews)
          </span>
        </p>
        <p className="truncate text-sm text-kumo-subtle">{shop.category || "General"}</p>
        {quote && (
          <p className="mt-1 line-clamp-2 break-words text-sm leading-relaxed text-kumo-default md:line-clamp-3">
            &ldquo;{quote}&rdquo;
          </p>
        )}
      </div>
    </Link>
  );
}
