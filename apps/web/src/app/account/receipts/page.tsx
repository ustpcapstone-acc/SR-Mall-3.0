"use client";

import { useState } from "react";
import { Button } from "@cloudflare/kumo";
import { AdminPage, EmptyNote, Panel, SearchField } from "@/components/admin/page-kit";
import { LoadError, Waiting } from "@/components/account/account-data";
import { ReceiptDialog } from "@/components/account/receipt-dialog";
import { listMyReceiptsAction } from "@/app/actions/order-receipts";
import { receiptStanding, type OrderReceipt } from "@/lib/order-receipt";
import { peso } from "@/lib/shop-orders";
import { formatPHDate } from "@/lib/ph-date";
import { useServerData } from "@/lib/use-server-page";

/** How many are added each time. */
const STEP = 20;

export default function AccountReceiptsPage() {
  const { data, error, reload } = useServerData(null, listMyReceiptsAction, null, { live: true });
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(STEP);
  const [open, setOpen] = useState<OrderReceipt | null>(null);

  const words = search.trim().toLowerCase();
  const found = (data ?? []).filter((r) => `${r.shopName} ${r.productName} ${r.number}`.toLowerCase().includes(words));

  return (
    <AdminPage title="Receipts" description="One for every order a shop received your payment for. Open it to see the details or save it as a PDF.">
      {error && !data ? (
        <LoadError error={error} onRetry={reload} />
      ) : !data ? (
        <Waiting />
      ) : (
        <Panel flush>
          {data.length > 5 && (
            <div className="border-b border-kumo-line p-4 sm:px-5">
              <SearchField value={search} onChange={setSearch} placeholder="Search shop, item or order number" className="sm:w-96" />
            </div>
          )}
          {data.length === 0 ? (
            <EmptyNote title="No receipts yet">After a shop accepts your payment, the receipt appears here.</EmptyNote>
          ) : found.length === 0 ? (
            <EmptyNote title="Nothing matches your search">Try the shop, the item or the order number.</EmptyNote>
          ) : (
            <ul className="divide-y divide-kumo-line">
              {found.slice(0, shown).map((r) => (
                <li key={r.orderId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-kumo-default wrap-anywhere">
                      {r.quantity} x {r.productName}, {r.shopName}
                    </p>
                    <p className="text-sm text-kumo-subtle">
                      {r.number}, {formatPHDate(r.paidAt)}. {receiptStanding(r)}
                    </p>
                  </div>
                  <div className="flex items-center gap-4">
                    <span className="text-sm font-semibold tabular-nums text-kumo-default">{peso(r.paid)}</span>
                    <Button size="sm" variant="secondary" onClick={() => setOpen(r)} aria-label={`View receipt ${r.number}`}>
                      View
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {found.length > shown && (
            <div className="flex justify-center border-t border-kumo-line p-4">
              <Button variant="secondary" onClick={() => setShown((n) => n + STEP)}>
                Show more
              </Button>
            </div>
          )}
        </Panel>
      )}
      {open && <ReceiptDialog receipt={open} onClose={() => setOpen(null)} />}
    </AdminPage>
  );
}
