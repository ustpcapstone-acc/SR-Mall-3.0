"use client";

/**
 * Dashboard analytics, under Revenue: money received, bill status, payment
 * methods, units by floor and what came in, all for one chosen period.
 */
import { useState } from "react";
import Link from "next/link";
import { Button, Loader, Select, cn } from "@cloudflare/kumo";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { getDashboardAnalyticsAction, type AnalyticsPayment, type DashboardAnalyticsData } from "@/app/actions/dashboard-analytics";
import { AdminDialog, EmptyNote, Panel } from "@/components/admin/page-kit";
import { PERIODS, type Period } from "@/lib/dashboard-analytics";
import { formatPHDate } from "@/lib/ph-date";
import { useServerData } from "@/lib/use-server-page";

/** The mall red, as on the Revenue chart. */
export const BRAND = "#BE1E2D";

const pesoFull = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", maximumFractionDigits: 0 });
const peso = (n: number) => pesoFull.format(n);
const many = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Status colours are only used for payment status. */
export const STATUS_COLOR: Record<DashboardAnalyticsData["status"][number]["key"], string> = {
  PAID: "bg-kumo-success",
  // Not good or bad yet: the same grey as "Billed" on the Revenue chart.
  VERIFYING: "bg-[#94a3b8]",
  DUE: "bg-kumo-warning",
  OVERDUE: "bg-kumo-danger",
};

/** Named rows, each with its figure and a bar of its share of the largest. */
export function Bars({ rows }: { rows: { key: string; label: string; value: number; text: string; color?: string; max?: number }[] }) {
  const largest = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 text-kumo-default wrap-anywhere">{r.label}</span>
            <span className="shrink-0 font-semibold tabular-nums text-kumo-default">{r.text}</span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-kumo-recessed" aria-hidden>
            <div
              className={cn("h-full rounded-full", r.color)}
              style={{ width: `${(r.value / (r.max ?? largest)) * 100}%`, background: r.color ? undefined : BRAND }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

function PaymentList({ payments }: { payments: AnalyticsPayment[] }) {
  return (
    <ul className="divide-y divide-kumo-line">
      {payments.map((p) => (
        <li key={p.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-kumo-default wrap-anywhere">{p.shopName}</p>
            <p className="text-sm text-kumo-subtle wrap-anywhere">
              {p.unitId ? `Unit ${p.unitId}, ` : ""}
              {p.invoiceNumber}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-sm font-semibold tabular-nums text-kumo-default">{peso(p.amount)}</p>
            <p className="text-sm text-kumo-subtle">
              {formatPHDate(p.paidAt)}, {p.method}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** One small count with a bar for each part of the period. */
function Activity({ item, bars }: { item: DashboardAnalyticsData["activity"][number]; bars: DashboardAnalyticsData["bars"] }) {
  const largest = Math.max(...item.values, 1);
  const detail = item.values.map((v, i) => `${bars[i]?.full}: ${v}`).join(". ");
  return (
    <Panel title={item.label}>
      <p className="text-3xl font-semibold tabular-nums text-kumo-default">{item.total}</p>
      {item.values.length > 1 && (
        <div role="img" aria-label={`${item.label}. ${detail}`} className="mt-3 flex h-14 items-end gap-0.5 border-b border-kumo-line">
          {item.values.map((v, i) => (
            <div key={i} title={`${bars[i]?.full}: ${v}`} className="flex h-full flex-1 items-end justify-center">
              <div className="w-3/4 max-w-6 rounded-t" style={{ height: `${(v / largest) * 100}%`, background: BRAND }} />
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

export function DashboardAnalytics() {
  const [period, setPeriod] = useState<Period>("month");
  const { data, error, loading, reload } = useServerData(period, getDashboardAnalyticsAction, null, { live: true });
  /** The bar whose payments are open; "all" for the whole period. */
  const [open, setOpen] = useState<number | "all" | null>(null);

  const due = data?.status.reduce((sum, s) => sum + s.amount, 0) ?? 0;
  const dueCount = data?.status.reduce((sum, s) => sum + s.count, 0) ?? 0;
  const listed = !data || open === null ? [] : open === "all" ? data.payments : data.payments.filter((p) => p.bucket === open);

  return (
    <section aria-labelledby="analytics-heading" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="analytics-heading" className="font-display text-xl font-semibold tracking-tight text-kumo-default">
            Analytics
          </h2>
          <p className="text-sm text-kumo-subtle">{data ? `Showing ${data.label}.` : "Choose a period."}</p>
        </div>
        <Select
          aria-label="Period"
          value={period}
          items={PERIODS}
          onValueChange={(v) => {
            setOpen(null);
            setPeriod((v as Period) || "month");
          }}
          className="min-w-40"
        >
          {Object.entries(PERIODS).map(([key, text]) => (
            <Select.Option key={key} value={key}>
              {text}
            </Select.Option>
          ))}
        </Select>
      </div>

      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-kumo-danger">{error}</p>
          <Button size="sm" variant="secondary" onClick={reload}>
            Try again
          </Button>
        </div>
      )}

      {!data ? (
        loading && (
          <div className="flex justify-center py-16">
            <Loader />
          </div>
        )
      ) : (
        <div aria-busy={loading} className={cn("space-y-6", data.period !== period && "pointer-events-none opacity-60")}>
          <div className="grid items-start gap-6 lg:grid-cols-3">
            <Panel
              className="lg:col-span-2"
              title="Money received"
              description={`${peso(data.received.amount)} in ${many(data.received.count, "payment")}`}
              actions={
                data.period !== "today" && data.received.count > 0 ? (
                  <button type="button" onClick={() => setOpen("all")} className="text-sm font-medium text-kumo-link hover:underline">
                    See payments
                  </button>
                ) : undefined
              }
            >
              {data.received.count === 0 ? (
                <EmptyNote title="No payments in this period" />
              ) : data.period === "today" ? (
                <PaymentList payments={data.payments} />
              ) : (
                <div className="h-[260px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.bars.map((b, index) => ({ ...b, index }))} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#94a3b8" strokeOpacity={0.25} />
                      <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: "#94a3b8" }} dy={8} />
                      <YAxis axisLine={false} tickLine={false} width={76} tick={{ fontSize: 12, fill: "#94a3b8" }} tickFormatter={(v) => peso(Number(v))} />
                      <Tooltip
                        cursor={{ fill: "#94a3b8", fillOpacity: 0.12 }}
                        formatter={(value: any) => [peso(Number(value || 0)), "Received"]}
                        labelFormatter={(_: any, items: any) => items?.[0]?.payload?.full ?? ""}
                        contentStyle={{ borderRadius: 8, border: "1px solid #e2e8f0", color: "#0f172a", fontSize: 12 }}
                      />
                      <Bar
                        dataKey="amount"
                        fill={BRAND}
                        radius={[4, 4, 0, 0]}
                        maxBarSize={44}
                        cursor="pointer"
                        onClick={(bar: any) => {
                          const index = bar?.payload?.index ?? bar?.index;
                          if (typeof index === "number" && data.bars[index]?.count) setOpen(index);
                        }}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Panel>

            <Panel
              title="Bills by status"
              description={`${peso(due)} due in this period${data.noBill ? `, including ${many(data.noBill, "rent")} with no bill yet` : ""}`}
            >
              {dueCount === 0 ? (
                <EmptyNote title="Nothing falls due in this period" />
              ) : (
                <Bars
                  rows={data.status.map((s) => ({
                    key: s.key,
                    label: `${s.label} (${s.count})`,
                    value: s.amount,
                    text: peso(s.amount),
                    color: STATUS_COLOR[s.key],
                  }))}
                />
              )}
            </Panel>
          </div>

          <div className="grid items-start gap-6 lg:grid-cols-2">
            <Panel title="How tenants paid" description="Money received, by payment method">
              {data.methods.length === 0 ? (
                <EmptyNote title="No payments in this period" />
              ) : (
                <Bars
                  rows={data.methods.map((m) => ({ key: m.label, label: `${m.label} (${m.count})`, value: m.amount, text: peso(m.amount) }))}
                />
              )}
            </Panel>
            <Panel title="Units by floor" description="Occupied units today. The period does not change this.">
              {data.floors.length === 0 ? (
                <EmptyNote title="No units have been set up yet" />
              ) : (
                <Bars
                  rows={data.floors.map((f) => ({ key: f.id, label: f.name, value: f.occupied, max: f.total, text: `${f.occupied} of ${f.total}` }))}
                />
              )}
            </Panel>
          </div>

          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            {data.activity.map((item) => (
              <Activity key={item.key} item={item} bars={data.bars} />
            ))}
          </div>
        </div>
      )}

      <AdminDialog
        open={open !== null && !!data}
        onClose={() => setOpen(null)}
        size="lg"
        title="Payments received"
        description={data ? (open === "all" || open === null ? data.label : data.bars[open]?.full) : undefined}
      >
        <PaymentList payments={listed} />
        {data?.canOpenMonitoring && (
          <p className="mt-3">
            <Link href="/admindashboard/tenant-monitoring?tab=history" className="text-sm font-medium text-kumo-link hover:underline">
              Open payment history in Tenant Monitoring
            </Link>
          </p>
        )}
      </AdminDialog>
    </section>
  );
}
