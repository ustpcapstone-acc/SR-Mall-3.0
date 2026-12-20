"use client";

import { systemNow } from "@/lib/clock";
import { useState } from "react";
import { toast } from "sonner";
import { Button, Loader, cn } from "@cloudflare/kumo";
import { Trash } from "@phosphor-icons/react";
import { deleteAdminPostSaleAction, getAllPostSalesAction, updateAdminPostSaleAction } from "@/app/actions/tenant";
import { confirmAction } from "@/components/confirm-dialog";
import { FileButton, Thumb } from "@/components/admin/media";
import { EmptyNote, Panel } from "@/components/admin/page-kit";
import { formatSaleDate, isSaleActive, saleEndsAt, saleStartsAt, saleState } from "@/lib/post-sales";
import { useServerData } from "@/lib/use-server-page";

/** Ad Scheduler → the sale posts tenant shops have put on the public site. */
export function ShopSalesPanel() {
  const { data, error, loading, reload } = useServerData(null, getAllPostSalesAction, null, { live: true });
  /** The post being changed or deleted. */
  const [busy, setBusy] = useState<string | null>(null);

  const all: any[] = data ?? [];
  // Running sales, then ended ones (no longer on the public page), see lib/post-sales.
  const active = all.filter((s) => isSaleActive(s));
  const waiting = all.filter((s) => saleState(s) === "SCHEDULED").sort((x, y) => saleStartsAt(x).getTime() - saleStartsAt(y).getTime());
  const past = all.filter((s) => saleState(s) === "ENDED").sort((x, y) => saleEndsAt(y).getTime() - saleEndsAt(x).getTime());

  const remove = async (sale: any) => {
    const ok = await confirmAction({
      title: "Delete this shop's sale post?",
      description: "It is removed from the public site and can't be restored.",
      confirmLabel: "Delete post",
    });
    if (!ok) return;
    setBusy(sale.id);
    try {
      const result = await deleteAdminPostSaleAction(sale.tenantId, sale.id);
      if (result.success) toast.success("Shop sale deleted");
      else toast.error("Failed to delete post sale");
    } catch (e) {
      console.error("Error deleting post sale:", e);
      toast.error("Failed to delete post sale");
    } finally {
      setBusy(null);
      void reload();
    }
  };

  const changeMedia = async (sale: any, event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy(sale.id);
    try {
      const { getCloudStorageProvider } = await import("@/lib/cloud-storage");
      const uploaded = await getCloudStorageProvider().uploadFile(file, "postsales");
      const result = await updateAdminPostSaleAction(sale.tenantId, sale.id, uploaded.url, sale.title);
      if (result.success) toast.success("Post sale media updated");
      else toast.error("Failed to update post sale media");
    } catch (e) {
      console.error("Error updating media:", e);
      toast.error("Failed to upload media");
    } finally {
      setBusy(null);
      void reload();
    }
  };

  const grid = (sales: any[]) => (
    <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {sales.map((sale) => (
        <li
          key={sale.id}
          className={cn("flex flex-col overflow-hidden rounded-lg border border-kumo-line", saleState(sale) === "ENDED" && "opacity-70")}
        >
          <Thumb url={sale.image_url} alt={sale.title} />
          <div className="flex flex-1 flex-col gap-1 p-4">
            <h3 className="text-base font-semibold text-kumo-default wrap-anywhere">{sale.title}</h3>
            <p className="text-sm text-kumo-subtle">{sale.shopName}</p>
            <p className="text-sm text-kumo-subtle">
              Posted {formatSaleDate(new Date(sale.date || systemNow()))},{" "}
              <span className={cn("font-medium", isSaleActive(sale) ? "text-kumo-success" : "text-kumo-warning")}>
                {saleState(sale) === "SCHEDULED"
                  ? `starts ${formatSaleDate(saleStartsAt(sale))}`
                  : `${isSaleActive(sale) ? "ends" : "ended"} ${formatSaleDate(saleEndsAt(sale))}`}
              </span>
            </p>
            <div className="mt-auto flex flex-wrap items-center justify-end gap-2 pt-3">
              {busy === sale.id && <Loader />}
              <FileButton accept="image/*,video/*" disabled={busy !== null} onChange={(e) => changeMedia(sale, e)}>
                Change media
              </FileButton>
              <Button size="sm" variant="secondary-destructive" icon={<Trash />} disabled={busy !== null} onClick={() => remove(sale)}>
                Delete
              </Button>
            </div>
          </div>
        </li>
      ))}
    </ul>
  );

  return (
    <Panel title="Shop sales monitoring" description="Manage tenant promotional posts and sales announcements">
      {error && (
        <div role="alert" className="mb-4 flex flex-wrap items-center gap-3">
          <p className="text-sm text-kumo-danger">{error}</p>
          <Button size="sm" variant="secondary" onClick={reload}>
            Try again
          </Button>
        </div>
      )}
      {!data ? (
        loading && (
          <div className="flex justify-center py-16">
            <Loader />
          </div>
        )
      ) : (
        <div className="space-y-6">
          {active.length === 0 ? (
            <EmptyNote title="No active posts">
              {all.length === 0 ? "Tenants haven't posted any sales yet." : "No sales are running right now."}
            </EmptyNote>
          ) : (
            grid(active)
          )}
          {waiting.length > 0 && (
            <section className="space-y-3 border-t border-kumo-line pt-4">
              <h3 className="text-base font-semibold text-kumo-default">
                Scheduled shop sales <span className="text-sm font-normal text-kumo-subtle">(not on the public page yet)</span>
              </h3>
              {grid(waiting)}
            </section>
          )}
          {past.length > 0 && (
            <section className="space-y-3 border-t border-kumo-line pt-4">
              <h3 className="text-base font-semibold text-kumo-default">
                Past shop sales <span className="text-sm font-normal text-kumo-subtle">(no longer shown on the public page)</span>
              </h3>
              {grid(past)}
            </section>
          )}
        </div>
      )}
    </Panel>
  );
}
