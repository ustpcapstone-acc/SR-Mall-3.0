"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Banner, Button, Checkbox, Input, InputArea, Loader } from "@cloudflare/kumo";
import { ImageSquare, Trash } from "@phosphor-icons/react";
import { toast } from "sonner";
import { AdminPage } from "@/components/admin/page-kit";
import { MallMapExplorer } from "@/components/mall-map/mall-map-explorer";
import {
  getMallMapAction,
  getMapUnitStaffInfoAction,
  listMapUnitsAction,
  resetMallMapPlaceAction,
  saveMallMapPlaceAction,
  uploadMallMapPhotoAction,
  type MapUnitStaffInfo,
} from "@/app/actions/mall-map";
import { peso } from "@/lib/leasing";
import { optimizedImage } from "@/lib/media";
import { buildPlaces, type MapEdit, type MapPlace, type MapUnit } from "@/lib/mall-map";
import { CATEGORIES, PLACES } from "@/lib/mall-map-data";

type Unit = { unitId: string; floor: string; status: string };

/** Mall Map: what each place on the floor plan is called, what it is, and which unit it is. */
export default function MallMapAdminPage() {
  const [data, setData] = useState<{ edits: Record<string, MapEdit>; units: Record<string, MapUnit>; ready: boolean; details: boolean } | null>(null);
  // What the form holds before saving: the panel above it shows it as visitors will.
  const [draft, setDraft] = useState<{ id: string; edit: MapEdit } | null>(null);
  const [units, setUnits] = useState<Unit[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let alive = true;
    Promise.all([getMallMapAction(), listMapUnitsAction()]).then(([map, list]) => {
      if (!alive) return;
      if (!map.success) return setError(map.error);
      setError(null);
      setDraft(null);
      setData(map.data);
      if (list.success) setUnits(list.data);
    });
    return () => {
      alive = false;
    };
  }, [version]);

  const places = useMemo(
    () => (data ? buildPlaces(draft ? { ...data.edits, [draft.id]: draft.edit } : data.edits, data.units) : null),
    [data, draft],
  );
  // Which place each unit is linked to, so the list can say so.
  const linkedTo = useMemo(
    () => new Map((places ?? []).filter((p) => p.unitId).map((p) => [p.unitId!, p])),
    [places],
  );

  return (
    <AdminPage
      title="Mall Map"
      description="The map visitors see on Available Spaces. Click a place to change what visitors read about it, add a photo and hours, link it to a unit, or hide it. The panel shows your changes as visitors will see them before you save."
    >
      {error ? (
        <Banner variant="error" description={error} />
      ) : !places || !data ? (
        <div className="flex justify-center py-20">
          <Loader />
        </div>
      ) : (
        <>
          {!data.ready && (
            <Banner
              variant="error"
              description="The mall map table isn't set up in the database yet, so changes can't be saved. The map shows the floor plan as drawn."
            />
          )}
          <MallMapExplorer
            places={places}
            showHidden
            detailExtra={(p) => (
              <>
                {p.unitId && <TenantCard key={`t:${p.unitId}:${version}`} unitId={p.unitId} />}
                <PlaceForm
                  key={`${p.id}:${version}`}
                  place={p}
                  edit={data.edits[p.id]}
                  edited={!!data.edits[p.id]}
                  details={data.details}
                  units={units}
                  linkedTo={linkedTo}
                  onDraft={(edit) => setDraft({ id: p.id, edit })}
                  onSaved={reload}
                />
              </>
            )}
          />
        </>
      )}
    </AdminPage>
  );
}

/** Staff only: who rents the linked unit, until when, and what they owe. */
function TenantCard({ unitId }: { unitId: string }) {
  const [info, setInfo] = useState<MapUnitStaffInfo | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    getMapUnitStaffInfoAction(unitId).then((res) => {
      if (!alive) return;
      if (res.success) setInfo(res.data);
      else setError(res.error);
    });
    return () => {
      alive = false;
    };
  }, [unitId]);

  if (error) return <p className="text-sm text-kumo-danger">{error}</p>;
  if (info === undefined) return <div className="h-24 animate-pulse rounded-lg bg-kumo-recessed" />;
  if (info === null) {
    return (
      <section className="rounded-lg border border-dashed border-kumo-line px-3 py-2.5 text-sm text-kumo-subtle">
        Unit {unitId} has no active lease.
      </section>
    );
  }
  const ends = new Date(info.leaseEnds).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric", timeZone: "Asia/Manila" });
  return (
    <section className="space-y-2 rounded-lg border border-kumo-line p-3">
      <div className="flex items-baseline justify-between gap-2">
        <h4 className="text-sm font-semibold text-kumo-default">Tenant</h4>
        <span className="text-xs text-kumo-subtle">Only staff see this</span>
      </div>
      <p className="text-sm text-kumo-default">
        <b>{info.shopName}</b>
        {info.owner && <span className="text-kumo-subtle">, {info.owner}</span>}
      </p>
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <div className="rounded-md bg-kumo-recessed px-2.5 py-1.5">
          <dt className="text-xs text-kumo-subtle">Lease ends</dt>
          <dd className={info.daysLeft <= 30 ? "font-medium text-orange-700" : "text-kumo-default"}>
            {ends}
            <span className="block text-xs text-kumo-subtle">
              {info.daysLeft < 0 ? `${-info.daysLeft} days ago` : info.daysLeft === 0 ? "Today" : `In ${info.daysLeft} days`}
            </span>
          </dd>
        </div>
        <div className="rounded-md bg-kumo-recessed px-2.5 py-1.5">
          <dt className="text-xs text-kumo-subtle">Unpaid</dt>
          <dd className={info.overdueBills ? "font-medium text-kumo-danger" : "text-kumo-default"}>
            {info.unpaidBills ? peso(info.unpaid) : "Nothing due"}
            {info.unpaidBills > 0 && (
              <span className="block text-xs text-kumo-subtle">
                {info.unpaidBills} {info.unpaidBills === 1 ? "bill" : "bills"}
                {info.overdueBills ? `, ${info.overdueBills} overdue` : ""}
              </span>
            )}
          </dd>
        </div>
      </dl>
      <Link href={`/admindashboard/tenant-monitoring?tenant=${info.tenantId}`} className="inline-block text-sm font-medium text-kumo-link hover:underline">
        Open in Tenant Monitoring
      </Link>
    </section>
  );
}

function PlaceForm({
  place,
  edit,
  edited,
  details,
  units,
  linkedTo,
  onDraft,
  onSaved,
}: {
  place: MapPlace;
  edit?: MapEdit;
  /** Saved changes exist (the draft doesn't count). */
  edited: boolean;
  /** The photo, hours, phone and keywords columns exist. */
  details: boolean;
  units: Unit[];
  linkedTo: Map<string, MapPlace>;
  onDraft: (edit: MapEdit) => void;
  onSaved: () => void;
}) {
  const plan = PLACES.find((p) => p.id === place.id)!;
  const [name, setName] = useState(edit?.name ?? "");
  const [category, setCategory] = useState(edit?.category ?? plan.cat);
  const [description, setDescription] = useState(edit?.description ?? plan.desc ?? "");
  const [unitId, setUnitId] = useState(edit?.unitId ?? "");
  const [hidden, setHidden] = useState(!!edit?.hidden);
  const [photoUrl, setPhotoUrl] = useState(edit?.photoUrl ?? "");
  const [hours, setHours] = useState(edit?.hours ?? "");
  const [phone, setPhone] = useState(edit?.phone ?? "");
  const [keywords, setKeywords] = useState(edit?.keywords ?? "");
  const [busy, setBusy] = useState<"save" | "reset" | "photo" | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const current = (over: Partial<MapEdit> = {}): MapEdit => ({
    name,
    category,
    description,
    unitId: unitId || null,
    hidden,
    photoUrl: photoUrl || null,
    hours,
    phone,
    keywords,
    ...over,
  });
  // Every change shows in the panel above at once.
  const change = <K extends keyof MapEdit>(key: K, set: (v: NonNullable<MapEdit[K]>) => void) => (v: NonNullable<MapEdit[K]>) => {
    set(v);
    onDraft(current({ [key]: v } as Partial<MapEdit>));
  };

  const pickPhoto = async (file: File | undefined) => {
    if (!file) return;
    setBusy("photo");
    const form = new FormData();
    form.append("file", file);
    const res = await uploadMallMapPhotoAction(form);
    setBusy(null);
    if (fileRef.current) fileRef.current.value = "";
    if (!res.success) return void toast.error(res.error);
    change("photoUrl", setPhotoUrl)(res.url);
  };

  const save = async () => {
    setBusy("save");
    const res = await saveMallMapPlaceAction(place.id, current());
    setBusy(null);
    if (!res.success) return void toast.error(res.error);
    toast.success("Saved. Available Spaces shows it now.");
    onSaved();
  };
  const reset = async () => {
    setBusy("reset");
    const res = await resetMallMapPlaceAction(place.id);
    setBusy(null);
    if (!res.success) return void toast.error(res.error);
    toast.success("Back to the floor plan.");
    onSaved();
  };

  const select = "w-full rounded-lg border border-kumo-line bg-kumo-base px-3 py-2 text-sm text-kumo-default";

  return (
    <section className="space-y-3 rounded-lg border border-kumo-line p-3">
      <h4 className="text-sm font-semibold text-kumo-default">Edit this place</h4>
      <Input
        label="Name"
        value={name}
        maxLength={80}
        placeholder={place.unit?.shop && place.unit.status === "OCCUPIED" ? place.unit.shop.name : plan.name}
        description={
          place.unit?.shop && place.unit.status === "OCCUPIED"
            ? "Leave empty to show the shop's own name."
            : `Leave empty to use the floor plan name, ${plan.name}.`
        }
        onChange={(e) => change("name", setName)(e.target.value)}
        className="w-full"
      />
      <label className="block space-y-1">
        <span className="text-sm font-medium text-kumo-default">Type</span>
        <select value={category} onChange={(e) => change("category", setCategory)(e.target.value)} className={select}>
          {CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <InputArea
        label="Description"
        rows={3}
        maxLength={500}
        value={description}
        onValueChange={change("description", setDescription)}
        description={place.unit?.shop ? "Leave empty to show the shop's own description." : undefined}
        className="w-full"
      />
      <div className="space-y-1.5">
        <span className="block text-sm font-medium text-kumo-default">Photo</span>
        {photoUrl ? (
          <div className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={optimizedImage(photoUrl, 640)} alt="" className="aspect-[16/9] w-full rounded-lg object-cover" />
            <button
              type="button"
              onClick={() => change("photoUrl", setPhotoUrl)("")}
              className="absolute right-2 top-2 flex cursor-pointer items-center gap-1 rounded-md bg-white/90 px-2 py-1 text-xs font-medium text-kumo-default shadow-sm hover:bg-white"
            >
              <Trash size={12} /> Remove
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={!details || busy === "photo"}
            onClick={() => fileRef.current?.click()}
            className="flex w-full cursor-pointer flex-col items-center gap-1 rounded-lg border border-dashed border-kumo-line px-3 py-5 text-sm text-kumo-subtle hover:bg-kumo-recessed disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy === "photo" ? <Loader size="sm" /> : <ImageSquare size={22} aria-hidden />}
            {busy === "photo" ? "Uploading..." : "Add a photo (JPG, PNG or WebP, up to 5 MB)"}
          </button>
        )}
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => pickPhoto(e.target.files?.[0])} />
        <span className="block text-xs text-kumo-subtle">
          {place.unit?.shop ? "A rented unit shows the shop's own photo first." : "Shown at the top of the panel."}
        </span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          label="Hours"
          value={hours}
          maxLength={120}
          disabled={!details}
          placeholder="Daily, 10:00 AM to 9:00 PM"
          onChange={(e) => change("hours", setHours)(e.target.value)}
          className="w-full"
        />
        <Input
          label="Phone"
          value={phone}
          maxLength={40}
          disabled={!details}
          placeholder="0917 123 4567"
          onChange={(e) => change("phone", setPhone)(e.target.value)}
          className="w-full"
        />
      </div>
      <Input
        label="Search words"
        value={keywords}
        maxLength={200}
        disabled={!details}
        placeholder="CR, comfort room, toilet"
        description="Other words visitors might search for. Not shown on the map."
        onChange={(e) => change("keywords", setKeywords)(e.target.value)}
        className="w-full"
      />
      {!details && (
        <p className="text-xs text-kumo-subtle">Photo, hours, phone and search words need a database update before they can be saved.</p>
      )}
      <label className="block space-y-1">
        <span className="text-sm font-medium text-kumo-default">Unit</span>
        <select value={unitId} onChange={(e) => change("unitId", setUnitId)(e.target.value)} className={select}>
          <option value="">Not linked</option>
          {units.map((u) => {
            const other = linkedTo.get(u.unitId);
            const taken = other && other.id !== place.id;
            return (
              <option key={u.unitId} value={u.unitId} disabled={!!taken}>
                {u.unitId}
                {taken ? ` (linked to ${other!.name})` : ""}
              </option>
            );
          })}
        </select>
        <span className="block text-xs text-kumo-subtle">
          A linked unit shows its shop and whether it can be rented. Visitors can reserve it from the map.
        </span>
      </label>
      <Checkbox label="Hide this place from visitors" checked={hidden} onCheckedChange={(v) => change("hidden", setHidden)(v === true)} />
      <div className="flex flex-wrap justify-end gap-2 pt-1">
        {edited && (
          <Button variant="secondary" loading={busy === "reset"} disabled={!!busy} onClick={reset}>
            Reset to floor plan
          </Button>
        )}
        <Button variant="primary" loading={busy === "save"} disabled={!!busy} onClick={save}>
          Save
        </Button>
      </div>
    </section>
  );
}
