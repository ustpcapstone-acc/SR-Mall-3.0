"use client";

/**
 * The shop's products: short rows that can be searched, filtered and reordered,
 * each edited in a dialog. Changes stay on this page until the shop saves.
 */
import { systemNow } from "@/lib/clock";
import { useState } from "react";
import { Button, Input, InputArea, Select, cn } from "@cloudflare/kumo";
import { ArrowDown, ArrowUp, CopySimple, DownloadSimple, MagnifyingGlass, Package, PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import { confirmAction } from "@/components/confirm-dialog";
import { AdminDialog, EmptyNote, Panel, Stat, StatRow } from "@/components/admin/page-kit";
import { EditableSelect } from "@/components/editable-select";
import { StockEditor } from "@/components/storefront/stock-editor";
import { UploadBox } from "@/components/storefront/upload-box";
import { realPicture } from "@/lib/media";
import { toPHDateInput } from "@/lib/ph-date";
import { formatPrice } from "@/lib/price";
import {
  LOW_STOCK_AT,
  PRODUCT_STATUS_OPTIONS,
  availabilityLabel,
  copyProduct,
  inventoryCsv,
  isOutOfStock,
  moveItem,
  productWarnings,
  stockChange,
  stockCount,
  stockState,
  stockSummary,
  stockText,
  toggleStock,
  type StockState,
} from "@/lib/products";
import type { StoreProduct } from "@/types/storefront";

const ALL = "ALL";

type StockFilter = typeof ALL | "LOW" | "OUT" | "NONE";

const STOCK_FILTERS: Record<StockFilter, string> = { ALL: "All stock", LOW: "Low stock", OUT: "Out of stock", NONE: "Not counted" };

const STOCK_TONE: Record<StockState, string> = {
  OK: "text-kumo-success",
  LOW: "font-medium text-kumo-warning",
  OUT: "font-medium text-kumo-danger",
  NONE: "",
  HIDDEN: "",
};

export const newId = () =>
  typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 11);

/** Nothing typed or uploaded yet. */
const isBlank = (p: StoreProduct) =>
  !p.name.trim() && !p.price.trim() && !p.description.trim() && !p.image_url && p.stock == null;

export function ProductList({
  products,
  categories,
  defaultCategory,
  onChange,
  upload,
}: {
  products: StoreProduct[];
  categories: readonly string[];
  /** The category a new product starts with. */
  defaultCategory: string;
  /** Applies a change to the latest list, so a slow upload can't undo other edits. */
  onChange: (change: (list: StoreProduct[]) => StoreProduct[]) => void;
  /** Saves a picture and returns its address, or null if it failed. */
  upload: (file: File) => Promise<string | null>;
}) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState(ALL);
  const [stockFilter, setStockFilter] = useState<StockFilter>(ALL);
  /** The product in the dialog. Kept after closing, so the form stays while it fades out. */
  const [openId, setOpenId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  /** The product made by Add Item, dropped again if it is closed still blank. */
  const [addedId, setAddedId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const used = [...new Set(products.map((p) => p.category).filter((c): c is string => !!c))].sort();
  // A filter whose last product just changed category falls back to everything.
  const filter = used.includes(category) ? category : ALL;
  const words = search.trim().toLowerCase();
  const filtering = words !== "" || filter !== ALL || stockFilter !== ALL;
  const shown = products.filter(
    (p) =>
      (filter === ALL || p.category === filter) &&
      (stockFilter === ALL || stockState(p) === stockFilter) &&
      (!words || `${p.name} ${p.description}`.toLowerCase().includes(words)),
  );
  const summary = stockSummary(products);
  const filterItems = { [ALL]: "All categories", ...Object.fromEntries(used.map((c) => [c, c])) };
  const toFix = products.filter((p) => productWarnings(p).length).length;

  const update = (id: string, patch: Partial<StoreProduct>) =>
    onChange((list) => list.map((p) => (p.id === id ? { ...p, ...patch } : p)));

  /** A new count, or one more or less, worked out from the latest list. */
  const count = (id: string, to: number | ((now: number) => number)) =>
    onChange((list) =>
      list.map((p) => (p.id === id ? { ...p, ...stockChange(p, typeof to === "function" ? to(stockCount(p) ?? 0) : to) } : p)),
    );

  const download = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([inventoryCsv(products)], { type: "text/csv;charset=utf-8" }));
    link.download = `SR-Mall-Inventory-${toPHDateInput(systemNow())}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const editing = products.find((p) => p.id === openId);

  const close = () => {
    if (editing && editing.id === addedId && !uploading && isBlank(editing)) {
      onChange((list) => list.filter((p) => p.id !== editing.id));
    }
    setOpen(false);
  };

  const edit = (id: string, added = false) => {
    setAddedId(added ? id : null);
    setOpenId(id);
    setOpen(true);
  };

  const add = () => {
    const product: StoreProduct = { id: newId(), name: "", description: "", price: "", image_url: "", category: defaultCategory };
    onChange((list) => [product, ...list]);
    setSearch("");
    setCategory(ALL);
    edit(product.id, true);
  };

  const duplicate = (product: StoreProduct) => {
    const copy = copyProduct(product, newId());
    onChange((list) => {
      const at = list.findIndex((p) => p.id === product.id);
      return at < 0 ? list : [...list.slice(0, at + 1), copy, ...list.slice(at + 1)];
    });
    edit(copy.id);
  };

  const remove = async (product: StoreProduct) => {
    const ok = await confirmAction({
      title: `Remove ${product.name.trim() || "this product"}?`,
      description: "It leaves your shop when you save your changes.",
      confirmLabel: "Remove product",
    });
    if (ok) onChange((list) => list.filter((p) => p.id !== product.id));
  };

  return (
    <>
      <Panel
        title="Products"
        description="Items shown on your shop page and the mall's Products page. Changes go live when you save."
        actions={
          <>
            {products.length > 0 && (
              <Button variant="secondary" icon={<DownloadSimple />} onClick={download}>
                Download inventory
              </Button>
            )}
            <Button variant="primary" icon={<Plus />} onClick={add}>
              Add Item
            </Button>
          </>
        }
      >
        {products.length === 0 ? (
          <EmptyNote title="No products listed">Add products to show them on your public storefront.</EmptyNote>
        ) : (
          <div className="space-y-3">
            <StatRow>
              <Stat label="Products" value={summary.total} hint={summary.HIDDEN ? `${summary.HIDDEN} hidden from shoppers` : undefined} />
              <Stat
                label="Units in stock"
                value={summary.units.toLocaleString("en-PH")}
                hint={summary.NONE ? `${summary.NONE} not counted` : "All counted"}
              />
              <Stat
                label="Low stock"
                value={summary.LOW}
                hint={`${LOW_STOCK_AT} or fewer left`}
                tone={summary.LOW ? "warning" : "default"}
                active={stockFilter === "LOW"}
                onClick={() => setStockFilter(stockFilter === "LOW" ? ALL : "LOW")}
              />
              <Stat
                label="Out of stock"
                value={summary.OUT}
                tone={summary.OUT ? "danger" : "default"}
                active={stockFilter === "OUT"}
                onClick={() => setStockFilter(stockFilter === "OUT" ? ALL : "OUT")}
              />
            </StatRow>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative min-w-0 flex-1">
                <MagnifyingGlass aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-kumo-subtle" />
                <Input
                  aria-label="Search your products"
                  type="search"
                  placeholder="Search your products"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full pl-9"
                />
              </div>
              <Select aria-label="Stock filter" value={stockFilter} items={STOCK_FILTERS} onValueChange={(v) => setStockFilter((v as StockFilter) || ALL)} className="sm:w-44">
                {Object.entries(STOCK_FILTERS).map(([value, label]) => (
                  <Select.Option key={value} value={value}>
                    {label}
                  </Select.Option>
                ))}
              </Select>
              {used.length > 1 && (
                <Select aria-label="Category filter" value={filter} items={filterItems} onValueChange={(v) => setCategory((v as string) || ALL)} className="sm:w-52">
                  {Object.entries(filterItems).map(([value, label]) => (
                    <Select.Option key={value} value={value}>
                      {label}
                    </Select.Option>
                  ))}
                </Select>
              )}
            </div>
            <p className="text-sm text-kumo-subtle" aria-live="polite">
              {filtering ? `Showing ${shown.length} of ${products.length}` : `${products.length} product${products.length === 1 ? "" : "s"}`}
              {toFix ? <span className="text-kumo-warning">{`, ${toFix} need${toFix === 1 ? "s" : ""} attention`}</span> : null}
            </p>

            {shown.length === 0 ? (
              <EmptyNote title="No products match">Try another word or category.</EmptyNote>
            ) : (
              <ul className="divide-y divide-kumo-line rounded-lg border border-kumo-line">
                {shown.map((product) => {
                  const index = products.findIndex((p) => p.id === product.id);
                  const name = product.name.trim() || "Unnamed product";
                  const warnings = productWarnings(product);
                  const hidden = product.status === "HIDDEN";
                  const out = isOutOfStock(product);
                  const picture = realPicture(product.image_url);
                  return (
                    <li key={product.id} className="p-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-kumo-recessed text-kumo-subtle">
                          {picture ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={picture} alt="" className="absolute inset-0 size-full object-cover" />
                          ) : (
                            <Package size={22} aria-hidden />
                          )}
                        </span>
                        <div className="min-w-0 flex-1 basis-40">
                          <p className="text-sm font-semibold text-kumo-default wrap-anywhere">{name}</p>
                          <p className="text-sm text-kumo-subtle">
                            {formatPrice(product.price) || "Ask for price"},{" "}
                            <span className={STOCK_TONE[stockState(product)]}>{stockText(product)}</span>
                            {product.category ? `, ${product.category}` : ""}
                          </p>
                          {warnings.length > 0 && <p className="text-sm text-kumo-warning">{warnings.join(" ")}</p>}
                        </div>
                        <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
                          <StockEditor
                            value={stockCount(product)}
                            name={name}
                            onSet={(n) => count(product.id, n)}
                            onStep={(by) => count(product.id, (now) => now + by)}
                          />
                          {!hidden && (
                            <Button size="sm" variant="secondary" onClick={() => update(product.id, toggleStock(product))}>
                              {out ? "Back in stock" : "Out of stock"}
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="secondary"
                            shape="square"
                            icon={<ArrowUp />}
                            aria-label={`Move ${name} up`}
                            disabled={filtering || index === 0}
                            onClick={() => onChange((list) => moveItem(list, product.id, -1))}
                          />
                          <Button
                            size="sm"
                            variant="secondary"
                            shape="square"
                            icon={<ArrowDown />}
                            aria-label={`Move ${name} down`}
                            disabled={filtering || index === products.length - 1}
                            onClick={() => onChange((list) => moveItem(list, product.id, 1))}
                          />
                          <Button size="sm" variant="secondary" shape="square" icon={<CopySimple />} aria-label={`Duplicate ${name}`} onClick={() => duplicate(product)} />
                          <Button size="sm" variant="secondary-destructive" shape="square" icon={<Trash />} aria-label={`Remove ${name}`} onClick={() => void remove(product)} />
                          <Button size="sm" variant="secondary" icon={<PencilSimple />} onClick={() => edit(product.id)}>
                            Edit
                          </Button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {filtering && <p className="text-sm text-kumo-subtle">Clear the search and filter to change the order.</p>}
          </div>
        )}
      </Panel>
      <AdminDialog
        open={open && !!editing}
        onClose={close}
        title={openId === addedId ? "Add product" : "Edit product"}
        description="Click Done, then Save & Sync to show the changes to shoppers."
        footer={
          <Button variant="primary" loading={uploading} disabled={uploading} onClick={close}>
            {uploading ? "Uploading..." : "Done"}
          </Button>
        }
      >
        {editing && (
          <>
            {productWarnings(editing).length > 0 && (
              <ul className="mb-3 space-y-1 text-sm text-kumo-warning">
                {productWarnings(editing).map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
            <div className="flex flex-col gap-4 sm:flex-row">
              <UploadBox
                url={realPicture(editing.image_url) ?? ""}
                accept="image/*"
                label="Add photo"
                alt={editing.name || "Product photo"}
                className="size-28 sm:size-32"
                onFile={async (file) => {
                  const id = editing.id;
                  setUploading(true);
                  const url = await upload(file);
                  setUploading(false);
                  if (url) update(id, { image_url: url });
                }}
              />
              <div className="grid min-w-0 flex-1 items-start gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Input
                    label="Product name"
                    value={editing.name}
                    onChange={(e) => update(editing.id, { name: e.target.value })}
                    placeholder="e.g. Leather Jacket"
                    className="w-full"
                  />
                </div>
                <Input
                  label="Price (₱)"
                  inputMode="decimal"
                  value={editing.price}
                  onChange={(e) => update(editing.id, { price: e.target.value })}
                  placeholder="e.g. 250"
                  description={`Shoppers see: ${formatPrice(editing.price) || "Ask for price"}`}
                  className="w-full"
                />
                <Input
                  label="Stock"
                  type="number"
                  min={0}
                  step={1}
                  inputMode="numeric"
                  value={editing.stock ?? ""}
                  onChange={(e) =>
                    update(editing.id, {
                      stock: e.target.value === "" ? null : Math.max(0, Math.floor(Number(e.target.value) || 0)),
                    })
                  }
                  placeholder="e.g. 25"
                  description="Leave empty if you don't count it."
                  className="w-full"
                />
                <EditableSelect
                  label="Category"
                  placeholder="Choose or type"
                  options={categories}
                  value={editing.category || ""}
                  onChange={(value) => update(editing.id, { category: value })}
                  className="w-full"
                />
                <Select
                  label="Status"
                  description={
                    editing.status === "HIDDEN"
                      ? "Not shown to shoppers."
                      : isOutOfStock(editing)
                        ? "Shown with an Out of stock note."
                        : `Shown to shoppers. ${availabilityLabel(editing)}.`
                  }
                  value={editing.status || "AVAILABLE"}
                  items={Object.fromEntries(PRODUCT_STATUS_OPTIONS.map((o) => [o.value, o.label]))}
                  onValueChange={(v) => v != null && update(editing.id, { status: v as StoreProduct["status"] })}
                  className="w-full"
                >
                  {PRODUCT_STATUS_OPTIONS.map((o) => (
                    <Select.Option key={o.value} value={o.value}>
                      {o.label}
                    </Select.Option>
                  ))}
                </Select>
                <div className="sm:col-span-2">
                  <InputArea
                    label="Description"
                    value={editing.description}
                    onValueChange={(v) => update(editing.id, { description: v })}
                    rows={2}
                    placeholder="Short product description"
                    className="w-full"
                  />
                </div>
              </div>
            </div>
          </>
        )}
      </AdminDialog>
    </>
  );
}
