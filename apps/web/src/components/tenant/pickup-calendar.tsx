"use client";

/**
 * Tenant Overview, "Pickups": a month with the pickup days in red. Choosing a
 * day lists who is coming, for what, and what is left to collect. Not shown to
 * store staff without the Orders section.
 */
import { useState } from "react";
import Link from "next/link";
import { Button, Loader, cn } from "@cloudflare/kumo";
import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import { EmptyNote, Panel } from "@/components/admin/page-kit";
import { getOrdersAction, type TenantOrder } from "@/app/actions/shop-orders";
import { isNotPickedUp, monthWeeks, peso, pickupsByDay, shiftMonth, showDay, todayPH } from "@/lib/shop-orders";
import { useServerData } from "@/lib/use-server-page";

const ORDERS = "/tenantdashboard/orders";
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-PH", { timeZone: "UTC", month: "long", year: "numeric" });

const toCollect = (o: TenantOrder) =>
  o.status === "RESERVED" ? `Collect ${peso(o.total - o.amountDue)}` : o.status === "PAID" ? "Paid in full" : "Receipt not checked yet";

export function PickupCalendar() {
  const { data, error, loading } = useServerData(null, getOrdersAction, null, { live: true });
  const today = todayPH();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [day, setDay] = useState(today);

  // Refused (no access to Orders) or not loaded: the Overview works without it.
  if (!data) {
    if (error || !loading) return null;
    return (
      <Panel title="Pickups">
        <div className="flex justify-center py-8">
          <Loader />
        </div>
      </Panel>
    );
  }

  const days = pickupsByDay(data.orders);
  const missed = data.orders.filter((o) => isNotPickedUp(o)).length;
  const chosen = days.get(day) ?? [];

  const move = (by: number) => {
    const next = shiftMonth(month, by);
    setMonth(next);
    setDay(next === today.slice(0, 7) ? today : `${next}-01`);
  };

  return (
    <Panel
      title="Pickups"
      description="Red days have customers coming for their items"
      actions={
        <Link href={ORDERS} className="text-sm font-medium text-kumo-link hover:underline">
          All orders
        </Link>
      }
    >
      <div className="space-y-4">
        {missed > 0 && (
          <p className="text-sm font-medium text-kumo-danger">
            {missed} {missed === 1 ? "order is" : "orders are"} past the waiting time and not picked up.{" "}
            <Link href={`${ORDERS}?tab=reserved`} className="underline">
              Open Orders, Reserved
            </Link>
          </p>
        )}
        <div className="grid items-start gap-6 md:grid-cols-2">
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <Button size="sm" variant="ghost" shape="square" icon={<CaretLeft />} aria-label="Previous month" onClick={() => move(-1)} />
              <p className="text-sm font-semibold text-kumo-default" aria-live="polite">
                {monthName(month)}
              </p>
              <Button size="sm" variant="ghost" shape="square" icon={<CaretRight />} aria-label="Next month" onClick={() => move(1)} />
            </div>
            <div className="grid grid-cols-7 gap-1 text-center">
              {WEEKDAYS.map((w) => (
                <span key={w} className="text-xs font-medium text-kumo-subtle" aria-hidden>
                  {w}
                </span>
              ))}
              {monthWeeks(month)
                .flat()
                .map((d, i) => {
                  if (!d) return <span key={`gap-${i}`} />;
                  const count = days.get(d)?.length ?? 0;
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDay(d)}
                      aria-pressed={d === day}
                      aria-label={`${showDay(d)}, ${count} ${count === 1 ? "pickup" : "pickups"}`}
                      className={cn(
                        "flex h-11 cursor-pointer flex-col items-center justify-center rounded-lg border text-sm tabular-nums",
                        count > 0 ? "bg-[#be1e2d] font-semibold text-white" : "text-kumo-default hover:bg-kumo-tint",
                        d === day ? "border-kumo-contrast ring-2 ring-kumo-contrast" : d === today ? "border-kumo-contrast" : "border-transparent",
                      )}
                    >
                      <span className="leading-none">{Number(d.slice(8))}</span>
                      {count > 0 && <span className="text-[11px] leading-none opacity-90">{count}</span>}
                    </button>
                  );
                })}
            </div>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-kumo-default">
              {day === today ? "Today, " : ""}
              {showDay(day)}
            </h3>
            {chosen.length === 0 ? (
              <EmptyNote title="No pickups">No one has chosen this day.</EmptyNote>
            ) : (
              <ul className="mt-2 max-h-80 divide-y divide-kumo-line overflow-y-auto">
                {chosen.map((o) => (
                  <li key={o.id} className="py-2.5">
                    <Link href={`${ORDERS}?q=${encodeURIComponent(o.orderNumber)}`} className="flex items-start justify-between gap-3 rounded-md hover:bg-kumo-tint">
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-kumo-default wrap-anywhere">{o.customerName || "A shopper"}</span>
                        <span className="block text-sm text-kumo-subtle wrap-anywhere">
                          {o.quantity} x {o.productName}
                        </span>
                      </span>
                      <span className="shrink-0 text-right text-sm text-kumo-default">{toCollect(o)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </Panel>
  );
}
