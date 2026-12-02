"use client";

/**
 * Admin top bar: the advance payment simulator. Pick a tenant, choose how many
 * months, and see what recording that payment would do. Nothing is saved.
 */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Banner, Button, Input, Loader, Select } from "@cloudflare/kumo";
import { Calculator } from "lucide-react";
import { getAdvanceSimulatorAction, type AdvanceSimulatorData } from "@/app/actions/advance-simulator";
import { getMyStaffAccessAction } from "@/app/actions/staff";
import { AdminDialog } from "@/components/admin/page-kit";
import { simulateAdvance, type SimAdvance } from "@/lib/advance-simulator";
import { MAX_MONTHS, STAGE_LABEL, peso } from "@/lib/leasing";
import { canOpen } from "@/lib/permissions";
import { formatPHDate } from "@/lib/ph-date";

const QUICK = [1, 3, 6, 12];
const SHOWN_ROWS = 12;

const months = (n: number) => `${n} month${n === 1 ? "" : "s"}`;

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-kumo-line p-3">
      <dt className="text-xs text-kumo-subtle">{label}</dt>
      <dd className="mt-1 text-sm font-semibold text-kumo-default wrap-anywhere">{children}</dd>
    </div>
  );
}

const advanceState = (a: SimAdvance) => (a.status === "PAID" ? "Paid" : a.status === "REVIEWING" ? "Being checked" : "Not paid yet");

function Simulator() {
  const [data, setData] = useState<AdvanceSimulatorData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [leaseId, setLeaseId] = useState("");
  const [typed, setTyped] = useState("3");
  // The time the window was opened, so every figure agrees.
  const [now] = useState(() => new Date());

  const load = () => {
    setError(null);
    getAdvanceSimulatorAction()
      .then((res) => (res.success ? setData(res.data) : setError(res.error)))
      .catch(() => setError("Couldn't load the tenants. Check your connection and try again."));
  };
  useEffect(load, []);

  const lease = data?.leases.find((l) => l.id === leaseId) ?? null;
  const sim = useMemo(
    () => (data && lease ? simulateAdvance(lease, Number(typed), data.settings, now) : null),
    [data, lease, typed, now],
  );
  const items = useMemo(
    () => ({ NONE: "Choose a tenant", ...Object.fromEntries((data?.leases ?? []).map((l) => [l.id, `${l.shopName}, Unit ${l.unitId}`])) }),
    [data],
  );

  if (error) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-kumo-danger">{error}</p>
        <Button size="sm" variant="secondary" onClick={load}>
          Try again
        </Button>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="flex justify-center py-12">
        <Loader />
      </div>
    );
  }
  if (data.leases.length === 0) {
    return <p className="py-8 text-center text-sm text-kumo-subtle">No tenant has a rented space yet.</p>;
  }

  return (
    <div className="space-y-5">
      <p className="text-sm text-kumo-subtle">
        See what paying rent ahead would do to a tenant. This is only a preview: nothing is saved or sent.
      </p>

      <Select
        label="Tenant"
        value={leaseId || "NONE"}
        items={items}
        onValueChange={(v) => setLeaseId(!v || v === "NONE" ? "" : (v as string))}
        className="w-full"
      >
        {Object.entries(items).map(([id, text]) => (
          <Select.Option key={id} value={id}>
            {text}
          </Select.Option>
        ))}
      </Select>

      {lease && sim && (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Fact label="Monthly rent">{peso(lease.monthlyRent)}</Fact>
            <Fact label="Paid through">
              {formatPHDate(lease.paidThrough)}
              <span className="block text-xs font-normal text-kumo-subtle">
                {sim.aheadNow > 0 ? `${months(sim.aheadNow)} ahead` : STAGE_LABEL[sim.stage]}
              </span>
            </Fact>
            <Fact label="Contract">
              {lease.contractEnd ? `Up to ${formatPHDate(new Date(new Date(lease.contractEnd).getTime() - 86400000))}` : "None"}
              {lease.contractNumber && <span className="block text-xs font-normal text-kumo-subtle">{lease.contractNumber}</span>}
            </Fact>
            <Fact label="Open bill">
              {lease.openBill ? peso(lease.openBill.amount) : "None"}
              {lease.openBill && <span className="block text-xs font-normal text-kumo-subtle">{lease.openBill.invoiceNumber}</span>}
            </Fact>
          </dl>

          {lease.advances.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-kumo-default">Advance payments already made</h3>
              <ul className="divide-y divide-kumo-line rounded-lg border border-kumo-line">
                {lease.advances.map((a) => (
                  <li key={a.invoiceNumber} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2.5 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium text-kumo-default">
                        {months(a.months)}, {formatPHDate(a.periodStart)} to {formatPHDate(new Date(new Date(a.periodEnd).getTime() - 86400000))}
                      </p>
                      <p className="text-kumo-subtle wrap-anywhere">
                        {a.invoiceNumber}, {a.byTenant ? "paid online by the tenant" : a.method ? `recorded by staff, ${a.method}` : "recorded by staff"}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-semibold tabular-nums text-kumo-default">{peso(a.amount)}</p>
                      <p className="text-kumo-subtle">{advanceState(a)}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="space-y-3 rounded-xl border border-kumo-line p-4">
            <h3 className="text-sm font-semibold text-kumo-default">If they pay ahead</h3>
            <div className="flex flex-wrap items-end gap-3">
              <Input
                label="Months to pay"
                type="number"
                min={1}
                max={MAX_MONTHS}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                className="w-40"
              />
              <div role="group" aria-label="Quick choices" className="flex gap-1">
                {QUICK.map((n) => (
                  <Button key={n} size="sm" variant={Number(typed) === n ? "primary" : "secondary"} aria-pressed={Number(typed) === n} onClick={() => setTyped(String(n))}>
                    {n}
                  </Button>
                ))}
              </div>
            </div>

            {sim.blocked && <Banner variant="error" description={sim.blocked} />}

            {sim.valid && (
              <>
                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <Fact label="Amount to receive">
                    {peso(sim.amount)}
                    {lease.openBill && sim.extraMonths >= 0 && (
                      <span className="block text-xs font-normal text-kumo-subtle">
                        Open bill {peso(sim.openAmount)}
                        {sim.extraMonths > 0 ? `, plus ${months(sim.extraMonths)} ${peso(sim.extraAmount)}` : ""}
                      </span>
                    )}
                  </Fact>
                  <Fact label="New paid-through date">
                    {formatPHDate(sim.newPaidThrough)}
                    <span className="block text-xs font-normal text-kumo-subtle">{months(sim.aheadAfter)} ahead of today</span>
                  </Fact>
                  <Fact label="Next rent bill">
                    {formatPHDate(sim.nextBillOn)}
                    <span className="block text-xs font-normal text-kumo-subtle">{data.settings.billDaysBefore} days before it is due</span>
                  </Fact>
                </dl>

                <div>
                  <p className="mb-1 text-sm font-medium text-kumo-default">
                    It covers {formatPHDate(sim.coversFrom)} to {formatPHDate(sim.coversTo)}
                  </p>
                  <ol className="divide-y divide-kumo-line rounded-lg border border-kumo-line text-sm">
                    {sim.rows.slice(0, SHOWN_ROWS).map((r) => (
                      <li key={r.index} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                        <span className="text-kumo-default">
                          Month {r.index}: {formatPHDate(r.from)} to {formatPHDate(r.to)}
                        </span>
                        <span className="text-kumo-subtle">{r.note ?? peso(lease.monthlyRent)}</span>
                      </li>
                    ))}
                    {sim.rows.length > SHOWN_ROWS && (
                      <li className="px-3 py-2 text-kumo-subtle">and {sim.rows.length - SHOWN_ROWS} more months</li>
                    )}
                  </ol>
                </div>

                <p className="text-sm text-kumo-subtle">
                  {sim.online.blocker
                    ? `Online, the tenant can't pay ahead right now: ${sim.online.blocker}`
                    : `Online, the tenant can pay ${sim.online.choices.join(", ")} month${sim.online.choices.length === 1 && sim.online.choices[0] === 1 ? "" : "s"} ahead. Staff can record up to ${MAX_MONTHS}.`}
                </p>
              </>
            )}

            <p>
              <Link href={`/admindashboard/tenant-monitoring?tenant=${lease.tenantId}`} className="text-sm font-medium text-kumo-link hover:underline">
                Open this tenant in Tenant Monitoring
              </Link>
            </p>
          </section>
        </>
      )}
    </div>
  );
}

/** The top bar button. Hidden from staff who can't open Tenant Monitoring. */
export function AdvanceSimulatorButton() {
  const [allowed, setAllowed] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    getMyStaffAccessAction().then((a) => alive && setAllowed(!!a && canOpen(a, "/admindashboard/tenant-monitoring")));
    return () => {
      alive = false;
    };
  }, []);

  if (!allowed) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Advance payment simulator"
        aria-label="Advance payment simulator"
        className="group flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-kumo-line bg-kumo-recessed p-2.5 text-kumo-subtle transition-all hover:bg-kumo-base hover:text-primary hover:shadow-xs active:scale-95"
      >
        <Calculator size={18} className="transition-transform group-hover:scale-110" />
        <span className="hidden text-sm font-medium lg:inline">Simulator</span>
      </button>
      {/* Opened fresh each time, so the figures are never old. */}
      <AdminDialog open={open} onClose={() => setOpen(false)} size="lg" title="Advance payment simulator" description="Preview only">
        {open && <Simulator />}
      </AdminDialog>
    </>
  );
}
