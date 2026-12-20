"use client";

/** One order receipt on screen, with the PDF a press away. */
import { useState } from "react";
import { Button } from "@cloudflare/kumo";
import { DownloadSimple } from "@phosphor-icons/react";
import { toast } from "sonner";
import { AdminDialog } from "@/components/admin/page-kit";
import { getMyProofAction } from "@/app/actions/order-receipts";
import { RECEIPT_NOTE, receiptStanding, type OrderReceipt } from "@/lib/order-receipt";
import { peso } from "@/lib/shop-orders";
import { formatPHDate, formatPHDateTime } from "@/lib/ph-date";

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 text-sm">
      <dt className={strong ? "font-semibold text-kumo-default" : "text-kumo-subtle"}>{label}</dt>
      <dd className={`min-w-0 text-right tabular-nums text-kumo-default wrap-anywhere ${strong ? "font-semibold" : "font-medium"}`}>{value}</dd>
    </div>
  );
}

export function ReceiptDialog({ receipt: r, onClose }: { receipt: OrderReceipt; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [proof, setProof] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  const download = async () => {
    setBusy(true);
    try {
      const { downloadOrderReceiptPdf } = await import("@/lib/order-receipt-pdf");
      await downloadOrderReceiptPdf(r);
    } catch (e) {
      console.error("Receipt PDF error:", e);
      toast.error("Couldn't build the PDF.");
    } finally {
      setBusy(false);
    }
  };
  const showProof = async () => {
    setOpening(true);
    const res = await getMyProofAction(r.orderId).catch(() => null);
    setOpening(false);
    if (res?.success) setProof(res.url);
    else toast.error(res?.error ?? "Couldn't open the picture.");
  };

  return (
    <AdminDialog
      open
      onClose={onClose}
      title="Receipt"
      description={`${r.shopName}, ${r.number}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button variant="primary" icon={<DownloadSimple />} loading={busy} onClick={download}>
            Download PDF
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="rounded-lg bg-kumo-recessed p-4 text-center">
          <p className="text-sm font-semibold text-kumo-default">{receiptStanding(r)}</p>
          <p className="mt-1 text-3xl font-semibold tabular-nums text-kumo-default wrap-anywhere">{peso(r.paid)}</p>
        </div>

        <dl className="divide-y divide-kumo-line">
          <Line label="Item" value={`${r.quantity} x ${r.productName}`} />
          <Line label="Unit price" value={peso(r.unitPrice)} />
          <Line label="Order total" value={peso(r.total)} />
          <Line label="Ordered" value={formatPHDate(r.orderedAt)} />
          {r.customerName && <Line label="Customer" value={r.customerName} />}
        </dl>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-kumo-default">Payments</h3>
          <ul className="divide-y divide-kumo-line rounded-lg border border-kumo-line">
            {r.payments.map((p, i) => (
              <li key={i} className="flex items-start justify-between gap-3 p-3 text-sm">
                <div className="min-w-0">
                  <p className="font-medium text-kumo-default">{p.label}</p>
                  <p className="text-kumo-subtle wrap-anywhere">
                    {formatPHDateTime(p.at)}. {p.method}
                    {p.reference ? `, reference ${p.reference}` : ""}
                  </p>
                </div>
                <span className="shrink-0 font-medium tabular-nums text-kumo-default">{peso(p.amount)}</span>
              </li>
            ))}
          </ul>
          <dl>
            <Line label="Paid" value={peso(r.paid)} strong />
            {r.balance > 0 && <Line label="Balance to pay at pickup" value={peso(r.balance)} strong />}
            {r.refund && (
              <Line
                label={r.refund.sent ? `Refunded${r.refund.at ? ` on ${formatPHDate(r.refund.at)}` : ""}${r.refund.reference ? `, reference ${r.refund.reference}` : ""}` : "Refund due from the shop"}
                value={peso(r.refund.amount)}
                strong
              />
            )}
            {r.kept > 0 && <Line label="Kept by the shop" value={peso(r.kept)} />}
          </dl>
        </section>

        {r.hasProof &&
          (proof ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={proof} alt="The GCash payment you sent to the shop" className="mx-auto max-h-96 rounded-lg border border-kumo-line" />
          ) : (
            <Button size="sm" variant="secondary" loading={opening} onClick={showProof}>
              Show the GCash picture I sent
            </Button>
          ))}

        <p className="text-sm text-kumo-subtle">{RECEIPT_NOTE}</p>
      </div>
    </AdminDialog>
  );
}
