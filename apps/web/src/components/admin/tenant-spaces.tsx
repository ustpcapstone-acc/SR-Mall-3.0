"use client";

/**
 * Admin Dashboard, "Spaces by tenant": search a tenant to see how many spaces
 * they rent now, which ones, and what they add up to. Not shown to staff who
 * can't open Tenant Monitoring.
 */
import { useState } from "react";
import Link from "next/link";
import { Button, Input, Loader } from "@cloudflare/kumo";
import { CaretRight } from "@phosphor-icons/react";
import { EmptyNote, Panel } from "@/components/admin/page-kit";
import { getTenantSpacesAction } from "@/app/actions/tenant-spaces";
import { mostSpaces, searchTenantSpaces, spacesText, type TenantSpaces } from "@/lib/tenant-spaces";
import { peso } from "@/lib/leasing";
import { formatPHDate } from "@/lib/ph-date";
import { useServerData } from "@/lib/use-server-page";

const SHOWN = 6;

export function TenantSpacesPanel() {
  const { data, error, loading } = useServerData(null, getTenantSpacesAction, null, { live: true });
  const [query, setQuery] = useState("");
  const [pickedId, setPickedId] = useState<string | null>(null);

  // Refused (no access) or not loaded: the Dashboard works without it.
  if (!data) {
    if (error || !loading) return null;
    return (
      <Panel title="Spaces by tenant">
        <div className="flex justify-center py-8">
          <Loader />
        </div>
      </Panel>
    );
  }

  const picked = data.find((t) => t.id === pickedId) ?? null;
  const searching = query.trim() !== "";
  const found = searching ? searchTenantSpaces(data, query) : mostSpaces(data);

  return (
    <Panel title="Spaces by tenant" description="How many spaces a tenant is renting now">
      <div className="space-y-4">
        <Input
          aria-label="Search a tenant"
          type="search"
          placeholder="Shop, owner, email or unit"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPickedId(null);
          }}
          className="w-full sm:w-96"
        />

        {picked ? (
          <Detail tenant={picked} onBack={() => setPickedId(null)} />
        ) : found.length === 0 ? (
          <EmptyNote title={searching ? "No tenant matches" : "No current tenants"}>
            {searching ? "Check the spelling, or search a shorter part of it." : "Tenants with an active account show here."}
          </EmptyNote>
        ) : (
          <div>
            <p className="mb-1 text-sm text-kumo-subtle" role="status">
              {searching
                ? found.length > SHOWN
                  ? `Showing ${SHOWN} of ${found.length}. Type more to narrow it.`
                  : `${found.length} found`
                : "Renting the most spaces"}
            </p>
            <ul className="divide-y divide-kumo-line rounded-lg border border-kumo-line">
              {found.slice(0, SHOWN).map((t) => (
                <li key={t.id}>
                  <button type="button" onClick={() => setPickedId(t.id)} className="flex w-full cursor-pointer items-center gap-3 p-3 text-left hover:bg-kumo-tint">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-kumo-default">{t.shopName}</span>
                      <span className="block truncate text-sm text-kumo-subtle">{t.ownerName || t.email || "No owner name"}</span>
                    </span>
                    <span className="shrink-0 text-sm font-medium tabular-nums text-kumo-default">{spacesText(t.spaces.length)}</span>
                    <CaretRight size={16} aria-hidden className="shrink-0 text-kumo-subtle" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Panel>
  );
}

function Detail({ tenant, onBack }: { tenant: TenantSpaces; onBack: () => void }) {
  const n = tenant.spaces.length;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-kumo-default wrap-anywhere">{tenant.shopName}</p>
          <p className="text-sm text-kumo-subtle wrap-anywhere">{[tenant.ownerName, tenant.email].filter(Boolean).join(", ")}</p>
        </div>
        <div className="text-right">
          <p className="text-2xl font-semibold tabular-nums text-kumo-default" aria-live="polite">
            {spacesText(n)}
          </p>
          {n > 0 && tenant.monthlyRent > 0 && <p className="text-sm text-kumo-subtle">{peso(tenant.monthlyRent)} a month in total</p>}
        </div>
      </div>

      {n === 0 ? (
        <p className="rounded-lg border border-kumo-line p-3 text-sm text-kumo-subtle">This tenant has no space and no active lease right now.</p>
      ) : (
        <ul className="divide-y divide-kumo-line rounded-lg border border-kumo-line">
          {tenant.spaces.map((s) => (
            <li key={s.unitId} className="p-3">
              <p className="text-sm font-semibold text-kumo-default">
                Unit {s.unitId}
                {s.monthlyRent !== null ? `, ${peso(s.monthlyRent)} a month` : ""}
              </p>
              <p className="text-sm text-kumo-subtle">
                {s.startDate && s.endDate ? `Started ${formatPHDate(s.startDate)}, paid through ${formatPHDate(s.endDate)}` : "No lease dates on record"}
              </p>
            </li>
          ))}
        </ul>
      )}
      {tenant.noLease && <p className="text-sm text-kumo-subtle">There is no lease on record. This is the unit on the account of the tenant, with its listed rent.</p>}

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" onClick={onBack}>
          Back
        </Button>
        <Link
          href={`/admindashboard/tenant-monitoring?tenant=${tenant.id}`}
          className="inline-flex h-8 items-center rounded-lg px-3 text-sm font-medium text-kumo-link hover:underline"
        >
          Open in Tenant Monitoring
        </Link>
      </div>
    </div>
  );
}
