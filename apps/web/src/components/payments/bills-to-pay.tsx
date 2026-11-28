"use client";

import { useState } from "react";
import { Button } from "@cloudflare/kumo";
import { PayBillDialog } from "@/components/payments/pay-bill-dialog";
import type { BillToPay } from "@/app/actions/workspace";
import { peso } from "@/lib/leasing";
import { formatPHDate } from "@/lib/ph-date";

/**
 * Unpaid bills with the two ways to settle them: pay at the mall office, or pay
 * online and send a picture of the proof for the office to check.
 */
export function BillsToPay({ bills, onSubmitted }: { bills: BillToPay[]; onSubmitted: () => void }) {
  const [paying, setPaying] = useState<BillToPay | null>(null);
  const toPay = bills.filter((b) => !b.checking).reduce((sum, b) => sum + b.amount, 0);

  return (
    <section className="space-y-3" aria-labelledby="bills-heading">
      <div>
        <h2 id="bills-heading" className="text-lg font-semibold text-kumo-default">
          Bills to pay
        </h2>
        <p className="text-sm text-kumo-subtle">
          {toPay > 0 ? `${peso(toPay)} to pay. ` : ""}Pay at the SR Mall management office, or pay online and upload a
          picture of your proof of payment here.
        </p>
      </div>
      <ul className="divide-y divide-kumo-line rounded-xl border border-kumo-line bg-kumo-base">
        {bills.map((b) => (
          <li key={b.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-kumo-default">{b.description}</p>
              <p className="text-sm text-kumo-subtle">
                {b.invoiceNumber}
                {b.unitId ? `, Unit ${b.unitId}` : ""}.{" "}
                <span className={b.overdue && !b.checking ? "font-medium text-kumo-danger" : undefined}>
                  {b.overdue ? "Overdue since" : "Due"} {formatPHDate(b.dueDate)}
                </span>
              </p>
              {b.officeNote && <p className="mt-1 text-sm font-medium text-kumo-danger wrap-anywhere">{b.officeNote}</p>}
            </div>
            <div className="flex items-center justify-between gap-4 sm:justify-end">
              <span className="text-base font-semibold text-kumo-default">{peso(b.amount)}</span>
              {b.checking ? (
                <span className="text-sm font-medium text-kumo-warning">Proof sent, being checked</span>
              ) : (
                <Button variant="primary" onClick={() => setPaying(b)}>
                  {b.officeNote ? "Send proof again" : "Pay bill"}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {paying && (
        <PayBillDialog
          bill={paying}
          onClose={() => setPaying(null)}
          onSent={() => {
            setPaying(null);
            onSubmitted();
          }}
        />
      )}
    </section>
  );
}
