"use client";

/**
 * One contract: its details, a payment schedule month by month, and what has
 * happened to it. Staff and the shop owner see the same page; only staff with
 * Leasing can change the contract.
 */
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Banner, Button, Loader } from "@cloudflare/kumo";
import { ArrowLeft } from "@phosphor-icons/react";
import { getContractPageAction } from "@/app/actions/contracts";
import { AdminDialog, AdminPage, Panel, Stat, StatRow } from "@/components/admin/page-kit";
import { CancelForm, ContractButton, ContractCard, ContractStatusText, UploadForm } from "@/components/leasing/contract-dialog";
import { BillsToPay } from "@/components/payments/bills-to-pay";
import { PaymentSchedule } from "@/components/payments/payment-schedule";
import { contractHref, periodText } from "@/lib/contracts";
import { peso } from "@/lib/leasing";
import { formatPHDate } from "@/lib/ph-date";
import { useServerData } from "@/lib/use-server-page";

export function ContractPageView({ contractId, tenantView }: { contractId: string; tenantView: boolean }) {
  const router = useRouter();
  const { data, error, loading, reload } = useServerData(contractId, getContractPageAction, null, { live: true });
  const [task, setTask] = useState<"upload" | "cancel" | null>(null);

  const back = tenantView
    ? { href: "/tenantdashboard/payments", label: "Back to Payments" }
    : { href: "/admindashboard/tenant-monitoring?tab=contracts", label: "Back to Contracts" };
  const backButton = (
    <Button variant="secondary" icon={<ArrowLeft />} onClick={() => router.push(back.href)}>
      {back.label}
    </Button>
  );

  // Another contract's data may still be on screen while this one loads.
  if (!data || data.contract.id !== contractId) {
    return (
      <AdminPage title="Contract" actions={backButton}>
        {error && !loading ? (
          <div role="alert" className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-kumo-danger">{error}</p>
            <Button size="sm" variant="secondary" onClick={reload}>
              Try again
            </Button>
          </div>
        ) : (
          <div className="flex justify-center py-20">
            <Loader />
          </div>
        )}
      </AdminPage>
    );
  }

  const { contract, lease, schedule } = data;
  const cancelled = contract.status === "CANCELLED";
  const rentDiffers = !cancelled && lease.active && contract.monthlyRent !== lease.monthlyRent;
  const done = (message: string) => {
    toast.success(message);
    setTask(null);
    void reload();
  };

  return (
    <AdminPage
      title={`Contract for Unit ${contract.unitId}`}
      description={`${lease.shopName}. ${periodText(contract.startDate, contract.endDate)}.`}
      actions={
        <>
          {backButton}
          {data.canManage && <ContractButton leaseId={lease.id} label="All contracts of this lease" size="base" onChanged={reload} />}
        </>
      }
    >
      {cancelled && <Banner description="This contract was cancelled. Only the bills already made are listed." />}
      {!cancelled && !lease.active && <Banner description="This lease has ended. Months that were never billed are not listed." />}
      {rentDiffers && (
        <Banner
          variant="error"
          description={`Bills use the lease rent, ${peso(lease.monthlyRent)} a month, but this contract says ${peso(contract.monthlyRent)}.`}
        />
      )}
      {schedule.offDay && (
        <Banner
          description={`Rent is paid through ${formatPHDate(lease.paidThrough)}, which is not the start of a month in this contract, so a bill may show one month earlier.`}
        />
      )}

      <ul>
        <ContractCard contract={contract} canManage={data.canManage} onUpload={() => setTask("upload")} onCancel={() => setTask("cancel")} />
      </ul>

      <StatRow>
        <Stat label="Months paid" value={`${schedule.paidMonths} of ${contract.months}`} />
        <Stat
          label="Next payment"
          value={schedule.next ? formatPHDate(schedule.next.date) : "Nothing to pay"}
          hint={schedule.next ? peso(schedule.next.amount) : undefined}
          tone={schedule.next?.status === "OVERDUE" || schedule.next?.status === "REJECTED" ? "danger" : "default"}
        />
      </StatRow>

      {data.toPay.length > 0 && <BillsToPay bills={data.toPay} onSubmitted={reload} />}

      <Panel title="Payment schedule" description="One row for each month of the contract. Open a row to see its bill.">
        <div className="max-w-3xl">
          <PaymentSchedule entries={schedule.entries} emptyText="No months to show for this contract." />
        </div>
      </Panel>

      {schedule.others.length > 0 && (
        <Panel title="Other bills" description="Bills from the same time that are not one of the contract's months.">
          <div className="max-w-3xl">
            <PaymentSchedule entries={schedule.others} plain />
          </div>
        </Panel>
      )}

      <Panel flush title="History">
        <ol className="divide-y divide-kumo-line">
          {data.history.map((event) => (
            <li key={event.id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:gap-4 sm:px-5">
              <span className="shrink-0 text-sm text-kumo-subtle sm:w-32">{formatPHDate(event.at)}</span>
              <span className="min-w-0 text-sm text-kumo-default wrap-anywhere">
                {event.text}
                {event.detail && <span className="block text-kumo-subtle">{event.detail}</span>}
              </span>
            </li>
          ))}
        </ol>
      </Panel>

      {data.related.length > 0 && (
        <Panel flush title="Other contracts of this lease">
          <ul className="divide-y divide-kumo-line">
            {data.related.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
                <Link href={contractHref(c.id, tenantView)} className="text-sm font-medium text-kumo-link hover:underline">
                  {periodText(c.startDate, c.endDate)}, {c.contractNumber}
                </Link>
                <ContractStatusText status={c.status} />
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <AdminDialog
        open={task !== null}
        onClose={() => setTask(null)}
        size="lg"
        title={task === "cancel" ? "Cancel contract" : "Signed copy"}
        description={lease.shopName}
      >
        {task === "upload" && <UploadForm contract={contract} onBack={() => setTask(null)} onDone={() => done("Signed copy saved.")} />}
        {task === "cancel" && <CancelForm contract={contract} onBack={() => setTask(null)} onDone={() => done("Contract cancelled.")} />}
      </AdminDialog>
    </AdminPage>
  );
}
