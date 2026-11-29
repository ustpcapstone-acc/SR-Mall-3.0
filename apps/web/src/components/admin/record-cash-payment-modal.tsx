"use client";

import { useState } from "react";
import { Banner, Button } from "@cloudflare/kumo";
import { AdminDialog } from "@/components/admin/page-kit";
import { ProofImage } from "@/components/admin/proof-viewer";
import { PaymentFields, todayPH, type PaymentState } from "@/components/leasing/shared";
import { approveSlipAction, recordPaymentAction } from "@/app/actions/finance";
import { peso } from "@/lib/leasing";
import { formatPHDate } from "@/lib/ph-date";
import { isAdvanceBill } from "@/lib/rent-bills";

export interface CashPaymentInvoice {
  id: string;
  invoiceNumber: string;
  month: string;
  amount: number;
  dueDate: string | Date;
  status: string;
  depositSlipUrl?: string | null;
  /** What the tenant paid with, when they chose a QR code. */
  paymentMethod?: string | null;
  leaseId?: string | null;
  periodStart?: string | Date | null;
  periodEnd?: string | Date | null;
  description?: string | null;
}

/**
 * Accept a payment on one bill: money received at the office, or a payment proof
 * being approved. Both save the amount, method, reference, date and who did it.
 * Shared by Tenant Monitoring, Payments and the dashboard.
 */
export function RecordCashPaymentModal({
  invoice,
  tenantName,
  mode = "record",
  onClose,
  onRecorded,
  onReject,
}: {
  invoice: CashPaymentInvoice;
  tenantName?: string | null;
  mode?: "record" | "approve";
  onClose: () => void;
  /** `note` says something staff should know, such as a lease that already ended. */
  onRecorded: (note?: string) => void;
  /** While approving: turn the proof down instead (asks for the reason). */
  onReject?: () => void;
}) {
  const approving = mode === "approve";
  const [payment, setPayment] = useState<PaymentState>(() => ({
    months: "1",
    amount: String(invoice.amount),
    paidOn: todayPH(),
    method: approving ? invoice.paymentMethod || "Bank transfer" : "Cash",
    referenceNo: "",
  }));
  // The reference staff were warned about; saving it again accepts it.
  const [repeated, setRepeated] = useState<string | null>(null);
  const confirming = repeated !== null && repeated === payment.referenceNo;
  const proof = approving ? invoice.depositSlipUrl : null;
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const close = () => {
    if (!saving) onClose(); // never close mid-save
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const send = approving ? approveSlipAction : recordPaymentAction;
      const res = await send(invoice.id, {
        amount: Number(payment.amount),
        paidOn: payment.paidOn,
        method: payment.method,
        referenceNo: payment.referenceNo,
        allowRepeat: confirming,
      });
      if (res.success) onRecorded(res.note);
      else {
        setError(res.error);
        setRepeated(res.repeated ? payment.referenceNo : null);
      }
    } catch {
      setError("Couldn't save the payment. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminDialog
      open
      onClose={close}
      title={approving ? "Check payment proof" : "Record payment"}
      size={proof ? "lg" : "md"}
      description={[invoice.invoiceNumber, invoice.month, tenantName].filter(Boolean).join(", ")}
      footer={
        <>
          {approving && onReject && (
            <Button variant="secondary-destructive" className="sm:mr-auto" disabled={saving} onClick={onReject}>
              Reject
            </Button>
          )}
          <Button variant="secondary" disabled={saving} onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="payment-form" variant="primary" loading={saving}>
            {confirming ? "Accept anyway" : approving ? "Approve payment" : "Record payment"}
          </Button>
        </>
      }
    >
      <div className={proof ? "grid items-start gap-5 lg:grid-cols-2" : undefined}>
        {proof && <ProofImage url={proof} />}
        <form id="payment-form" onSubmit={submit} className="space-y-4">
          {error && <Banner variant="error" description={error} />}
          <p className="text-sm text-kumo-default">
            Bill amount: <span className="font-semibold tabular-nums">{peso(invoice.amount)}</span>
          </p>
          {isAdvanceBill(invoice) && invoice.periodEnd && (
            <p className="text-sm text-kumo-default">
              {invoice.description}. {approving ? "Approving" : "Recording"} it marks the rent paid through{" "}
              <span className="font-semibold">{formatPHDate(invoice.periodEnd)}</span>.
            </p>
          )}
          {approving && (
            <p className="text-sm text-kumo-subtle">
              Check that the money arrived in the mall&apos;s account before approving. A picture alone can be faked.
            </p>
          )}
          <PaymentFields value={payment} onChange={setPayment} monthlyRent={invoice.amount} billAmount={invoice.amount} />
        </form>
      </div>
    </AdminDialog>
  );
}
