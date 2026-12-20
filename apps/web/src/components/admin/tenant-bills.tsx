"use client";

import { useState } from "react";
import { Button, cn } from "@cloudflare/kumo";
import { EmptyNote, PageTabs, Pager } from "@/components/admin/page-kit";
import { BillHistory } from "@/components/admin/bill-controls";
import { ProofThumbnail } from "@/components/admin/proof-viewer";
import { isOverdueBill, peso } from "@/lib/leasing";
import { PAGE_SIZE } from "@/lib/paging";
import { formatPHDate } from "@/lib/ph-date";
import { filterBills, sortBills, type BillFilter } from "@/lib/payment-proof";
import { isAdvanceBill } from "@/lib/rent-bills";
import type { PaymentLogEntry } from "@/lib/payments";

export type BillTaskMode = "record" | "approve" | "reject" | "void" | "cancel" | "view";

export type TenantBill = {
  id: string;
  invoiceNumber: string;
  month: string;
  amount: number;
  status: string;
  dueDate: string | Date;
  paidAt?: string | Date | null;
  createdAt?: string | Date;
  updatedAt?: string | Date;
  depositSlipUrl?: string | null;
  paymentMethod?: string | null;
  referenceNo?: string | null;
  leaseId?: string | null;
  periodStart?: string | Date | null;
  periodEnd?: string | Date | null;
  description?: string | null;
};

const STATUS: Record<string, { label: string; className: string }> = {
  REVIEWING: { label: "Proof to check", className: "text-kumo-warning" },
  PENDING: { label: "Unpaid", className: "text-kumo-warning" },
  OVERDUE: { label: "Overdue", className: "text-kumo-danger" },
  REJECTED: { label: "Unpaid", className: "text-kumo-warning" },
  PAID: { label: "Paid", className: "text-kumo-success" },
  VOID: { label: "Cancelled", className: "text-kumo-subtle" },
};

/** An unpaid bill past its due day reads as overdue. */
const statusOf = (bill: TenantBill) =>
  isOverdueBill(bill.status, bill.dueDate) ? STATUS.OVERDUE : (STATUS[bill.status] ?? STATUS.PENDING);

/**
 * One tenant's bills, latest first, with the picture of a proof on the bill
 * and the actions each bill allows. History stays folded until asked for.
 */
export function TenantBills({
  bills,
  log,
  onTask,
}: {
  bills: TenantBill[];
  log: PaymentLogEntry[];
  onTask: (mode: BillTaskMode, bill: TenantBill) => void;
}) {
  const waiting = filterBills(bills, "check").length;
  const [choice, setChoice] = useState<BillFilter | null>(null);
  const [page, setPage] = useState(1);
  const [openHistory, setOpenHistory] = useState<string | null>(null);
  const filter: BillFilter = choice ?? (waiting ? "check" : "all");
  const shown = filterBills(sortBills(bills), filter);
  const current = Math.min(page, Math.max(1, Math.ceil(shown.length / PAGE_SIZE)));
  const count = (f: BillFilter) => filterBills(bills, f).length;

  return (
    <div className="space-y-3">
      <PageTabs
        value={filter}
        onValueChange={(v) => {
          setChoice(v as BillFilter);
          setPage(1);
        }}
        tabs={[
          { value: "check", label: `To check (${count("check")})` },
          { value: "unpaid", label: `Unpaid (${count("unpaid")})` },
          { value: "paid", label: `Paid (${count("paid")})` },
          { value: "all", label: "All" },
        ]}
      />
      <div className="overflow-hidden rounded-lg border border-kumo-line">
        {shown.length === 0 ? (
          <EmptyNote title={filter === "check" ? "No proof to check" : "No bills here"} />
        ) : (
          <ul className="divide-y divide-kumo-line">
            {shown.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map((bill) => {
              const status = statusOf(bill);
              const entries = log.filter((e) => e.invoiceId === bill.id);
              const reviewing = bill.status === "REVIEWING";
              const unpaid = ["PENDING", "OVERDUE", "REJECTED"].includes(bill.status);
              const paid = bill.status === "PAID";
              return (
                <li key={bill.id} className="space-y-3 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-kumo-default wrap-anywhere">{bill.invoiceNumber}</p>
                      <p className="text-sm text-kumo-subtle">
                        {bill.month}, due {formatPHDate(bill.dueDate)}
                        {paid && (bill.paidAt || bill.updatedAt) ? `, paid ${formatPHDate((bill.paidAt || bill.updatedAt)!)}` : ""}
                      </p>
                      {isAdvanceBill(bill) && <p className="text-sm font-medium text-kumo-default wrap-anywhere">{bill.description}</p>}
                      {paid && (bill.paymentMethod || bill.referenceNo) && (
                        <p className="text-sm text-kumo-subtle wrap-anywhere">
                          {[bill.paymentMethod, bill.referenceNo && `Reference ${bill.referenceNo}`].filter(Boolean).join(", ")}
                        </p>
                      )}
                      {reviewing && bill.paymentMethod && <p className="text-sm text-kumo-subtle">Paid by {bill.paymentMethod}</p>}
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-sm font-semibold tabular-nums text-kumo-default">{peso(bill.amount)}</p>
                      <p className={cn("text-sm font-medium", status.className)}>{status.label}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-3">
                      {bill.depositSlipUrl && <ProofThumbnail url={bill.depositSlipUrl} onClick={() => onTask(reviewing ? "approve" : "view", bill)} />}
                      {entries.length > 0 && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-expanded={openHistory === bill.id}
                          onClick={() => setOpenHistory(openHistory === bill.id ? null : bill.id)}
                        >
                          {openHistory === bill.id ? "Hide history" : "Show history"}
                        </Button>
                      )}
                    </div>
                    <div className="ml-auto flex flex-wrap justify-end gap-2">
                      {reviewing && (
                        <>
                          <Button size="sm" variant="secondary-destructive" onClick={() => onTask("reject", bill)}>
                            Reject
                          </Button>
                          <Button size="sm" variant="primary" onClick={() => onTask("approve", bill)}>
                            Check and approve
                          </Button>
                        </>
                      )}
                      {unpaid && (
                        <>
                          {bill.leaseId && bill.periodStart && (
                            <Button size="sm" variant="secondary" onClick={() => onTask("cancel", bill)}>
                              Cancel bill
                            </Button>
                          )}
                          <Button size="sm" variant="primary" onClick={() => onTask("record", bill)}>
                            Record payment
                          </Button>
                        </>
                      )}
                      {paid && (
                        <Button size="sm" variant="secondary" onClick={() => onTask("void", bill)}>
                          Void payment
                        </Button>
                      )}
                    </div>
                  </div>

                  {openHistory === bill.id && <BillHistory entries={entries} />}
                </li>
              );
            })}
          </ul>
        )}
        {shown.length > PAGE_SIZE && <Pager page={current} total={shown.length} onChange={setPage} />}
      </div>
    </div>
  );
}
