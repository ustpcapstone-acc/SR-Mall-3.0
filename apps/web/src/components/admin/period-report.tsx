"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button, Input, Loader, Select, Table, cn } from "@cloudflare/kumo";
import { DownloadSimple, FilePdf } from "@phosphor-icons/react";
import { EmptyNote, Panel } from "@/components/admin/page-kit";
import { todayPH } from "@/components/leasing/shared";
import { getPeriodReportAction } from "@/app/actions/payment-schedule";
import {
  PERIOD_CHOICES,
  isPaid,
  isPastDue,
  periodCsv,
  periodLabel,
  periodRange,
  periodStatus,
  periodTotals,
  sortPeriodRows,
  type PeriodChoice,
  type PeriodReport,
} from "@/lib/period-report";
import { peso } from "@/lib/leasing";
import { formatPHDate, toPHDateInput } from "@/lib/ph-date";
import { useServerData } from "@/lib/use-server-page";
import { generatePeriodReportPDF } from "@/utils/report-generator";

const SHOW = { all: "Everyone", unpaid: "Not paid", paid: "Paid" } as const;
type Show = keyof typeof SHOW;

function downloadSpreadsheet(report: PeriodReport) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([periodCsv(report)], { type: "text/csv;charset=utf-8" }));
  link.download = `SR-Due-${report.from}-to-${report.to}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

function Choice<K extends string>({
  label,
  value,
  items,
  onChange,
}: {
  label: string;
  value: K;
  items: Record<K, string>;
  onChange: (value: K) => void;
}) {
  return (
    <Select label={label} value={value} items={items} onValueChange={(v) => v && onChange(v as K)} className="w-52">
      {(Object.keys(items) as K[]).map((key) => (
        <Select.Option key={key} value={key}>
          {items[key]}
        </Select.Option>
      ))}
    </Select>
  );
}

/** Who paid and who didn't, for the rent and bills due between two days. */
export function PeriodReportPanel({
  version,
}: {
  /** Changes when the bills on the page were reloaded, so the report follows. */
  version: unknown;
}) {
  const [choice, setChoice] = useState<PeriodChoice>("month");
  const [month, setMonth] = useState(() => todayPH().slice(0, 7));
  const [custom, setCustom] = useState(() => periodRange(todayPH().slice(0, 7), "month"));
  const [show, setShow] = useState<Show>("all");
  const [making, setMaking] = useState(false);
  const range = choice === "custom" ? custom : periodRange(month, choice);
  const { data, error, loading, reload } = useServerData(range, getPeriodReportAction);

  const seen = useRef(version);
  useEffect(() => {
    if (seen.current === version) return;
    seen.current = version;
    void reload();
  }, [version, reload]);

  // Only offer the report that matches the chosen dates.
  const report = data && data.from === range.from && data.to === range.to ? data : null;
  const totals = report ? periodTotals(report.rows) : null;
  const rows = report
    ? sortPeriodRows(report.rows).filter((r) => show === "all" || (show === "paid" ? isPaid(r) : !isPaid(r)))
    : [];

  const downloadPdf = async () => {
    if (!report) return;
    setMaking(true);
    try {
      await generatePeriodReportPDF(report);
    } catch (e) {
      console.error("Period report error:", e);
      toast.error("Couldn't create the PDF.");
    } finally {
      setMaking(false);
    }
  };

  return (
    <Panel
      flush
      title="Collection report by due date"
      description="Who has paid and who hasn't, for rent and bills due between two dates"
      actions={
        <>
          <Button variant="secondary" icon={<FilePdf />} loading={making} disabled={!report || loading} onClick={downloadPdf}>
            Download PDF
          </Button>
          <Button
            variant="secondary"
            icon={<DownloadSimple />}
            disabled={!report || loading}
            onClick={() => report && downloadSpreadsheet(report)}
          >
            Download spreadsheet
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap items-end gap-3 border-b border-kumo-line p-4 sm:px-5">
        <Choice
          label="Due dates"
          value={choice}
          items={PERIOD_CHOICES}
          onChange={(next) => {
            // Custom starts from the dates on screen.
            if (next === "custom") setCustom(range);
            setChoice(next);
          }}
        />
        {choice === "custom" ? (
          <>
            <Input
              label="From"
              type="date"
              value={custom.from}
              onChange={(e) => e.target.value && setCustom((c) => ({ ...c, from: e.target.value }))}
              className="w-44"
            />
            <Input
              label="To"
              type="date"
              value={custom.to}
              min={custom.from}
              onChange={(e) => e.target.value && setCustom((c) => ({ ...c, to: e.target.value }))}
              className="w-44"
            />
          </>
        ) : (
          <Input label="Month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="w-44" />
        )}
        <Choice label="Show" value={show} items={SHOW} onChange={setShow} />
      </div>

      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
          <p className="text-sm text-kumo-danger">{error}</p>
          <Button size="sm" variant="secondary" onClick={reload}>
            Try again
          </Button>
        </div>
      )}

      {!report || !totals ? (
        !error && (
          <div className="flex justify-center py-16">
            <Loader />
          </div>
        )
      ) : (
        <div aria-busy={loading} className={cn(loading && "opacity-60")}>
          <p className="px-4 pt-4 text-sm text-kumo-default sm:px-5">Due {periodLabel(report)}</p>
          <dl className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-3 sm:px-5">
            {[
              { label: "Total due", ...totals.due, tone: "text-kumo-default", extra: "" },
              { label: "Paid", ...totals.paid, tone: "text-kumo-success", extra: "" },
              {
                label: "Not paid",
                ...totals.unpaid,
                tone: totals.unpaid.count ? "text-kumo-danger" : "text-kumo-default",
                extra: totals.pastDue.count ? `, ${totals.pastDue.count} past due` : "",
              },
            ].map((t) => (
              <div key={t.label} className="rounded-lg border border-kumo-line p-3">
                <dt className="text-sm text-kumo-subtle">{t.label}</dt>
                <dd className={cn("mt-1 text-lg font-semibold tabular-nums", t.tone)}>{peso(t.amount)}</dd>
                <dd className="text-xs text-kumo-subtle">
                  {t.count} bill{t.count === 1 ? "" : "s"}
                  {t.extra}
                </dd>
              </div>
            ))}
          </dl>

          {rows.length === 0 ? (
            <div className="border-t border-kumo-line">
              <EmptyNote
                title={report.rows.length === 0 ? "Nothing due in these dates" : show === "paid" ? "No payments yet" : "Everyone has paid"}
              >
                {report.rows.length === 0 ? "Try the whole month or other dates." : `Due ${periodLabel(report)}.`}
              </EmptyNote>
            </div>
          ) : (
            <div className="overflow-x-auto border-t border-kumo-line">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.Head>Shop</Table.Head>
                    <Table.Head>For</Table.Head>
                    <Table.Head>Due date</Table.Head>
                    <Table.Head>Status</Table.Head>
                    <Table.Head className="text-right">Amount</Table.Head>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {rows.map((r) => (
                    <Table.Row key={r.id}>
                      <Table.Cell>
                        <p className="text-sm font-medium text-kumo-default">{r.shopName}</p>
                        <p className="text-sm text-kumo-subtle">{r.unitId ? `Unit ${r.unitId}` : "No unit"}</p>
                      </Table.Cell>
                      <Table.Cell className="whitespace-nowrap">
                        <p className="text-sm text-kumo-default">{r.rent ? "Rent" : "Other charges"}</p>
                        {r.invoiceNumber && <p className="text-sm text-kumo-subtle">{r.invoiceNumber}</p>}
                      </Table.Cell>
                      <Table.Cell className="whitespace-nowrap text-sm text-kumo-default">{formatPHDate(r.dueDate)}</Table.Cell>
                      <Table.Cell
                        className={cn(
                          "min-w-48 text-sm",
                          isPaid(r) ? "text-kumo-success" : isPastDue(r) ? "font-medium text-kumo-danger" : "text-kumo-default",
                        )}
                      >
                        {periodStatus(r)}
                      </Table.Cell>
                      <Table.Cell className="whitespace-nowrap text-right text-sm font-medium tabular-nums text-kumo-default">
                        {peso(r.amount)}
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>
          )}

          {report.notDue.length > 0 && (
            <div className="border-t border-kumo-line p-4 sm:px-5">
              <h3 className="text-sm font-semibold text-kumo-default">No rent due in these dates</h3>
              <ul className="mt-2 space-y-1.5">
                {report.notDue.map((n) => {
                  // Paid through a day that has passed: that rent is still owed.
                  const date = formatPHDate(n.paidThrough);
                  const late = toPHDateInput(n.paidThrough) < todayPH();
                  return (
                    <li key={n.id} className="text-sm text-kumo-subtle wrap-anywhere">
                      <span className="text-kumo-default">
                        {n.shopName}, Unit {n.unitId}
                      </span>
                      {late ? (
                        <span className="text-kumo-danger">. Rent due {date} is still not paid.</span>
                      ) : (
                        `. Lease paid through ${date}.`
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}
