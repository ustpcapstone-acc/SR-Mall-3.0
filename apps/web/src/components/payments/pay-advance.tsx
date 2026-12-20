"use client";

import { useState } from "react";
import { Button, cn } from "@cloudflare/kumo";
import { CalendarPlus } from "@phosphor-icons/react";
import { ProofDialog } from "@/components/payments/pay-bill-dialog";
import { payAdvanceAction } from "@/app/actions/advance-payment";
import { addDays, daysUntil, peso } from "@/lib/leasing";
import { formatPHDate } from "@/lib/ph-date";
import { ADVANCE_MONTHS, advanceChoices, advanceQuote } from "@/lib/rent-bills";

type Space = { leaseId: string; unitId: string; monthlyRent: number; paidThrough: string; contractEnd: string | null };

const monthsText = (n: number) => `${n} month${n === 1 ? "" : "s"}`;

/** Pay one space's rent ahead online; disabled while something stands in the way. */
export function PayAdvanceButton({ space, disabled, onSent }: { space: Space; disabled?: boolean; onSent: () => void }) {
  const [open, setOpen] = useState(false);
  // Rent that has reached its due date is no longer "in advance".
  const label = daysUntil(space.paidThrough) <= 0 ? "Pay rent online" : "Pay in advance";

  return (
    <>
      <Button variant="primary" icon={<CalendarPlus />} disabled={disabled} aria-label={`${label}, Unit ${space.unitId}`} onClick={() => setOpen(true)} className="shrink-0 justify-center">
        {label}
      </Button>
      {open && (
        <AdvanceDialog
          space={space}
          title={label}
          onClose={() => setOpen(false)}
          onSent={() => {
            setOpen(false);
            onSent();
          }}
        />
      )}
    </>
  );
}

function AdvanceDialog({ space, title, onClose, onSent }: { space: Space; title: string; onClose: () => void; onSent: () => void }) {
  const lease = { endDate: space.paidThrough, monthlyRent: space.monthlyRent, contractEnd: space.contractEnd };
  const choices = advanceChoices(lease);
  const [months, setMonths] = useState<number>(choices[0]);
  // The button only shows when there is a choice, and `months` is one of them.
  const quote = advanceQuote(lease, months)!;

  return (
    <ProofDialog
      title={title}
      description={`Unit ${space.unitId}, ${peso(space.monthlyRent)} a month`}
      amount={quote.amount}
      submit={(proof) =>
        payAdvanceAction({
          ...proof,
          leaseId: space.leaseId,
          months,
          amount: quote.amount,
          periodStart: quote.periodStart.toISOString(),
          // The window only sends once the terms are ticked.
          acceptedTerms: true,
        })
      }
      onClose={onClose}
      onSent={onSent}
    >
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold text-kumo-default">How many months?</legend>
        <div className="flex flex-wrap gap-2 pt-2">
          {choices.map((n) => (
            <label
              key={n}
              className={cn(
                "cursor-pointer rounded-lg border px-4 py-2 text-sm font-medium text-kumo-default has-focus-visible:ring-2",
                months === n ? "border-kumo-brand ring-1 ring-kumo-brand" : "border-kumo-line hover:bg-kumo-tint",
              )}
            >
              <input type="radio" name="advance-months" className="sr-only" checked={months === n} onChange={() => setMonths(n)} />
              {monthsText(n)}
            </label>
          ))}
        </div>
        {space.contractEnd && choices.length < ADVANCE_MONTHS.length && (
          <p className="text-sm text-kumo-subtle">
            Your contract covers up to {formatPHDate(addDays(space.contractEnd, -1))}. Past that day, rent can be paid one month at a
            time until you have a new contract.
          </p>
        )}
      </fieldset>
      <div className="space-y-3 rounded-lg border border-kumo-line p-4 text-sm" aria-live="polite">
        <dl className="grid gap-3 sm:grid-cols-2">
          <div>
            <dt className="text-kumo-subtle">Rent covered</dt>
            <dd className="font-medium text-kumo-default">
              {formatPHDate(quote.periodStart)} to {formatPHDate(addDays(quote.periodEnd, -1))}
            </dd>
          </div>
          <div>
            <dt className="text-kumo-subtle">Next payment due after approval</dt>
            <dd className="font-medium text-kumo-default">{formatPHDate(quote.periodEnd)}</dd>
          </div>
        </dl>
        <p className="text-kumo-subtle">This pays rent only. Other charges are billed separately.</p>
      </div>
    </ProofDialog>
  );
}
