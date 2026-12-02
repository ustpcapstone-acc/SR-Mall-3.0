"use client";

/**
 * Orders: what shoppers reserved or bought from the shop. The shop checks each
 * receipt (like the mall office checks a rent payment), and approving takes the
 * pieces off the stock. Payment settings hold the GCash details and switches.
 */
import { useState } from "react";
import { Banner, Button, InputArea, Loader, cn } from "@cloudflare/kumo";
import { toast } from "sonner";
import { AdminDialog, AdminPage, EmptyNote, PageTabs, Panel } from "@/components/admin/page-kit";
import { confirmAction } from "@/components/confirm-dialog";
import { ProofImage } from "@/components/admin/proof-viewer";
import { OrderSettings } from "@/components/tenant/order-settings";
import {
  approveOrderAction,
  balanceReceivedAction,
  cancelOrderAction,
  completeOrderAction,
  getOrderReceiptAction,
  getOrdersAction,
  rejectOrderAction,
  type TenantOrder,
} from "@/app/actions/shop-orders";
import { ORDER_REJECT_REASONS, ORDER_STATUS_LABEL, peso, type OrderStatus } from "@/lib/shop-orders";
import { formatPHDateTime } from "@/lib/ph-date";
import { useServerData } from "@/lib/use-server-page";

type Tab = "check" | "reserved" | "waiting" | "history" | "settings";

const TAB_STATUSES: Record<Exclude<Tab, "settings">, OrderStatus[]> = {
  check: ["CHECKING"],
  reserved: ["RESERVED", "PAID"],
  waiting: ["AWAITING_PAYMENT", "REJECTED"],
  history: ["COMPLETED", "CANCELLED", "EXPIRED"],
};

const STATUS_TONE: Record<OrderStatus, string> = {
  AWAITING_PAYMENT: "text-kumo-subtle",
  CHECKING: "text-kumo-warning",
  RESERVED: "text-kumo-success",
  PAID: "text-kumo-success",
  COMPLETED: "text-kumo-subtle",
  REJECTED: "text-kumo-danger",
  CANCELLED: "text-kumo-subtle",
  EXPIRED: "text-kumo-subtle",
};

const ACTION_WORDS: Record<string, string> = {
  CREATED: "Order made",
  PROOF_SENT: "Receipt sent",
  APPROVED: "Receipt approved",
  REJECTED: "Receipt rejected",
  BALANCE_RECEIVED: "Balance received",
  COMPLETED: "Marked done",
  CANCELLED: "Cancelled",
  EXPIRED: "Expired",
};

export default function OrdersPage() {
  const { data, error, loading, reload } = useServerData(null, getOrdersAction, null, { live: true });
  const [tab, setTab] = useState<Tab>("check");
  const [busy, setBusy] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{ order: TenantOrder; url: string | null; error: string | null } | null>(null);
  const [refusal, setRefusal] = useState<{ order: TenantOrder; kind: "reject" | "cancel" } | null>(null);
  const [reason, setReason] = useState("");

  const orders = data?.orders ?? [];
  const inTab = (t: Exclude<Tab, "settings">) => orders.filter((o) => TAB_STATUSES[t].includes(o.status));
  const shown = tab === "settings" ? [] : inTab(tab);
  const manyShops = new Set(orders.map((o) => o.shopName)).size > 1;

  /** Runs one change, then reads the list again. */
  const act = async (order: TenantOrder, work: () => Promise<{ success: true } | { success: false; error: string }>, done: string) => {
    setBusy(order.id);
    try {
      const res = await work();
      if (res.success) toast.success(done);
      else toast.error(res.error);
    } catch {
      toast.error("Couldn't save. Check your connection and try again.");
    } finally {
      setBusy(null);
      void reload();
    }
  };

  const approve = async (order: TenantOrder) => {
    if (order.stockNow !== null && order.stockNow < order.quantity && !order.stockTaken) {
      toast.error(`Only ${order.stockNow} left. Reject this receipt, or correct your stock first.`);
      return;
    }
    const stockLine =
      order.stockTaken || order.stockNow === null
        ? "Your stock is not counted for this product, so it won't change."
        : `Your stock goes from ${order.stockNow} to ${order.stockNow - order.quantity}.`;
    const ok = await confirmAction({
      title: "Approve this receipt?",
      description: `${order.quantity} x ${order.productName}, ${peso(order.amountDue)}. ${stockLine}`,
      confirmLabel: "Approve",
      destructive: false,
    });
    if (ok) await act(order, () => approveOrderAction(order.id), "Receipt approved. The shopper was told.");
  };

  const viewReceipt = async (order: TenantOrder) => {
    setReceipt({ order, url: null, error: null });
    const res = await getOrderReceiptAction(order.id).catch(() => null);
    setReceipt({ order, url: res?.success ? res.url : null, error: res?.success ? null : (res?.error ?? "Couldn't open the receipt.") });
  };

  const submitRefusal = async () => {
    if (!refusal) return;
    const { order, kind } = refusal;
    setRefusal(null);
    await act(
      order,
      () => (kind === "reject" ? rejectOrderAction(order.id, reason) : cancelOrderAction(order.id, reason)),
      kind === "reject" ? "Receipt rejected. The shopper was told." : "Order cancelled.",
    );
    setReason("");
  };

  const tabs = [
    { value: "check", label: `To check (${inTab("check").length})` },
    { value: "reserved", label: `Reserved (${inTab("reserved").length})` },
    { value: "waiting", label: `Waiting for payment (${inTab("waiting").length})` },
    { value: "history", label: "History" },
    { value: "settings", label: "Payment settings" },
  ];

  const empty: Record<Exclude<Tab, "settings">, [string, string]> = {
    check: ["No receipts to check", "When a shopper sends a receipt, it shows here."],
    reserved: ["Nothing reserved", "Orders you approved show here until they are picked up."],
    waiting: ["No one is waiting to pay", "Orders where the shopper has not sent a receipt yet show here."],
    history: ["No finished orders yet", "Done, cancelled and expired orders show here."],
  };

  return (
    <AdminPage title="Orders" description="Reservations and payments from shoppers. Check each receipt, then approve it.">
      <PageTabs value={tab} onValueChange={(v) => setTab(v as Tab)} tabs={tabs} />

      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-kumo-danger">{error}</p>
          <Button size="sm" variant="secondary" onClick={reload}>
            Try again
          </Button>
        </div>
      )}

      {!data ? (
        loading && (
          <div className="flex justify-center py-20">
            <Loader />
          </div>
        )
      ) : tab === "settings" ? (
        <OrderSettings key={JSON.stringify(data.settings)} saved={data.settings} onSaved={reload} />
      ) : (
        <>
          {!data.settings.acceptReservations && (
            <Banner
              description={
                <>
                  Reservations are off, so shoppers can't order yet.{" "}
                  <button type="button" onClick={() => setTab("settings")} className="font-medium underline">
                    Open Payment settings
                  </button>
                </>
              }
            />
          )}
          <Panel flush>
            {shown.length === 0 ? (
              <EmptyNote title={empty[tab][0]}>{empty[tab][1]}</EmptyNote>
            ) : (
              <ul className="divide-y divide-kumo-line">
                {shown.map((order) => (
                  <li key={order.id} className="space-y-3 p-4 sm:px-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-kumo-default wrap-anywhere">{order.customerName || "A shopper"}</p>
                        <p className="text-sm text-kumo-subtle">
                          {order.orderNumber}, {order.quantity} x {order.productName}
                          {manyShops ? `, ${order.shopName}` : ""}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-sm font-semibold tabular-nums text-kumo-default">{peso(order.amountDue)}</p>
                        <p className={cn("text-sm font-medium", STATUS_TONE[order.status])}>{ORDER_STATUS_LABEL[order.status]}</p>
                      </div>
                    </div>

                    <p className="text-sm text-kumo-default">
                      {order.paymentType === "DOWN" ? `Down payment ${peso(order.amountDue)} of ${peso(order.total)}` : `Full payment ${peso(order.total)}`}
                      {order.referenceNo ? `. Reference ${order.referenceNo}` : ""}
                      {order.proofAt ? `. Receipt sent ${formatPHDateTime(order.proofAt)}` : ""}
                    </p>
                    {order.status === "RESERVED" && <p className="text-sm text-kumo-subtle">Balance to receive: {peso(order.total - order.amountDue)}</p>}
                    {order.status === "REJECTED" && order.rejectReason && <p className="text-sm text-kumo-danger">Rejected: {order.rejectReason}</p>}
                    {order.status === "CANCELLED" && order.rejectReason && <p className="text-sm text-kumo-subtle">Cancelled: {order.rejectReason}</p>}
                    {order.status === "CHECKING" && (
                      <p className={cn("text-sm", order.stockNow !== null && order.stockNow < order.quantity ? "font-medium text-kumo-danger" : "text-kumo-subtle")}>
                        {order.stockNow === null
                          ? "Stock is not counted for this product."
                          : order.stockNow < order.quantity
                            ? `Only ${order.stockNow} left, so you can't approve this. Reject it, or correct your stock first.`
                            : `Stock now ${order.stockNow}. After approving: ${order.stockNow - order.quantity}.`}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {order.hasProof && (
                        <Button size="sm" variant="secondary" className="mr-auto" onClick={() => viewReceipt(order)}>
                          View receipt
                        </Button>
                      )}
                      {order.status === "CHECKING" && (
                        <>
                          <Button size="sm" variant="secondary-destructive" disabled={busy === order.id} onClick={() => (setReason(""), setRefusal({ order, kind: "reject" }))}>
                            Reject
                          </Button>
                          <Button size="sm" variant="primary" loading={busy === order.id} disabled={busy === order.id} onClick={() => approve(order)}>
                            Approve
                          </Button>
                        </>
                      )}
                      {order.status === "RESERVED" && order.paymentType === "DOWN" && (
                        <Button size="sm" variant="primary" loading={busy === order.id} disabled={busy === order.id} onClick={() => act(order, () => balanceReceivedAction(order.id), "Balance saved.")}>
                          Balance received
                        </Button>
                      )}
                      {order.status === "PAID" && (
                        <Button size="sm" variant="primary" loading={busy === order.id} disabled={busy === order.id} onClick={() => act(order, () => completeOrderAction(order.id), "Order marked done.")}>
                          Mark done (picked up)
                        </Button>
                      )}
                      {["AWAITING_PAYMENT", "CHECKING", "REJECTED", "RESERVED", "PAID"].includes(order.status) && (
                        <Button size="sm" variant="ghost" disabled={busy === order.id} onClick={() => (setReason(""), setRefusal({ order, kind: "cancel" }))}>
                          Cancel order
                        </Button>
                      )}
                    </div>

                    {order.history.length > 0 && (
                      <details className="text-sm">
                        <summary className="cursor-pointer text-kumo-subtle hover:text-kumo-default">History</summary>
                        <ul className="mt-2 space-y-1 text-kumo-subtle">
                          {order.history.map((h, i) => (
                            <li key={i}>
                              {formatPHDateTime(h.createdAt)}, {ACTION_WORDS[h.action] ?? h.action}
                              {h.actorName ? ` by ${h.actorName}` : ""}
                              {h.note ? `: ${h.note}` : ""}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </>
      )}

      <AdminDialog
        open={receipt !== null}
        onClose={() => setReceipt(null)}
        size="lg"
        title="Receipt"
        description={receipt ? `${receipt.order.orderNumber}, ${peso(receipt.order.amountDue)}` : undefined}
      >
        {receipt?.error ? (
          <Banner variant="error" description={receipt.error} />
        ) : receipt?.url ? (
          <ProofImage url={receipt.url} />
        ) : (
          <div className="flex justify-center py-10">
            <Loader />
          </div>
        )}
      </AdminDialog>

      <AdminDialog
        open={refusal !== null}
        onClose={() => setRefusal(null)}
        title={refusal?.kind === "reject" ? "Reject this receipt" : "Cancel this order"}
        description={refusal ? `${refusal.order.orderNumber}, ${refusal.order.productName}` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRefusal(null)}>
              Back
            </Button>
            <Button variant="destructive" disabled={reason.trim().length < 3} onClick={submitRefusal}>
              {refusal?.kind === "reject" ? "Reject receipt" : "Cancel order"}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-kumo-subtle">
            {refusal?.kind === "reject"
              ? "The shopper sees this reason and can send a new receipt."
              : "The shopper is told why. Pieces already taken off your stock are put back."}
          </p>
          {refusal?.kind === "reject" && (
            <div className="flex flex-wrap gap-2">
              {ORDER_REJECT_REASONS.map((r) => (
                <Button key={r} size="sm" variant="secondary" onClick={() => setReason(r)}>
                  {r}
                </Button>
              ))}
            </div>
          )}
          <InputArea label="Reason" value={reason} onValueChange={setReason} maxLength={300} rows={3} className="w-full" />
        </div>
      </AdminDialog>
    </AdminPage>
  );
}
