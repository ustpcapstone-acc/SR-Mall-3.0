"use client";

/**
 * Tenant Overview, "Products left": how the stock stands, the products to
 * restock first, and a short list of what is low or out. Read only; stock is
 * changed on the Digital Storefront.
 */
import Link from "next/link";
import { Loader, cn } from "@cloudflare/kumo";
import { EmptyNote, Panel } from "@/components/admin/page-kit";
import { LOW_STOCK_AT, lowestStock, stockCount, stockState, stockSummary, stockText, type StockState } from "@/lib/products";
import type { StoreProduct } from "@/types/storefront";

const MANAGE = "/tenantdashboard/digital-storefront";

const LINK_QUIET = "text-sm font-medium text-kumo-link hover:underline";

/** Stock colours mean stock status only. */
const PARTS: { state: StockState; label: string; color: string }[] = [
  { state: "OK", label: "healthy", color: "bg-kumo-success" },
  { state: "LOW", label: "low", color: "bg-kumo-warning" },
  { state: "OUT", label: "out of stock", color: "bg-kumo-danger" },
  { state: "NONE", label: "not counted", color: "bg-[#94a3b8]" },
];

const TEXT_TONE: Record<StockState, string> = {
  OK: "text-kumo-default",
  LOW: "font-medium text-kumo-warning",
  OUT: "font-medium text-kumo-danger",
  NONE: "text-kumo-subtle",
  HIDDEN: "text-kumo-subtle",
};

export function ProductsLeft({ products, loading }: { products: StoreProduct[]; loading: boolean }) {
  if (loading) {
    return (
      <Panel title="Products left">
        <div className="flex justify-center py-8">
          <Loader />
        </div>
      </Panel>
    );
  }

  const summary = stockSummary(products);
  if (summary.forSale === 0) {
    return (
      <Panel
        title="Products left"
        description="How much stock you have"
        actions={
          <Link href={MANAGE} className={LINK_QUIET}>
            Add products
          </Link>
        }
      >
        <EmptyNote title="No products yet">Add products to your storefront and count your stock to see it here.</EmptyNote>
      </Panel>
    );
  }

  const parts = PARTS.map((p) => ({ ...p, count: summary[p.state] })).filter((p) => p.count > 0);
  const lowest = lowestStock(products, 6);
  const widest = Math.max(...lowest.map((p) => stockCount(p) ?? 0), 1);
  const restock = products.filter((p) => ["LOW", "OUT"].includes(stockState(p)));
  const sentence = parts.map((p) => `${p.count} ${p.label}`).join(", ");

  return (
    <div className="grid items-start gap-6 lg:grid-cols-5">
      <Panel
        className="lg:col-span-3"
        title="Products left"
        description={
          summary.counted > 0
            ? `${summary.units.toLocaleString("en-PH")} unit${summary.units === 1 ? "" : "s"} across ${summary.forSale} product${summary.forSale === 1 ? "" : "s"}`
            : "You haven't counted your stock yet"
        }
        actions={
          <Link href={MANAGE} className={LINK_QUIET}>
            Manage stock
          </Link>
        }
      >
        <div className="space-y-5">
          <div>
            <div role="img" aria-label={`Stock: ${sentence}`} className="flex h-3.5 gap-0.5 overflow-hidden rounded-full">
              {parts.map((p) => (
                <div key={p.state} className={p.color} style={{ flexGrow: p.count, flexBasis: 0 }} />
              ))}
            </div>
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-kumo-subtle">
              {parts.map((p) => (
                <li key={p.state} className="flex items-center gap-1.5">
                  <span aria-hidden className={cn("size-2.5 rounded-sm", p.color)} />
                  {p.count} {p.label}
                </li>
              ))}
            </ul>
          </div>

          {lowest.length > 0 ? (
            <div>
              <h3 className="mb-2 text-sm font-semibold text-kumo-default">Lowest stock first</h3>
              <ul className="space-y-3">
                {lowest.map((p) => {
                  const state = stockState(p);
                  const left = stockCount(p) ?? 0;
                  return (
                    <li key={p.id}>
                      <div className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="min-w-0 text-kumo-default wrap-anywhere">{p.name.trim() || "Unnamed product"}</span>
                        <span className={cn("shrink-0 tabular-nums", TEXT_TONE[state])}>{state === "OUT" ? "Out of stock" : `${left} left`}</span>
                      </div>
                      <div className="mt-1 h-2 overflow-hidden rounded-full bg-kumo-recessed" aria-hidden>
                        <div
                          className={cn("h-full rounded-full", state === "LOW" ? "bg-kumo-warning" : "bg-kumo-success")}
                          style={{ width: `${state === "OUT" ? 0 : Math.max((left / widest) * 100, 3)}%` }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : (
            <p className="text-sm text-kumo-subtle">
              Type how many you have for each product under{" "}
              <Link href={MANAGE} className={LINK_QUIET}>
                Digital Storefront, Products
              </Link>{" "}
              to see them here.
            </p>
          )}
        </div>
      </Panel>

      <Panel
        className="lg:col-span-2"
        flush
        title="Restock soon"
        description={`${LOW_STOCK_AT} or fewer left, or out of stock`}
      >
        {restock.length === 0 ? (
          <EmptyNote title="Nothing to restock">Products show here when they run low.</EmptyNote>
        ) : (
          <ul className="divide-y divide-kumo-line">
            {restock.map((p) => (
              <li key={p.id} className="flex items-baseline justify-between gap-3 px-4 py-3 sm:px-5">
                <span className="min-w-0 text-sm font-medium text-kumo-default wrap-anywhere">{p.name.trim() || "Unnamed product"}</span>
                <span className={cn("shrink-0 text-sm", TEXT_TONE[stockState(p)])}>{stockText(p).replace("Low: ", "Only ")}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
