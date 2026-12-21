"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Button, Input, InputArea, Loader, Switch } from "@cloudflare/kumo";
import { Camera, Eye, FloppyDisk, Trash, UploadSimple } from "@phosphor-icons/react";
import { AdminDialog, AdminPage, EmptyNote, PageTabs, Panel } from "@/components/admin/page-kit";
import { DigitalStorefront, PostSale, StoreProduct } from "@/types/storefront";
import {
  updateStorefrontAction,
  getStorefrontAction,
  setShopOpenAction,
} from "@/app/actions/tenant";
import { realPicture } from "@/lib/media";
import { useAuth } from "@/app/providers";
import { useDraft } from "@/lib/drafts/use-draft";
import { DraftNote } from "@/components/drafts/draft-note";
import { productWarnings } from "@/lib/products";
import { saleWarnings } from "@/lib/post-sales";
import { ProductList, newId } from "@/components/storefront/product-list";
import { SaleList } from "@/components/storefront/sale-list";
import { ShopCard } from "@/components/shop-card";
import { EditableSelect } from "@/components/editable-select";

const STORE_CATEGORIES = [
  "Fashion",
  "Sports Equipment",
  "Electronics",
  "Food & Dining",
  "Health & Beauty",
  "School Supplies",
  "Play Area",
  "Services",
  "Home & Lifestyle",
  "Entertainment",
  "Mall Events",
  "Others",
];

// Matches the filter buttons on the public /products page.
const PRODUCT_CATEGORIES = ["Food", "Fashion", "Outfit", "Sports", "Electronics", "Living", "Beauty", "Others"];

// Sensible default for a new item, based on the store's own category.
const defaultProductCategory = (storeCategory?: string | null) =>
  ({
    Fashion: "Fashion",
    "Sports Equipment": "Sports",
    Electronics: "Electronics",
    "Food & Dining": "Food",
    "Health & Beauty": "Beauty",
    "Home & Lifestyle": "Living",
  })[storeCategory || ""] || "";

const getGalleryUrls = (galleryUrls: string[] | null | undefined): string[] =>
  Array.isArray(galleryUrls) ? galleryUrls : [];

export default function DigitalStorefrontPage() {
  const { user, isAuthenticated, login } = useAuth();

  const [profile, setProfile] = useState<Partial<DigitalStorefront>>({
    shop_name: "",
    unit_id: "",
    is_open: true,
    description: "",
    logo_url: null,
    gallery_urls: [],
    products: [],
  });

  /** The shop as last saved, to tell unsaved edits apart. */
  const [savedProfile, setSavedProfile] = useState<Partial<DigitalStorefront> | null>(null);
  const draft = useDraft({
    form: "tenant.storefront",
    workspace: true,
    enabled: Boolean(savedProfile),
    editing: true,
    value: savedProfile ? profile : null,
    initial: savedProfile,
    onRestore: (saved) => saved && setProfile(saved),
  });

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [activeTab, setActiveTab] = useState<
    "identity" | "gallery" | "catalog" | "postsales"
  >("identity");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  const showToast = (msg: string, type: "success" | "error") => {
    if (type === "success") toast.success(msg);
    else toast.error(msg);
  };

  useEffect(() => {
    if (!isAuthenticated) {
      login(
        "00000000-0000-0000-0000-000000000001",
        "Demo Tenant",
        "tenant@mock.com",
      );
    }
  }, [isAuthenticated, login]);

  useEffect(() => {
    async function loadData() {
      if (user?.id) {
        const res = await getStorefrontAction(user.id);
        if (res.success && res.data) {
          // Every row needs an id of its own to be edited; very old ones may lack it.
          const withIds = <T extends { id?: string }>(list: T[] | undefined) => (list ?? []).map((x) => (x.id ? x : { ...x, id: newId() }));
          const data = { ...res.data, products: withIds(res.data.products), post_sales: withIds(res.data.post_sales) };
          setProfile(data);
          setSavedProfile(data);
        }
        setLoading(false);
      }
    }
    if (isAuthenticated) loadData();
  }, [user?.id, isAuthenticated]);

  const handleSave = async () => {
    if (!user?.id) return;
    if (uploading) {
      showToast("Please wait for the image to finish uploading.", "error");
      return;
    }
    setSaving(true);
    const res = await draft.send(() => updateStorefrontAction(user.id, profile));
    if (!res) {
      setSaving(false);
      return;
    }
    if (res.success && res.data) {
      draft.clear();
      setProfile(res.data);
      setSavedProfile(res.data);
      const toFix =
        (res.data.products ?? []).filter((p) => productWarnings(p).length).length +
        (res.data.post_sales ?? []).filter((p) => saleWarnings(p).length).length;
      toast.success("Saved. Your changes are live on the mall website.", {
        description: toFix ? `${toFix} item${toFix === 1 ? "" : "s"} still need attention. See the notes under Products and Post Sales.` : undefined,
      });
      const kept = (res as { stockKept?: string[] }).stockKept ?? [];
      if (kept.length) {
        toast.info("An order changed some stock while you were editing", {
          description: `The newer number was kept for ${kept.slice(0, 3).join(", ")}${kept.length > 3 ? ` and ${kept.length - 3} more` : ""}.`,
        });
      }
    } else {
      showToast("Sync failed: " + (res.error || "Unknown error"), "error");
    }
    setSaving(false);
  };

  const switchOpen = async (open: boolean) => {
    if (!user?.id || switching) return;
    setSwitching(true);
    updateField("is_open", open);
    const res = await setShopOpenAction(user.id, profile.id || "", open).catch(() => ({
      success: false as const,
      error: "Couldn't change it. Check your connection.",
    }));
    setSwitching(false);
    if (res.success) {
      setSavedProfile((saved) => saved && { ...saved, is_open: open });
      toast.success(open ? "Shoppers now see your shop as open." : "Shoppers now see your shop as closed.");
    } else {
      updateField("is_open", !open);
      toast.error(res.error);
    }
  };

  const uploadFileToServer = async (file: File): Promise<string | null> => {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("folder", "storefront");
    try {
      const res = await fetch("/api/upload", { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok || !data.url) throw new Error(data.error || "Upload failed");
      return data.url;
    } catch (err: any) {
      showToast("Image upload failed: " + err.message, "error");
      return null;
    }
  };

  const handleImageUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    field: "logo_url" | "gallery_urls",
  ) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploading(true);
    const urls: string[] = [];
    for (const file of Array.from(files)) {
      const url = await uploadFileToServer(file);
      if (url) urls.push(url);
    }
    setUploading(false);
    if (urls.length === 0) return;
    if (field === "logo_url") {
      updateField("logo_url", urls[0]);
    } else {
      setProfile((prev) => ({
        ...prev,
        gallery_urls: [...(prev.gallery_urls || []), ...urls],
      }));
    }
  };

  const updateField = (field: keyof DigitalStorefront, value: any) =>
    setProfile((prev) => ({ ...prev, [field]: value }));

  // Changes are applied to the latest list, so a slow upload can't undo other edits.
  const changeProducts = (change: (list: StoreProduct[]) => StoreProduct[]) =>
    setProfile((prev) => ({ ...prev, products: change(prev.products ?? []) }));

  const changeSales = (change: (list: PostSale[]) => PostSale[]) =>
    setProfile((prev) => ({ ...prev, post_sales: change(prev.post_sales ?? []) }));

  /** One picture or video for a product or post. Saving waits until it is up. */
  const uploadMedia = async (file: File) => {
    setUploading(true);
    const url = await uploadFileToServer(file);
    setUploading(false);
    return url;
  };

  const galleryUrls = getGalleryUrls(profile.gallery_urls);
  const previewShop: DigitalStorefront = {
    id: "preview",
    shop_name: profile.shop_name || "Your Shop Name",
    unit_id: profile.unit_id || "L1-XXX",
    is_open: profile.is_open ?? true,
    description: profile.description || "Your brand bio goes here.",
    category: profile.category || "Fashion",
    // Only the shop's own pictures, exactly as shoppers will see them.
    logo_url: realPicture(profile.logo_url),
    gallery_urls: galleryUrls.filter((u) => realPicture(u)),
  };

  const TABS = [
    { value: "identity", label: "Brand Identity" },
    { value: "gallery", label: "Gallery" },
    { value: "catalog", label: "Products" },
    { value: "postsales", label: "Post Sales" },
  ];

  if (loading || !isAuthenticated) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <Loader size="lg" />
        <p className="text-sm text-kumo-subtle">Loading storefront...</p>
      </div>
    );
  }

  const products = profile.products ?? [];
  const sales = profile.post_sales ?? [];

  return (
    <AdminPage
      title="Digital Storefront"
      description="What shoppers see about your shop. Open or closed changes right away; other changes go live when you save."
      actions={
        <>
          <Switch
            label={profile.is_open ? "Shop is open" : "Shop is closed"}
            checked={!!profile.is_open}
            disabled={switching}
            onCheckedChange={(v) => void switchOpen(Boolean(v))}
          />
          <div className="lg:hidden">
            <Button variant="secondary" icon={<Eye />} onClick={() => setPreviewOpen(true)}>
              Preview
            </Button>
          </div>
          <Button variant="primary" icon={<FloppyDisk />} loading={saving} disabled={saving || uploading} onClick={handleSave}>
            {uploading ? "Uploading..." : "Save & Sync"}
          </Button>
        </>
      }
    >
      {/* Hidden file inputs */}
      <input type="file" hidden ref={logoInputRef} accept="image/*" onChange={(e) => handleImageUpload(e, "logo_url")} />
      <input type="file" hidden multiple ref={galleryInputRef} accept="image/*" onChange={(e) => handleImageUpload(e, "gallery_urls")} />

      <AdminDialog open={previewOpen} onClose={() => setPreviewOpen(false)} size="sm" title="Preview" description="Your shop card as shoppers see it.">
        <ShopCard shop={previewShop} />
      </AdminDialog>

      <div className="grid items-start gap-6 lg:grid-cols-12">
        <div className="min-w-0 space-y-4 lg:col-span-8">
          <PageTabs tabs={TABS} value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)} />
          <DraftNote draft={draft} />

          {activeTab === "identity" && (
            <Panel title="Brand identity" description="Logo, name and details shoppers use to find you.">
              <div className="space-y-5">
                <div className="flex flex-wrap items-center gap-4">
                  <span className="relative flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-kumo-line bg-kumo-recessed text-kumo-subtle">
                    {realPicture(profile.logo_url) ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={profile.logo_url!} alt="Your logo" className="absolute inset-0 size-full object-cover" />
                    ) : (
                      <Camera size={24} aria-hidden />
                    )}
                  </span>
                  <div>
                    <Button variant="secondary" icon={<UploadSimple />} disabled={uploading} onClick={() => logoInputRef.current?.click()}>
                      {profile.logo_url ? "Change logo" : "Upload logo"}
                    </Button>
                    <p className="mt-1.5 text-sm text-kumo-subtle">A square picture works best.</p>
                  </div>
                </div>

                <Input
                  label="Business name"
                  placeholder="e.g. Rizal Fashion Hub"
                  value={profile.shop_name || ""}
                  onChange={(e) => updateField("shop_name", e.target.value)}
                  className="w-full"
                />
                <InputArea
                  label="Description"
                  placeholder="Describe your store to customers"
                  value={profile.description || ""}
                  onValueChange={(v) => updateField("description", v)}
                  rows={4}
                  className="w-full"
                />
                <div className="grid items-start gap-4 sm:grid-cols-2">
                  <EditableSelect
                    label="Store category"
                    description="Helps shoppers find you in the mall directory."
                    options={STORE_CATEGORIES}
                    value={profile.category ?? "Fashion"}
                    onChange={(category) => updateField("category", category)}
                    className="w-full"
                  />
                  <Input
                    label="Unit"
                    description="Assigned by the mall office. Switch shops in the Workspace menu."
                    value={profile.unit_id || ""}
                    readOnly
                    className="w-full"
                  />
                </div>
                <p className="text-sm text-kumo-subtle">
                  Contact number and opening hours are in{" "}
                  <Link href="/tenantdashboard/profile-settings" className="font-medium text-kumo-link hover:underline">
                    Profile Settings
                  </Link>
                  .
                </p>
              </div>
            </Panel>
          )}

          {activeTab === "gallery" && (
            <Panel
              title="Store gallery"
              description={`Photos of your store and products. ${galleryUrls.length} of 10 used.`}
              actions={
                <Button variant="primary" icon={<UploadSimple />} loading={uploading} onClick={() => galleryInputRef.current?.click()}>
                  Upload photos
                </Button>
              }
            >
              {galleryUrls.length === 0 ? (
                <EmptyNote title="No photos yet">JPG, PNG or WEBP. The first photo is your shop card picture.</EmptyNote>
              ) : (
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {galleryUrls.map((url, i) => (
                    <li key={`${url}-${i}`} className="overflow-hidden rounded-lg border border-kumo-line">
                      <span className="relative block aspect-square bg-kumo-recessed">
                        {realPicture(url) ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={url} alt={`Gallery photo ${i + 1}`} className="absolute inset-0 size-full object-cover" />
                        ) : (
                          <span className="absolute inset-0 flex items-center justify-center p-2 text-center text-sm text-kumo-subtle">
                            This photo was not saved. Remove it and upload again.
                          </span>
                        )}
                      </span>
                      <span className="flex justify-end p-2">
                        <Button
                          size="sm"
                          variant="secondary-destructive"
                          icon={<Trash />}
                          onClick={() => updateField("gallery_urls", galleryUrls.filter((_, idx) => idx !== i))}
                        >
                          Remove
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          )}

          {activeTab === "catalog" && (
            <ProductList
              products={products}
              categories={PRODUCT_CATEGORIES}
              defaultCategory={defaultProductCategory(profile.category)}
              onChange={changeProducts}
              upload={uploadMedia}
            />
          )}

          {activeTab === "postsales" && <SaleList posts={sales} onChange={changeSales} upload={uploadMedia} />}
        </div>

        {/* Live preview (wide screens) */}
        <aside className="hidden lg:col-span-4 lg:block">
          <div className="sticky top-24 space-y-3">
            <div>
              <h2 className="text-base font-semibold text-kumo-default">Preview</h2>
              <p className="text-sm text-kumo-subtle">Updates as you type. Shoppers see it after you save.</p>
            </div>
            <ShopCard shop={previewShop} />
          </div>
        </aside>
      </div>
    </AdminPage>
  );
}
