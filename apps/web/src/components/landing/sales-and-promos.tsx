"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { DealCard } from "@/components/deal-card";
import { FilterRow } from "@/components/public-header";
import { Reveal } from "@/components/landing/reveal";
import { buildDeals, dealCategories, type DealPromo, type DealShop } from "@/lib/deals";

/** How many deals the landing page shows; the rest are on /sales. */
const SHOWN = 8;
const ALL = "ALL";

/** Shop sales and approved promos running now. Hidden while there are none. */
export function SalesAndPromos({ shops, promos }: { shops: DealShop[]; promos: DealPromo[] }) {
  const deals = useMemo(() => buildDeals(shops, promos), [shops, promos]);
  const [category, setCategory] = useState(ALL);
  const categories = dealCategories(deals).slice(0, 5);
  const chosen = categories.includes(category) ? category : ALL;
  const shown = (chosen === ALL ? deals : deals.filter((d) => d.category === chosen)).slice(0, SHOWN);

  if (!deals.length) return null;

  return (
    <section id="sales" className="screen-section scroll-mt-20 bg-kumo-recessed py-14 sm:py-20">
      <Reveal className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="font-display text-3xl font-semibold tracking-tight text-kumo-default sm:text-4xl lg:text-5xl">
              Sales and promos
            </h2>
            <p className="mt-3 text-base text-kumo-subtle sm:text-lg">Deals running now at SR Mall shops.</p>
          </div>
          <Link href="/sales" className="group inline-flex shrink-0 items-center gap-2 text-sm font-semibold text-primary hover:underline">
            See all {deals.length}
            <ArrowRight size={16} aria-hidden className="transition-transform group-hover:translate-x-1" />
          </Link>
        </div>

        {categories.length > 1 && (
          <div className="mt-6">
            <FilterRow
              label="Show"
              value={chosen}
              onChange={setCategory}
              options={[{ id: ALL, label: "All" }, ...categories.map((c) => ({ id: c, label: c }))]}
            />
          </div>
        )}

        <ul className="mt-6 grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4">
          {shown.map((deal) => (
            <li key={deal.id}>
              <DealCard deal={deal} />
            </li>
          ))}
        </ul>
      </Reveal>
    </section>
  );
}
