"use client";

import { Button, Loader } from "@cloudflare/kumo";
import { DownloadSimple } from "@phosphor-icons/react";
import { AdminDialog } from "@/components/admin/page-kit";
import { BillHistory } from "@/components/admin/bill-controls";
import { FullImage } from "@/components/admin/media";
import { StatusText } from "@/components/leasing/shared";
import { getPaymentDetailsAction, type PaymentDetails, type PaymentRecord } from "@/app/actions/payment-schedule";
import { peso } from "@/lib/leasing";
import { formatPHDate } from "@/lib/ph-date";
import { useServerData } from "@/lib/use-server-page";

type Picture = { url: string; title: string };

/** Every receipt picture kept for this bill, the current one first. */
function picturesOf(row: PaymentRecord, log: PaymentDetails["log"]) {
  const pictures: Picture[] = [];
  const add = (url: string | null, title: string) => {
    if (url && !pictures.some((p) => p.url === url)) pictures.push({ url, title });
  };
  add(row.slipUrl, row.state === "VERIFYING" ? "Proof waiting to be checked" : "Proof of payment");
  for (const entry of log) {
    const kind =
      entry.action === "SLIP_REJECTED" ? "Rejected proof" : entry.action === "VOIDED" ? "Proof of a voided payment" : "Proof of payment";
    add(entry.slipUrl, `${kind}, ${formatPHDate(entry.createdAt)}`);
  }
  return pictures;
}

/** Payment history → View details: one bill, its receipt pictures and what happened to it. */
export function PaymentDetailsDialog({
  row,
  statusLabel,
  statusTone,
  downloading,
  onDownload,
  onClose,
}: {
  row: PaymentRecord;
  statusLabel: string;
  statusTone: string;
  downloading: boolean;
  onDownload: () => void;
  onClose: () => void;
}) {
  const { data, error, loading, reload } = useServerData(row.id, getPaymentDetailsAction);
  const pictures = picturesOf(row, data?.log ?? []);

  const facts: [string, React.ReactNode][] = [
    ["Shop", row.shopName || "New shop"],
    ["Unit", row.unitId || "No unit"],
    ["Billing month", row.month],
    ["Amount", peso(row.amount)],
    ["Status", <StatusText key="status" status={statusTone} label={statusLabel} />],
    ["Due date", formatPHDate(row.dueDate)],
    ["Date paid", row.paidAt ? formatPHDate(row.paidAt) : "Not paid yet"],
    ["Method", row.method || (row.paidAt ? "Not recorded" : "Not paid yet")],
    ["Reference", row.referenceNo || "None"],
    ["Accepted by", row.acceptedBy || (row.paidAt ? "Not recorded" : "Not accepted yet")],
  ];
  if (data?.periodStart && data.periodEnd) {
    facts.push(["Rent period", `${formatPHDate(data.periodStart)} to ${formatPHDate(data.periodEnd)}`]);
  }

  return (
    <AdminDialog
      open
      onClose={onClose}
      size="lg"
      title="Payment details"
      description={row.invoiceNumber}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          {row.state === "PAID" && (
            <Button variant="primary" icon={<DownloadSimple />} loading={downloading} onClick={onDownload}>
              Download receipt
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-6">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-sm text-kumo-subtle">{label}</dt>
              <dd className="text-sm font-medium text-kumo-default wrap-anywhere">{value}</dd>
            </div>
          ))}
        </dl>

        {data && data.lines.length > 0 && (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-kumo-default">What the bill is for</h3>
            <ul className="divide-y divide-kumo-line rounded-lg border border-kumo-line">
              {data.lines.map((line, index) => (
                <li key={index} className="flex items-start justify-between gap-4 p-3 text-sm">
                  <span className="min-w-0 text-kumo-default wrap-anywhere">
                    {line.description}
                    {line.quantity > 1 && <span className="text-kumo-subtle"> x {line.quantity}</span>}
                  </span>
                  <span className="shrink-0 font-medium tabular-nums text-kumo-default">{peso(line.amount)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {error && (
          <div role="alert" className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-kumo-danger">{error}</p>
            <Button size="sm" variant="secondary" onClick={reload}>
              Try again
            </Button>
          </div>
        )}

        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-kumo-default">Receipt pictures</h3>
          {pictures.map((picture) => (
            <div key={picture.url} className="space-y-1">
              <p className="text-sm text-kumo-subtle">{picture.title}</p>
              <FullImage url={picture.url} alt={`${picture.title} for ${row.invoiceNumber}`} />
            </div>
          ))}
          {!data && loading ? (
            <div className="flex justify-center py-6">
              <Loader />
            </div>
          ) : (
            data && pictures.length === 0 && <p className="text-sm text-kumo-subtle">No picture was sent for this bill.</p>
          )}
        </section>

        {data && data.log.length > 0 && (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-kumo-default">History</h3>
            <BillHistory entries={data.log} />
          </section>
        )}
      </div>
    </AdminDialog>
  );
}
