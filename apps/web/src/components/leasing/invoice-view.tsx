"use client";

import { useState } from "react";
import { Button, Loader, cn } from "@cloudflare/kumo";
import { Eye } from "@phosphor-icons/react";
import { AdminDialog } from "@/components/admin/page-kit";
import { InvoiceButton } from "@/components/leasing/shared";
import { getEInvoiceAction, type EInvoice } from "@/app/actions/leasing";
import { addDays, peso } from "@/lib/leasing";
import { formatPHDate } from "@/lib/ph-date";
import { useServerData } from "@/lib/use-server-page";

const STATUS: Record<EInvoice["status"], { label: string; tone: string }> = {
  PAID: { label: "Paid", tone: "text-kumo-success" },
  DUE: { label: "Due", tone: "text-kumo-warning" },
  OVERDUE: { label: "Overdue", tone: "text-kumo-danger" },
  VOID: { label: "Void", tone: "text-kumo-subtle" },
};

/** Opens an e-invoice on screen, laid out to be read on a phone. The PDF stays one press away. */
export function ViewInvoiceButton({ invoiceId, className }: { invoiceId: string; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" icon={<Eye />} className={className} onClick={() => setOpen(true)}>
        View
      </Button>
      {open && <InvoiceDialog invoiceId={invoiceId} onClose={() => setOpen(false)} />}
    </>
  );
}

function InvoiceDialog({ invoiceId, onClose }: { invoiceId: string; onClose: () => void }) {
  const { data: inv, error, reload } = useServerData(invoiceId, getEInvoiceAction);
  return (
    <AdminDialog
      open
      onClose={onClose}
      title="E-invoice"
      description={inv?.invoiceNumber}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <InvoiceButton invoiceId={invoiceId} label="Download PDF" size="base" />
        </>
      }
    >
      {inv ? (
        <InvoiceBody inv={inv} />
      ) : error ? (
        <div role="alert" className="space-y-3">
          <p className="text-sm text-kumo-danger">{error}</p>
          <Button size="sm" variant="secondary" onClick={reload}>
            Try again
          </Button>
        </div>
      ) : (
        <div className="flex justify-center py-12">
          <Loader />
        </div>
      )}
    </AdminDialog>
  );
}

function InvoiceBody({ inv }: { inv: EInvoice }) {
  const status = STATUS[inv.status];
  const facts: [string, string | null][] = [
    ["Space", inv.unitId ? `Unit ${inv.unitId}${inv.floor ? `, ${inv.floor}` : ""}` : null],
    ["Billing period", inv.periodStart && inv.periodEnd ? `${formatPHDate(inv.periodStart)} to ${formatPHDate(addDays(inv.periodEnd, -1))}` : null],
    ["Issued", formatPHDate(inv.issuedAt)],
    inv.paidAt ? ["Paid on", formatPHDate(inv.paidAt)] : ["Due", formatPHDate(inv.dueDate)],
    ["Method", inv.paymentMethod],
    ["Reference", inv.referenceNo],
  ];
  const billed = [inv.billedTo.companyName || inv.billedTo.shopName, inv.billedTo.companyName ? inv.billedTo.shopName : null, inv.billedTo.contact, inv.billedTo.email, inv.billedTo.address].filter(
    Boolean,
  ) as string[];

  return (
    <div className="space-y-5">
      <div className="rounded-lg bg-kumo-recessed p-4 text-center">
        <p className={cn("text-sm font-semibold", status.tone)}>{status.label}</p>
        <p className="mt-1 text-3xl font-semibold tabular-nums text-kumo-default wrap-anywhere">{peso(inv.total)}</p>
      </div>

      <dl className="divide-y divide-kumo-line">
        {facts
          .filter((f): f is [string, string] => Boolean(f[1]))
          .map(([label, value]) => (
            <div key={label} className="flex items-start justify-between gap-4 py-2">
              <dt className="shrink-0 text-sm text-kumo-subtle">{label}</dt>
              <dd className="min-w-0 text-right text-sm font-medium text-kumo-default wrap-anywhere">{value}</dd>
            </div>
          ))}
      </dl>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold text-kumo-default">Charges</h3>
        <ul className="divide-y divide-kumo-line rounded-lg border border-kumo-line">
          {inv.lines.map((line, index) => (
            <li key={index} className="p-3">
              <p className="text-sm text-kumo-default wrap-anywhere">{line.description}</p>
              <p className="mt-1 flex justify-between gap-3 text-sm">
                <span className="text-kumo-subtle">
                  {line.quantity} x {peso(line.unitPrice)}
                </span>
                <span className="font-medium tabular-nums text-kumo-default">{peso(line.amount)}</span>
              </p>
            </li>
          ))}
          <li className="flex justify-between gap-3 p-3 text-sm font-semibold text-kumo-default">
            <span>Total</span>
            <span className="tabular-nums">{peso(inv.total)}</span>
          </li>
        </ul>
      </section>

      <section className="space-y-1">
        <h3 className="text-sm font-semibold text-kumo-default">Billed to</h3>
        {billed.map((line, index) => (
          <p key={index} className="text-sm text-kumo-subtle wrap-anywhere">
            {line}
          </p>
        ))}
      </section>

      <p className="text-xs text-kumo-subtle">
        {inv.status === "PAID" ? "Payment received at the SR Mall management office." : "Pay at the SR Mall management office."} This e-invoice
        was generated by the system.
      </p>
    </div>
  );
}
