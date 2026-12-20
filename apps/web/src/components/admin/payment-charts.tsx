"use client";

/** Payments page charts: money received by month, this month's bills, and who owes the most. */
import { useEffect, useRef } from "react";
import { Button, Loader } from "@cloudflare/kumo";
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { getPaymentChartsAction, type PaymentCharts as Charts } from "@/app/actions/payment-schedule";
import { BRAND, Bars, STATUS_COLOR } from "@/components/admin/dashboard-analytics";
import { EmptyNote, Panel } from "@/components/admin/page-kit";
import { peso } from "@/lib/leasing";
import { useServerData } from "@/lib/use-server-page";

const STATUS_LABEL: Record<Charts["status"][number]["key"], string> = {
  PAID: "Paid",
  VERIFYING: "Proof to check",
  DUE: "Not due yet",
  OVERDUE: "Overdue",
};

const many = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const monthName = (ym: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-PH", { ...options, timeZone: "UTC" });
/** Short figures for the axis and above each bar, e.g. "₱66K". */
const short = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", notation: "compact", maximumFractionDigits: 1 });

export function PaymentChartsView({ data }: { data: Charts }) {
  const received = data.months.reduce((sum, m) => sum + m.amount, 0);
  const bills = data.status.reduce((sum, s) => sum + s.count, 0);
  const billed = data.status.reduce((sum, s) => sum + s.amount, 0);
  const bars = data.months.map((m) => ({
    ...m,
    label: monthName(m.month, { month: "short" }),
    full: monthName(m.month, { month: "long", year: "numeric" }),
  }));

  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <Panel className="lg:col-span-2" title="Money collected by month" description={`${peso(received)} in the last 6 months`}>
        {received === 0 ? (
          <EmptyNote title="No payments in the last 6 months" />
        ) : (
          <>
            <div className="h-[260px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={bars} margin={{ top: 24, right: 10, left: 0, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="#94a3b8" strokeOpacity={0.25} />
                  <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: "#94a3b8" }} dy={8} />
                  <YAxis axisLine={false} tickLine={false} width={60} tick={{ fontSize: 12, fill: "#94a3b8" }} tickFormatter={(v) => short.format(Number(v))} />
                  <Tooltip
                    cursor={{ fill: "#94a3b8", fillOpacity: 0.12 }}
                    formatter={(value: any, _: any, item: any) => [`${peso(Number(value || 0))} in ${many(item?.payload?.count ?? 0, "payment")}`, "Collected"]}
                    labelFormatter={(_: any, items: any) => items?.[0]?.payload?.full ?? ""}
                    contentStyle={{ borderRadius: 8, border: "1px solid #e2e8f0", color: "#0f172a", fontSize: 12 }}
                  />
                  <Bar dataKey="amount" fill={BRAND} radius={[4, 4, 0, 0]} maxBarSize={44}>
                    <LabelList
                      dataKey="amount"
                      position="top"
                      formatter={(v: any) => (Number(v) ? short.format(Number(v)) : "")}
                      style={{ fontSize: 12, fill: "#94a3b8" }}
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <table className="sr-only">
              <caption>Money collected by month</caption>
              <tbody>
                {bars.map((m) => (
                  <tr key={m.month}>
                    <th scope="row">{m.full}</th>
                    <td>{peso(m.amount)}</td>
                    <td>{many(m.count, "payment")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </Panel>

      <Panel title="Bills due this month" description={bills ? `${peso(billed)} in ${many(bills, "bill")}` : undefined}>
        {bills === 0 ? (
          <EmptyNote title="No bills fall due this month" />
        ) : (
          <Bars
            rows={data.status.map((s) => ({
              key: s.key,
              label: `${STATUS_LABEL[s.key]} (${s.count})`,
              value: s.amount,
              text: peso(s.amount),
              color: STATUS_COLOR[s.key],
            }))}
          />
        )}
      </Panel>

      <Panel title="Shops that owe the most" description="All unpaid bills, from any month">
        {data.owing.length === 0 ? (
          <EmptyNote title="No unpaid bills">Every bill is paid.</EmptyNote>
        ) : (
          <Bars
            rows={data.owing.map((o) => ({
              key: o.shopName,
              label: `${o.shopName}${o.units ? `, Unit ${o.units}` : ""} (${many(o.count, "bill")}${o.overdue ? `, ${o.overdue} overdue` : ""})`,
              value: o.amount,
              text: peso(o.amount),
            }))}
          />
        )}
      </Panel>
    </div>
  );
}

export function PaymentCharts({ version }: { version: number }) {
  const { data, error, loading, reload } = useServerData(null, getPaymentChartsAction, null, { live: true });
  // A payment was recorded, approved or rejected on this page.
  const seen = useRef(version);
  useEffect(() => {
    if (seen.current === version) return;
    seen.current = version;
    void reload();
  }, [version, reload]);

  if (data) return <PaymentChartsView data={data} />;
  if (error) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-kumo-danger">{error}</p>
        <Button size="sm" variant="secondary" onClick={reload}>
          Try again
        </Button>
      </div>
    );
  }
  return loading ? (
    <div className="flex justify-center py-16">
      <Loader />
    </div>
  ) : null;
}
