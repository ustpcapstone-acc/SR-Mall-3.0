"use client";

/**
 * The details of the place picked on the mall map: its photo, what it is, the
 * shop there (hours, phone, a running sale) or the unit's rent and size, and
 * the closest restroom and stairs.
 */
import { useState, type ReactNode } from "react";
import { cn } from "@cloudflare/kumo";
import {
  ArrowLeft,
  CaretLeft,
  CaretRight,
  Clock,
  LinkSimple,
  NavigationArrow,
  Phone,
  Ruler,
  Stack,
  Tag,
  Wallet,
} from "@phosphor-icons/react";
import { MALL } from "@/lib/mall-map-data";
import { CATEGORY, FLOOR, MAP_STATUS, planDistance, type MapPlace } from "@/lib/mall-map";
import { peso } from "@/lib/leasing";
import { optimizedImage } from "@/lib/media";

function Row({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-2.5">
      <span className="mt-0.5 shrink-0 text-kumo-subtle [&_svg]:size-5" aria-hidden>
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <dt className="text-sm text-kumo-subtle">{label}</dt>
        <dd className="text-base text-kumo-default">{children}</dd>
      </div>
    </div>
  );
}

/** The photos of a place, one at a time, with the rest as small pictures to pick. */
function PhotoStrip({ photos, name }: { photos: string[]; name: string }) {
  const [at, setAt] = useState(0);
  // Removing a photo in the admin form can leave fewer than the one shown.
  const i = Math.min(at, photos.length - 1);
  const go = (by: number) => setAt((i + by + photos.length) % photos.length);
  const arrow =
    "absolute top-1/2 flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-white/90 text-slate-900 shadow-sm hover:bg-white";
  return (
    <div className="space-y-2 px-4">
      <div className="relative">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={optimizedImage(photos[i], 720)}
          alt={photos.length > 1 ? `${name}, photo ${i + 1} of ${photos.length}` : name}
          className="aspect-[16/9] w-full rounded-lg bg-kumo-recessed object-cover"
        />
        {photos.length > 1 && (
          <>
            <button type="button" onClick={() => go(-1)} aria-label="Previous photo" className={cn(arrow, "left-2")}>
              <CaretLeft size={16} />
            </button>
            <button type="button" onClick={() => go(1)} aria-label="Next photo" className={cn(arrow, "right-2")}>
              <CaretRight size={16} />
            </button>
          </>
        )}
      </div>
      {photos.length > 1 && (
        <div className="grid grid-cols-6 gap-1.5">
          {photos.map((url, n) => (
            <button
              key={url}
              type="button"
              onClick={() => setAt(n)}
              aria-label={`Photo ${n + 1}`}
              aria-current={n === i}
              className={cn("cursor-pointer overflow-hidden rounded-md border-2", n === i ? "border-primary" : "border-transparent opacity-70 hover:opacity-100")}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={optimizedImage(url, 120)} alt="" className="aspect-square w-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function PlaceDetails({
  place,
  places,
  badge,
  item,
  onBack,
  onSelect,
  extra,
}: {
  place: MapPlace;
  /** Every place shown, to find the closest ones. */
  places: MapPlace[];
  badge: (p: MapPlace, className?: string) => ReactNode;
  item: (p: MapPlace, right?: ReactNode) => ReactNode;
  onBack: () => void;
  onSelect: (id: string) => void;
  extra?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const unit = place.unit;
  const state = place.state;
  const shop = unit?.status === "OCCUPIED" ? unit.shop : null;
  const forRent = unit && (state?.id === "free" || state?.id === "pending");
  // A unit's listing photo only while it is for rent: it shows the empty space.
  const own = [...new Set([shop?.cover, ...place.photos])].filter((u): u is string => !!u);
  const photos = own.length ? own : forRent && unit.photo ? [unit.photo] : [];
  const description = place.desc || shop?.description || "";
  const hours = shop?.openingHours || place.hours;
  const phone = shop?.phone || place.phone;
  const size = unit?.sqm ? `${unit.sqm.toLocaleString()} m²` : `About ${place.areaM2.toLocaleString()} m²`;

  const sameFloor = places.filter((q) => q.floor === place.floor && q.id !== place.id);
  const closest = (cat: string) =>
    sameFloor
      .filter((q) => q.cat === cat)
      .map((q) => ({ q, d: planDistance(place.center, q.center) }))
      .sort((a, b) => a.d - b.d)[0];
  const facilities = [
    { label: "Restroom", hit: place.cat === "restroom" ? null : closest("restroom") },
    { label: "Stairs", hit: place.cat === "transit" ? null : closest("transit") },
  ].filter((f) => f.hit);
  const nearby = sameFloor
    .filter((q) => q.num !== null)
    .map((q) => ({ q, d: planDistance(place.center, q.center) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 5);
  const meters = (d: number) => `${Math.max(1, Math.round(d))} m`;

  const copyLink = async () => {
    const url = new URL(window.location.href);
    url.searchParams.set("view", "map");
    url.searchParams.set("place", place.id);
    try {
      await navigator.clipboard.writeText(url.toString());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy this link", url.toString());
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="flex items-center justify-between gap-2 px-4 pb-3 pt-4">
        <button type="button" onClick={onBack} className="flex cursor-pointer items-center gap-1.5 text-base font-medium text-kumo-link hover:underline">
          <ArrowLeft size={14} /> All places
        </button>
        <button
          type="button"
          onClick={copyLink}
          className="flex cursor-pointer items-center gap-1.5 text-sm font-medium text-kumo-subtle hover:text-kumo-default"
          aria-live="polite"
        >
          <LinkSimple size={14} /> {copied ? "Link copied" : "Copy link"}
        </button>
      </div>

      {photos.length > 0 && <PhotoStrip key={place.id} photos={photos} name={place.name} />}

      <div className="space-y-4 p-4">
        <div className="flex items-start gap-3">
          {shop?.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={optimizedImage(shop.logoUrl, 96)} alt="" className="size-14 shrink-0 rounded-lg border border-kumo-line bg-white object-cover" />
          ) : (
            badge(place, "size-14 text-lg")
          )}
          <div className="min-w-0 flex-1">
            <h3 className="text-xl font-semibold leading-tight xl:text-2xl text-kumo-default">{place.name}</h3>
            <p className="text-base text-kumo-subtle">
              {[shop?.category ?? CATEGORY[place.cat].name, place.tag, place.unitName ? `Unit ${place.unitName}` : null].filter(Boolean).join(", ")}
            </p>
            {shop ? (
              <p className="mt-1 flex items-center gap-1.5 text-base font-medium text-kumo-default">
                <span className={cn("size-2 rounded-full", shop.isOpen ? "bg-emerald-600" : "bg-slate-400")} aria-hidden />
                {shop.isOpen ? "Open" : "Closed for now"}
                {state && state.id !== "rented" && <span className="font-normal text-kumo-subtle">, {state.word.toLowerCase()}</span>}
              </p>
            ) : state ? (
              <p className="mt-1 flex items-center gap-1.5 text-base font-medium text-kumo-default">
                <span className="size-2 rounded-full" style={{ backgroundColor: MAP_STATUS[state.id].line }} aria-hidden />
                {state.word}
              </p>
            ) : place.kind === "area" ? (
              <p className="mt-1 text-base text-kumo-subtle">Common area, open to everyone</p>
            ) : null}
          </div>
        </div>

        {description && <p className="text-base leading-relaxed text-kumo-default">{description}</p>}

        {shop?.sale && (
          <div className="flex items-start gap-2.5 rounded-lg border border-primary/25 bg-primary/5 px-3 py-2.5 text-base">
            <Tag size={16} className="mt-0.5 shrink-0 text-primary" aria-hidden />
            <p className="text-kumo-default">
              <b>{shop.sale.title}</b>
              <span className="block text-sm text-kumo-subtle">On now, until {shop.sale.endsOn}</span>
            </p>
          </div>
        )}

        <dl className="divide-y divide-kumo-line rounded-lg border border-kumo-line px-3">
          {forRent && unit && unit.rent > 0 && (
            <Row icon={<Wallet />} label="Monthly rent">
              <b>{peso(unit.rent)}</b>
              {unit.sqm > 0 && <span className="text-kumo-subtle"> ({peso(Math.round(unit.rent / unit.sqm))} per m²)</span>}
            </Row>
          )}
          <Row icon={<Stack />} label="Floor">
            {FLOOR[place.floor].name}
            {place.other && (
              <button type="button" onClick={() => onSelect(place.other!.id)} className="block cursor-pointer font-medium text-kumo-link hover:underline">
                See it on the {FLOOR[place.other.floor].name}
              </button>
            )}
          </Row>
          {place.kind !== "area" && (
            <Row icon={<Ruler />} label="Floor area">
              {size}
            </Row>
          )}
          {hours && (
            <Row icon={<Clock />} label="Hours">
              {hours}
            </Row>
          )}
          {phone && (
            <Row icon={<Phone />} label="Phone">
              <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className="font-medium text-kumo-link hover:underline">
                {phone}
              </a>
            </Row>
          )}
        </dl>

        {extra}

        <a
          href={`https://www.google.com/maps/dir/?api=1&destination=${MALL.pin[0]},${MALL.pin[1]}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-base font-medium text-kumo-link hover:underline"
        >
          <NavigationArrow size={14} /> Directions to SR Mall
        </a>

        {facilities.length > 0 && (
          <div>
            <h4 className="mb-1 text-sm font-semibold text-kumo-subtle">Closest on this floor</h4>
            <div className="grid grid-cols-2 gap-2">
              {facilities.map(({ label, hit }) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => onSelect(hit!.q.id)}
                  className="flex cursor-pointer items-center gap-2 rounded-lg border border-kumo-line px-2.5 py-2 text-left hover:bg-kumo-recessed"
                >
                  {badge(hit!.q, "size-8")}
                  <span className="min-w-0">
                    <span className="block text-base font-medium text-kumo-default">{label}</span>
                    <span className="block text-sm text-kumo-subtle">{meters(hit!.d)} away</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {nearby.length > 0 && (
          <div>
            <h4 className="mb-1 text-sm font-semibold text-kumo-subtle">Nearby on this floor</h4>
            {nearby.map(({ q, d }) => item(q, <span className="shrink-0 text-sm text-kumo-subtle">{meters(d)}</span>))}
          </div>
        )}
      </div>
    </div>
  );
}
