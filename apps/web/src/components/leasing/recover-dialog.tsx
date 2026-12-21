"use client";

import { useEffect, useState } from "react";
import { Banner, Button, Dialog, Loader } from "@cloudflare/kumo";
import { toast } from "sonner";
import { getRecoveryAction, recoverShopAction, type RecoveryInfo } from "@/app/actions/leasing";
import { DialogHeader, PaymentFields, initialPayment, toPaymentForm } from "@/components/leasing/shared";
import { peso } from "@/lib/leasing";
import { formatPHDate } from "@/lib/ph-date";

export type RecoverTarget = {
  tenantId: string;
  shopName: string;
  /** One ended lease (Renewals). Without it, the shop's last lease is used. */
  leaseId?: string;
};

/** Recover, the same window on Renewals and Tenant History. */
export function RecoverDialog({ target, onClose, onDone }: { target: RecoverTarget | null; onClose: () => void; onDone: () => void }) {
  return (
    <Dialog.Root open={!!target} onOpenChange={(o) => !o && onClose()}>
      <Dialog size="lg" className="max-h-[90svh] w-[calc(100vw-1.5rem)] max-w-xl overflow-y-auto p-5 sm:p-7">
        {target && <Recover key={target.leaseId ?? target.tenantId} target={target} onDone={onDone} />}
      </Dialog>
    </Dialog.Root>
  );
}

function Recover({ target, onDone }: { target: RecoverTarget; onDone: () => void }) {
  const [info, setInfo] = useState<RecoveryInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { tenantId, leaseId } = target;
  useEffect(() => {
    let alive = true;
    getRecoveryAction(tenantId, leaseId)
      .then((res) => {
        if (!alive) return;
        if (res.success) setInfo(res.data);
        else setError(res.error);
      })
      .catch(() => alive && setError("Couldn't reach the server. Check your connection and try again."));
    return () => {
      alive = false;
    };
  }, [tenantId, leaseId]);

  return (
    <>
      <DialogHeader title={`Recover ${target.shopName}?`} />
      {info ? (
        <RecoverForm info={info} tenantId={tenantId} onDone={onDone} />
      ) : error ? (
        <Banner variant="error" description={error} />
      ) : (
        <div className="flex justify-center py-10">
          <Loader />
        </div>
      )}
    </>
  );
}

function RecoverForm({ info, tenantId, onDone }: { info: RecoveryInfo; tenantId: string; onDone: () => void }) {
  const lease = info.lease;
  const canUnit = !!lease?.free;
  const [withUnit, setWithUnit] = useState(canUnit);
  const bill = lease?.openBill ?? null;
  const extra = bill && lease ? Math.round((bill.amount - bill.months * lease.monthlyRent) * 100) / 100 : 0;
  const [payment, setPayment] = useState(() => {
    const months = lease?.monthsNeeded ?? 1;
    const start = initialPayment(months, lease?.monthlyRent ?? 0);
    return extra ? { ...start, amount: String(months * (lease?.monthlyRent ?? 0) + extra) } : start;
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const pays = withUnit && !!lease?.overdue;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await recoverShopAction({
        tenantId,
        leaseId: withUnit ? lease?.id : null,
        payment: pays ? toPaymentForm(payment) : null,
      });
      if (!res.success) return setError(res.error);
      toast.success(
        res.unitId
          ? `${info.shopName} is back in Unit ${res.unitId}.`
          : `${info.shopName} is back. They can request a space now.`,
      );
      onDone();
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  const option = (value: boolean, title: string, text: string) => (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-kumo-line p-3 has-checked:border-kumo-brand">
      <input type="radio" name="recover" checked={withUnit === value} onChange={() => setWithUnit(value)} className="mt-1 accent-primary" />
      <span>
        <span className="block text-sm font-medium text-kumo-default">{title}</span>
        <span className="block text-sm text-kumo-subtle">{text}</span>
      </span>
    </label>
  );

  return (
    <form onSubmit={submit} className="space-y-4">
      {error && <Banner variant="error" description={error} />}
      {!info.shopActive && (
        <ul className="list-disc space-y-1 pl-5 text-sm text-kumo-subtle">
          <li>The account is a verified tenant again, with no new documents to send.</li>
          <li>The shop, products, reviews and bills come back as they were.</li>
          <li>Store staff may need a new invitation.</li>
        </ul>
      )}
      {info.unpaid > 0 && <p className="text-sm font-medium text-kumo-warning">{peso(info.unpaid)} is still unpaid from before.</p>}

      {lease && canUnit && !info.shopActive && (
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium text-kumo-default">What to recover</legend>
          {option(true, `The shop and Unit ${lease.unitId}`, `The same lease continues, ${peso(lease.monthlyRent)} a month, paid through ${formatPHDate(lease.paidThrough)}.`)}
          {option(false, "The shop only", "No unit. The tenant sends a new rent request.")}
        </fieldset>
      )}
      {lease && canUnit && info.shopActive && (
        <p className="text-sm text-kumo-default">
          The lease for Unit {lease.unitId} continues, {peso(lease.monthlyRent)} a month, paid through {formatPHDate(lease.paidThrough)}.
        </p>
      )}
      {!canUnit && (
        <p className="rounded-lg bg-kumo-recessed p-3 text-sm text-kumo-default">
          {lease
            ? `Unit ${lease.unitId} is not available any more, so the shop comes back without a unit. The tenant sends a new rent request.`
            : "The shop comes back without a unit. The tenant sends a new rent request."}
        </p>
      )}

      {info.otherUnits.length > 0 && !info.shopActive && (
        <p className="text-sm text-kumo-subtle">
          Unit {info.otherUnits.join(", ")} ended at the same time. After this, recover {info.otherUnits.length === 1 ? "it" : "them"} on Renewals, in the Ended tab.
        </p>
      )}

      {pays && lease && (
        <div className="space-y-4 rounded-lg border border-kumo-line p-4">
          <p className="text-sm text-kumo-default">
            {bill?.checking
              ? `A deposit slip is waiting for bill ${bill.invoiceNumber}. Approve or reject it on Payments first.`
              : `The rent is past the grace period, so a payment is needed to bring the unit back. Months count from ${formatPHDate(lease.paidThrough)}.${bill ? ` It settles bill ${bill.invoiceNumber} first.` : ""}`}
          </p>
          {!bill?.checking && (
            <PaymentFields value={payment} onChange={setPayment} monthlyRent={lease.monthlyRent} monthsLabel="Months paid" extra={extra} />
          )}
        </div>
      )}

      <div className="flex justify-end gap-2">
        <Dialog.Close render={(props) => <Button {...props} variant="secondary">Cancel</Button>} />
        <Button type="submit" variant="primary" loading={saving} disabled={(pays && bill?.checking) || (info.shopActive && !canUnit)}>
          {info.shopActive ? "Recover lease" : "Recover"}
        </Button>
      </div>
    </form>
  );
}
