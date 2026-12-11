"use client";

import Link from "next/link";
import { Tag } from "lucide-react";
import { cn } from "@cloudflare/kumo";
import { isVideoUrl, optimizedImage, optimizedVideo, videoPoster } from "@/lib/media";
import { daysLeft, endsText, type Deal } from "@/lib/deals";

/** One sale or promo: picture, title, shop and when it ends. Opens the shop. */
export function DealCard({ deal }: { deal: Deal }) {
  const soon = daysLeft(deal) <= 1;
  return (
    <Link
      href={`/shop/${deal.shopId}`}
      className="group flex h-full flex-col overflow-hidden rounded-2xl border border-kumo-line bg-kumo-base transition-colors hover:border-primary focus:outline-hidden focus-visible:ring-4 focus-visible:ring-primary/30"
    >
      <div className="relative aspect-4/3 overflow-hidden bg-kumo-recessed">
        {!deal.media ? (
          <div className="flex h-full w-full items-center justify-center text-kumo-subtle">
            <Tag size={32} aria-hidden />
          </div>
        ) : isVideoUrl(deal.media) ? (
          <video
            src={optimizedVideo(deal.media, 640)}
            poster={videoPoster(deal.media, 640)}
            muted
            loop
            playsInline
            autoPlay
            preload="metadata"
            className="h-full w-full object-cover"
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={optimizedImage(deal.media, 640)}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
          />
        )}
        <span
          className={cn(
            "absolute left-3 top-3 rounded-md px-2 py-1 text-xs font-semibold",
            deal.kind === "SALE" ? "bg-primary text-white" : "bg-kumo-base text-kumo-default",
          )}
        >
          {deal.kind === "SALE" ? "Sale" : "Promo"}
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-1 p-4">
        <p className="text-sm text-kumo-subtle">{deal.shopName}</p>
        <h3 className="line-clamp-2 font-semibold text-kumo-default">{deal.title}</h3>
        {deal.details && <p className="line-clamp-2 text-sm text-kumo-subtle">{deal.details}</p>}
        <p className={cn("mt-auto pt-2 text-sm", soon ? "font-medium text-primary" : "text-kumo-subtle")}>{endsText(deal)}</p>
      </div>
    </Link>
  );
}
