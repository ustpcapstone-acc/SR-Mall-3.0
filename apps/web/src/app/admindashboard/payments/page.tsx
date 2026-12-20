"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Button, Loader } from "@cloudflare/kumo";
import { AdminPage, EmptyNote, Panel, Stat, StatRow } from "@/components/admin/page-kit";
import { BillSummary, UnpaidBills, type BillMode } from "@/components/admin/unpaid-bills";
import { BillReasonDialog } from "@/components/admin/bill-controls";
import { BillsToReview } from "@/components/admin/bills-to-review";
import { CollectionReportPanel } from "@/components/admin/collection-report";
import { PaymentCharts } from "@/components/admin/payment-charts";
import { RecordCashPaymentModal } from "@/components/admin/record-cash-payment-modal";
import { RecordPaymentGuide } from "@/components/admin/record-payment-guide";
import { getPaymentOverviewAction, type PaymentRecord } from "@/app/actions/payment-schedule";
import { peso } from "@/lib/leasing";
import { formatPHDate } from "@/lib/ph-date";
import { useServerData } from "@/lib/use-server-page";

type Task = { mode: BillMode; bill: PaymentRecord };

const DONE = {
  record: "Payment recorded",
  approve: "Payment proof approved",
  reject: "Payment proof rejected",
  cancel: "Bill cancelled",
} as const;

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** What the dialogs need to know about a bill. */
const billOf = (r: PaymentRecord) => ({
  id: r.id,
  invoiceNumber: r.invoiceNumber,
  month: r.month,
  amount: r.amount,
  dueDate: r.dueDate,
  status: r.state,
  depositSlipUrl: r.slipUrl,
  paymentMethod: r.method,
  description: r.description,
  leaseId: r.leaseId,
  periodStart: r.periodStart,
  periodEnd: r.periodEnd,
});

/** The accountant's home: what is waiting, what came in, and the daily report. */
export default function PaymentsPage() {
  const { data, error, loading, reload } = useServerData(null, getPaymentOverviewAction, null, { live: true });
  const [task, setTask] = useState<Task | null>(null);
  const [version, setVersion] = useState(0);

  const refresh = () => {
    void reload();
    setVersion((v) => v + 1);
  };
  const finish = (note?: string) => {
    if (!task) return;
    toast.success(DONE[task.mode], { description: note });
    setTask(null);
    refresh();
  };

  return (
    <AdminPage
      title="Payments"
      description="Payment proofs to check, every unpaid bill and the money collected."
      actions={
        <>
          <RecordPaymentGuide onUnpaidBill={() => document.getElementById("unpaid-bills")?.scrollIntoView({ behavior: "smooth" })} />
          <Link
            href="/admindashboard/tenant-monitoring?tab=history"
            className="inline-flex h-9 items-center rounded-lg border border-kumo-line px-3 text-sm font-medium text-kumo-default hover:bg-kumo-tint"
          >
            Payment history
          </Link>
        </>
      }
    >
      {error && (
        <p role="alert" className="text-sm text-kumo-danger">
          {error}
        </p>
      )}

      {!data ? (
        loading && (
          <div className="flex justify-center py-20">
            <Loader />
          </div>
        )
      ) : (
        <>
          <StatRow>
            <Stat label="Proofs to check" value={data.slips.count} hint={peso(data.slips.amount)} tone={data.slips.count ? "warning" : "default"} />
            <Stat label="Overdue bills" value={data.overdue.count} hint={peso(data.overdue.amount)} tone={data.overdue.count ? "danger" : "default"} />
            <Stat label="Collected today" value={peso(data.today.amount)} hint={count(data.today.count, "payment")} />
            <Stat label="Collected this month" value={peso(data.month.amount)} hint={count(data.month.count, "payment")} />
          </StatRow>

          <PaymentCharts version={version} />

          <BillsToReview version={version} onSent={refresh} />

          <Panel
            flush
            title="Payment proofs to check"
            description={
              data.slips.count > data.slips.rows.length ? `Showing the oldest ${data.slips.rows.length} of ${data.slips.count}` : "Oldest first"
            }
          >
            {data.slips.rows.length === 0 ? (
              <EmptyNote title="No proofs waiting">New payment proofs from tenants appear here.</EmptyNote>
            ) : (
              <ul className="divide-y divide-kumo-line">
                {data.slips.rows.map((r) => (
                  <li key={r.id} className="space-y-3 p-4 sm:px-5">
                    <BillSummary bill={r} detail={`Due ${formatPHDate(r.dueDate)}`} />
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {r.slipUrl && (
                        <a href={r.slipUrl} target="_blank" rel="noopener noreferrer" className="mr-auto text-sm font-medium text-kumo-link hover:underline">
                          View proof
                        </a>
                      )}
                      <Button size="sm" variant="secondary-destructive" onClick={() => setTask({ mode: "reject", bill: r })}>
                        Reject
                      </Button>
                      <Button size="sm" variant="primary" onClick={() => setTask({ mode: "approve", bill: r })}>
                        Check and approve
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <UnpaidBills version={version} onAction={(mode, bill) => setTask({ mode, bill })} />
        </>
      )}

      <CollectionReportPanel version={version} />

      {task && (task.mode === "record" || task.mode === "approve") && (
        <RecordCashPaymentModal
          invoice={billOf(task.bill)}
          mode={task.mode}
          tenantName={task.bill.shopName}
          onClose={() => setTask(null)}
          onRecorded={finish}
          onReject={() => setTask({ mode: "reject", bill: task.bill })}
        />
      )}
      {task && (task.mode === "reject" || task.mode === "cancel") && (
        <BillReasonDialog
          invoice={billOf(task.bill)}
          mode={task.mode}
          tenantName={task.bill.shopName}
          onClose={() => setTask(null)}
          onDone={() => finish()}
        />
      )}
    </AdminPage>
  );
}
