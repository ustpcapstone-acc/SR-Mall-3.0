"use client";

/** Lists shown both on the Overview and on their own /account page. */
import Link from "next/link";
import { StatusText } from "@/components/leasing/shared";
import type { CustomerDashboard } from "@/app/actions/customer";
import { formatPHDate } from "@/lib/ph-date";

const BOOKING_LABEL: Record<string, string> = { PENDING: "Waiting for review", APPROVED: "Approved", REJECTED: "Declined" };

function timeAgo(iso: string) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return formatPHDate(iso);
}

function ShopLogo({ name, logo }: { name: string; logo: string | null }) {
  return (
    <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-kumo-recessed text-sm font-semibold text-kumo-subtle">
      {logo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={logo} alt="" loading="lazy" className="h-full w-full object-cover" />
      ) : (
        name.slice(0, 2).toUpperCase()
      )}
    </span>
  );
}

export const MORE_LINK = "text-sm text-kumo-link hover:underline";

export function BookingRows({ bookings }: { bookings: CustomerDashboard["bookings"] }) {
  return (
    <ul className="divide-y divide-kumo-line">
      {bookings.map((b) => (
        <li key={b.id} className="flex items-center justify-between gap-4 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-kumo-default">{b.title}</p>
            <p className="text-sm text-kumo-subtle">
              {b.eventType}, {formatPHDate(b.date)}
              {b.time ? `, ${b.time}` : ""}
              {b.upcoming ? "" : " (past)"}
            </p>
          </div>
          <StatusText status={b.status} label={BOOKING_LABEL[b.status] ?? b.status} />
        </li>
      ))}
    </ul>
  );
}

export function ChatRows({ chats, onOpen }: { chats: CustomerDashboard["chats"]; onOpen: (recipient: "admin" | "shop", shop: string | null) => void }) {
  return (
    <ul className="divide-y divide-kumo-line">
      {chats.map((c) => (
        <li key={c.key}>
          <button
            type="button"
            onClick={() => onOpen(c.kind, c.kind === "admin" ? null : c.name)}
            className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-kumo-recessed sm:px-5"
          >
            <ShopLogo name={c.name} logo={c.logo} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center justify-between gap-2">
                <span className={`truncate text-sm ${c.unread ? "font-semibold" : "font-medium"} text-kumo-default`}>{c.name}</span>
                <span className="shrink-0 text-xs text-kumo-subtle">{timeAgo(c.lastAt)}</span>
              </span>
              <span className="block truncate text-sm text-kumo-subtle">
                {c.fromMe ? "You: " : ""}
                {c.lastMessage}
              </span>
            </span>
            {c.unread > 0 && <span className="shrink-0 text-xs font-semibold text-kumo-brand">{c.unread} new</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function PromoCards({ promos }: { promos: CustomerDashboard["promos"] }) {
  return (
    <ul className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5 xl:grid-cols-3">
      {promos.map((p) => (
        <li key={p.id} className="overflow-hidden rounded-lg border border-kumo-line">
          <Link href={`/shop/${p.shopId}`} className="block h-full hover:bg-kumo-recessed">
            {p.image && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p.image} alt="" loading="lazy" className="h-32 w-full object-cover" />
            )}
            <div className="p-4">
              <p className="text-xs text-kumo-subtle">
                {p.shopName}
                {p.fromSaved ? ", a shop you saved" : ""}
              </p>
              <p className="mt-1 text-sm font-semibold text-kumo-default">{p.title}</p>
              {p.description && <p className="mt-1 line-clamp-2 text-sm text-kumo-subtle">{p.description}</p>}
              <p className="mt-2 text-xs text-kumo-subtle">Until {formatPHDate(p.endDate)}</p>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}
