"use client";

/** Tenant top bar: find any order from any page and act on it there. */
import { useEffect, useState } from "react";
import { Banner, Button, Input, Loader } from "@cloudflare/kumo";
import { MagnifyingGlass } from "@phosphor-icons/react";
import { AdminDialog, EmptyNote } from "@/components/admin/page-kit";
import { OrderList } from "@/components/tenant/order-list";
import { getOrdersAction } from "@/app/actions/shop-orders";
import { loadWorkspaces } from "@/lib/use-workspaces";
import { useAuth } from "@/app/providers";
import { searchOrders } from "@/lib/shop-orders";
import { staffCanOpen } from "@/lib/tenant-permissions";
import { useServerData } from "@/lib/use-server-page";

function Finder() {
  const { data, error, reload } = useServerData(null, getOrdersAction, null, { live: true });
  const [query, setQuery] = useState("");
  const found = data ? searchOrders(data.orders, query) : [];

  return (
    <div className="space-y-3">
      <Input
        aria-label="Search orders"
        type="search"
        autoFocus
        placeholder="Name, order number, product or reference"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="w-full"
      />
      {error && <Banner variant="error" description={error} />}
      {!data ? (
        !error && (
          <div className="flex justify-center py-8">
            <Loader />
          </div>
        )
      ) : !query.trim() ? (
        <p className="text-sm text-kumo-subtle">Type to find an order. You can approve it or mark it paid from here.</p>
      ) : found.length === 0 ? (
        <EmptyNote title="No order matches">Check the spelling, or search a shorter part of it.</EmptyNote>
      ) : (
        <>
          <p className="text-sm text-kumo-subtle" role="status">
            {found.length > 10 ? `Showing 10 of ${found.length}. Type more to narrow it.` : `${found.length} found`}
          </p>
          <div className="-mx-4 sm:-mx-5">
            <OrderList orders={found.slice(0, 10)} manyShops={new Set(data.orders.map((o) => o.shopName)).size > 1} reload={reload} />
          </div>
        </>
      )}
    </div>
  );
}

export function FindOrderButton() {
  const { user } = useAuth();
  const [allowed, setAllowed] = useState(false);
  const [open, setOpen] = useState(false);

  // Store staff see it only when their role opens Orders. The server checks again.
  useEffect(() => {
    let alive = true;
    loadWorkspaces(user?.id)
      .then((res) => {
        if (!alive || !res.success) return;
        const staff = res.data.staffPermissions;
        setAllowed(!staff || staffCanOpen(staff, "/tenantdashboard/orders"));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [user?.id]);

  if (!allowed) return null;

  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)} title="Find order" aria-label="Find order" icon={<MagnifyingGlass />}>
        <span className="hidden text-sm font-medium lg:inline">Find order</span>
      </Button>
      <AdminDialog open={open} onClose={() => setOpen(false)} size="lg" title="Find order">
        {open && <Finder />}
      </AdminDialog>
    </>
  );
}
