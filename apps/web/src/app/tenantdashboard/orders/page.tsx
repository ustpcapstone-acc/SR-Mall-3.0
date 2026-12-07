"use client";

/**
 * Orders: what shoppers reserved or bought from the shop. The shop checks each
 * receipt (like the mall office checks a rent payment), and approving takes the
 * pieces off the stock. Payment settings hold the GCash details and switches.
 */
import { useEffect, useState } from "react";
import { Banner, Button, Input, Loader } from "@cloudflare/kumo";
import { AdminPage, EmptyNote, PageTabs, Panel } from "@/components/admin/page-kit";
import { OrderList } from "@/components/tenant/order-list";
import { OrderSettings } from "@/components/tenant/order-settings";
import { getOrdersAction } from "@/app/actions/shop-orders";
import { searchOrders, type OrderStatus } from "@/lib/shop-orders";
import { useServerData } from "@/lib/use-server-page";

type Tab = "check" | "reserved" | "waiting" | "refunds" | "history" | "settings";

const TAB_STATUSES: Record<Exclude<Tab, "settings" | "refunds">, OrderStatus[]> = {
  check: ["CHECKING"],
  reserved: ["RESERVED", "PAID"],
  waiting: ["AWAITING_PAYMENT", "REJECTED"],
  history: ["COMPLETED", "CANCELLED", "EXPIRED"],
};

export default function OrdersPage() {
  const { data, error, loading, reload } = useServerData(null, getOrdersAction, null, { live: true });
  const [tab, setTab] = useState<Tab>("check");
  const [query, setQuery] = useState("");

  // Links from the Overview calendar open the page already searching, or on a tab.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setQuery(params.get("q") ?? "");
    if (params.get("tab") === "reserved") setTab("reserved");
  }, []);

  const orders = data?.orders ?? [];
  const inTab = (t: Exclude<Tab, "settings">) => orders.filter((o) => (t === "refunds" ? o.refund?.status === "DUE" : TAB_STATUSES[t].includes(o.status)));
  const searching = query.trim() !== "";
  // Orders arrive newest first. Whoever has waited longest goes on top of the waiting lists.
  const shown = searching ? searchOrders(orders, query) : tab === "settings" ? [] : tab === "history" ? inTab(tab) : [...inTab(tab)].reverse();
  const manyShops = new Set(orders.map((o) => o.shopName)).size > 1;

  const tabs = [
    { value: "check", label: `To check (${inTab("check").length})` },
    { value: "reserved", label: `Reserved (${inTab("reserved").length})` },
    { value: "waiting", label: `Waiting for payment (${inTab("waiting").length})` },
    { value: "refunds", label: `Refunds (${inTab("refunds").length})` },
    { value: "history", label: "History" },
    { value: "settings", label: "Payment settings" },
  ];

  const empty: Record<Exclude<Tab, "settings">, [string, string]> = {
    check: ["No receipts to check", "When a shopper sends a receipt, it shows here."],
    reserved: ["Nothing reserved", "Orders you approved show here until they are picked up."],
    waiting: ["No one is waiting to pay", "Orders where the shopper has not sent a receipt yet show here."],
    refunds: ["No refunds to send", "Cancelled orders that still owe the shopper money show here."],
    history: ["No finished orders yet", "Done, cancelled and expired orders show here."],
  };

  return (
    <AdminPage title="Orders" description="Reservations and payments from shoppers. Check each receipt, then approve it.">
      <Input
        aria-label="Search all orders"
        type="search"
        placeholder="Search name, order number, product or reference"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="w-full sm:w-96"
      />
      {!searching && <PageTabs value={tab} onValueChange={(v) => setTab(v as Tab)} tabs={tabs} />}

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
      ) : searching ? (
        <>
          <p className="text-sm text-kumo-subtle" role="status">
            {shown.length} {shown.length === 1 ? "order" : "orders"} found in all tabs
          </p>
          <Panel flush>
            {shown.length === 0 ? (
              <EmptyNote title="No order matches">Check the spelling, or search a shorter part of it.</EmptyNote>
            ) : (
              <OrderList orders={shown} manyShops={manyShops} reload={reload} />
            )}
          </Panel>
        </>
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
              <OrderList orders={shown} manyShops={manyShops} reload={reload} />
            )}
          </Panel>
        </>
      )}
    </AdminPage>
  );
}
