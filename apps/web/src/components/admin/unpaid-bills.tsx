"use client";

import { useEffect, useState } from "react";
import { Button, Loader, cn } from "@cloudflare/kumo";
import { EmptyNote, PageTabs, Pager, Panel, Person, SearchField } from "@/components/admin/page-kit";
import { getUnpaidBillsAction, type PaymentRecord, type UnpaidFilter } from "@/app/actions/payment-schedule";
import { isAdvanceBill } from "@/lib/rent-bills";
import { peso } from "@/lib/leasing";
import { formatPHDate, toPHDateInput } from "@/lib/ph-date";
import { useDebounced, usePageFor, useServerData } from "@/lib/use-server-page";
import { systemNow } from "@/lib/clock";

export type BillMode = "record" | "approve" | "reject" | "cancel";

const FILTERS: { value: UnpaidFilter; label: string }[] = [
  { value: "ALL", label: "All unpaid" },
  { value: "OVERDUE", label: "Overdue" },
  { value: "UPCOMING", label: "Not yet due" },
  { value: "VERIFYING", label: "Proof sent" },
];

/** Whole Philippine days from the due day to today (negative before it). */
const daysPast = (dueDate: string) =>
  Math.round((Date.parse(toPHDateInput(systemNow())) - Date.parse(toPHDateInput(dueDate))) / 86400000);

const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

function dueText(dueDate: string) {
  const past = daysPast(dueDate);
  if (past > 0) return `${days(past)} late, due ${formatPHDate(dueDate)}`;
  if (past === 0) return "Due today";
  return `Due in ${days(-past)}, ${formatPHDate(dueDate)}`;
}

/** Who owes what, with a line about when. */
export function BillSummary({ bill, detail, late }: { bill: PaymentRecord; detail: string; late?: boolean }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      {isAdvanceBill(bill) && <p className="w-full text-sm font-medium text-kumo-default">{bill.description}</p>}
      <Person
        square
        name={bill.shopName || "New shop"}
        detail={`${bill.unitId ? `Unit ${bill.unitId}, ` : ""}${bill.invoiceNumber}, ${bill.month}`}
        image={bill.logoUrl}
      />
      <div className="ml-auto text-right">
        <p className="text-sm font-semibold tabular-nums text-kumo-default">{peso(bill.amount)}</p>
        <p className={late ? "text-sm font-medium text-kumo-danger" : "text-sm text-kumo-subtle"}>{detail}</p>
      </div>
    </div>
  );
}

/** Every bill still owed, the longest waiting first, with what can be done to it. */
export function UnpaidBills({
  version,
  onAction,
}: {
  /** Changes when a payment was just accepted, so the list reloads. */
  version: number;
  onAction: (mode: BillMode, bill: PaymentRecord) => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<UnpaidFilter>("ALL");
  const search = useDebounced(query.trim());
  const [page, setPage] = usePageFor(search, filter);
  const { data, error, loading, reload } = useServerData({ search, filter, page }, getUnpaidBillsAction, null, { live: true });
  useEffect(() => {
    if (version) void reload();
  }, [version, reload]);

  const rows = data?.rows ?? [];

  return (
    <div id="unpaid-bills" className="scroll-mt-24">
      <Panel flush title="Unpaid bills" description="Every bill still owed, the earliest due date first">
        <div className="space-y-3 border-b border-kumo-line p-4 sm:px-5">
          <PageTabs
            value={filter}
            onValueChange={(v) => setFilter(v as UnpaidFilter)}
            tabs={FILTERS.map((f) => ({ value: f.value, label: data ? `${f.label} (${data.counts[f.value]})` : f.label }))}
          />
          <div className="flex flex-wrap items-center gap-2">
            <SearchField value={query} onChange={setQuery} placeholder="Search shop, unit, invoice or reference" className="sm:w-80" />
            {data && data.total > 0 && (
              <p className="ml-auto text-sm text-kumo-subtle">
                Total of this list: <span className="font-semibold tabular-nums text-kumo-default">{peso(data.amount)}</span>
              </p>
            )}
          </div>
        </div>

        {error && (
          <div role="alert" className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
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
        ) : rows.length === 0 ? (
          search || filter !== "ALL" ? (
            <EmptyNote
              title="Nothing matches"
              action={
                <Button
                  variant="secondary"
                  onClick={() => {
                    setQuery("");
                    setFilter("ALL");
                  }}
                >
                  Show all unpaid bills
                </Button>
              }
            >
              Try a different search or tab.
            </EmptyNote>
          ) : (
            <EmptyNote title="No unpaid bills">Every bill sent so far has been paid.</EmptyNote>
          )
        ) : (
          <ul aria-busy={loading} className={cn("divide-y divide-kumo-line", loading && "pointer-events-none opacity-60")}>
            {rows.map((r) => (
              <li key={r.id} className="space-y-3 p-4 sm:px-5">
                <BillSummary bill={r} detail={dueText(r.dueDate)} late={daysPast(r.dueDate) > 0} />
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {(r.state === "VERIFYING" || r.state === "REJECTED") && (
                    <p className="mr-auto text-sm text-kumo-subtle">
                      {r.state === "VERIFYING" ? "Payment proof sent, waiting to be checked" : "The last payment proof was rejected"}
                    </p>
                  )}
                  {r.state === "VERIFYING" ? (
                    <>
                      <Button size="sm" variant="secondary-destructive" onClick={() => onAction("reject", r)}>
                        Reject
                      </Button>
                      <Button size="sm" variant="primary" onClick={() => onAction("approve", r)}>
                        Check and approve
                      </Button>
                    </>
                  ) : (
                    <>
                      {r.rentBill && (
                        <Button size="sm" variant="secondary" onClick={() => onAction("cancel", r)}>
                          Cancel bill
                        </Button>
                      )}
                      <Button size="sm" variant="primary" onClick={() => onAction("record", r)}>
                        Record payment
                      </Button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        {data && <Pager page={loading ? page : data.page} total={data.total} onChange={setPage} />}
      </Panel>
    </div>
  );
}
