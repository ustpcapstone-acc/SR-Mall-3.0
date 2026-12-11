"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, Tag } from "lucide-react";
import { Navbar } from "@/components/navbar";
import { Footer } from "@/components/footer";
import { DealCard } from "@/components/deal-card";
import { FilterRow, PublicHeader, PublicSearch } from "@/components/public-header";
import { getApprovedTenantPromos } from "@/app/actions/ads";
import { loadStorefronts } from "@/lib/shared-request";
import { ENDING_SOON_DAYS, buildDeals, daysLeft, dealCategories, type DealPromo, type DealShop } from "@/lib/deals";

const KINDS = [
  { id: "ALL", label: "All" },
  { id: "SALE", label: "Sales" },
  { id: "PROMO", label: "Promos" },
  { id: "SOON", label: "Ending soon" },
];

/** Every shop sale and promo running now. */
export default function SalesPage() {
  const [data, setData] = useState<{ shops: DealShop[]; promos: DealPromo[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("ALL");
  const [category, setCategory] = useState("ALL");

  useEffect(() => {
    let alive = true;
    Promise.all([loadStorefronts(), getApprovedTenantPromos()])
      .then(([shops, promos]) => {
        if (!alive) return;
        if (!shops.success) setFailed(true);
        setData({ shops: shops.success ? (shops.data ?? []) : [], promos: promos ?? [] });
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);

  const deals = useMemo(() => (data ? buildDeals(data.shops, data.promos) : []), [data]);
  const categories = dealCategories(deals);
  const words = search.trim().toLowerCase();
  const shown = deals.filter(
    (d) =>
      (kind === "ALL" || (kind === "SOON" ? daysLeft(d) <= ENDING_SOON_DAYS : d.kind === kind)) &&
      (category === "ALL" || d.category === category) &&
      (!words || `${d.title} ${d.details} ${d.shopName}`.toLowerCase().includes(words)),
  );

  return (
    <div className="min-h-screen bg-kumo-recessed">
      <Navbar />
      <PublicHeader title="Sales and promos" description="Deals running now at SR Mall shops, ending soonest first.">
        <PublicSearch value={search} onChange={setSearch} placeholder="Search sales or shops" label="Search sales or shops" />
      </PublicHeader>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 sm:py-10">
        <div className="space-y-3">
          <FilterRow label="Show" options={KINDS} value={kind} onChange={setKind} />
          {categories.length > 1 && (
            <FilterRow
              label="Category"
              options={[{ id: "ALL", label: "All" }, ...categories.map((c) => ({ id: c, label: c }))]}
              value={category}
              onChange={setCategory}
            />
          )}
        </div>

        {!data && !failed ? (
          <div className="flex justify-center py-24">
            <Loader2 className="animate-spin text-primary" size={32} />
          </div>
        ) : shown.length === 0 ? (
          <div className="space-y-3 rounded-2xl border border-kumo-line bg-kumo-base py-20 text-center">
            <Tag size={40} className="mx-auto text-kumo-subtle" aria-hidden />
            <p className="text-lg font-semibold text-kumo-default">
              {failed ? "Couldn't load the deals" : deals.length ? "Nothing matches" : "No sales or promos right now"}
            </p>
            <p className="text-sm text-kumo-subtle">
              {failed ? "Check your connection and reload the page." : deals.length ? "Try another word or filter." : "Check back soon. Shops post new deals often."}
            </p>
          </div>
        ) : (
          <>
            <p className="text-sm text-kumo-subtle" aria-live="polite">
              Showing {shown.length} of {deals.length}
            </p>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4">
              {shown.map((deal) => (
                <li key={deal.id}>
                  <DealCard deal={deal} />
                </li>
              ))}
            </ul>
          </>
        )}
      </main>
      <Footer />
    </div>
  );
}
