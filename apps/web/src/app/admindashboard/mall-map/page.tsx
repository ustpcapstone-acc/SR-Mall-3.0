"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Banner, Button, Checkbox, Input, InputArea, Loader } from "@cloudflare/kumo";
import { ImageSquare, Star, Trash } from "@phosphor-icons/react";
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
import { shrinkImage } from "@/lib/shrink-image";
import { optimizedImage } from "@/lib/media";
import { ALL_DAY, TIMES, clockWords, rangeWords, readHours, usualClosing } from "@/lib/map-hours";
import {
  FLOOR,
  MAP_STATUS,
  MAP_STATUSES,
  MAX_PHOTOS,
  buildPlaces,
  unitDecides,
  unitStatusId,
  type MapEdit,
  type MapPlace,
  type MapStatusId,
  type MapUnit,
} from "@/lib/mall-map";
import { CATEGORIES, PLACES } from "@/lib/mall-map-data";

type Unit = { unitId: string; floor: string; status: string };

/** Mall Map: what each place on the floor plan is called, what it is, and which unit it is. */
export default function MallMapAdminPage() {
  const [data, setData] = useState<{ edits: Record<string, MapEdit>; units: Record<string, MapUnit>; ready: boolean; details: boolean; loaded: number } | null>(null);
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
      // The form opens again with this stamp, so only once the saved values are here.
      setData({ ...map.data, loaded: version });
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
    () => new Map((places ?? []).filter((p) => p.unitId && !p.sameAs).map((p) => [p.unitId!, p])),
    [places],
  );

  return (
    <AdminPage
      title="Mall Map"
      description="The map visitors see on Available Spaces. Click a place to set its status, change what visitors read about it, add photos and hours, link it to a unit, or hide it. The panel shows your changes as visitors will see them before you save."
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
            detailExtra={(picked) => {
              // A place on two floors is edited once, from either floor.
              const p = places.find((q) => q.id === picked.sameAs) ?? picked;
              return (
              <>
                {p.unitId && <TenantCard key={`t:${p.unitId}:${data.loaded}`} unitId={p.unitId} />}
                <PlaceForm
                  key={`${p.id}:${data.loaded}`}
                  place={p}
                  edit={data.edits[p.id]}
                  edited={!!data.edits[p.id]}
                  details={data.details}
                  units={units}
                  linkedTo={linkedTo}
                  onDraft={(edit) => setDraft(edit && { id: p.id, edit })}
                  onSaved={reload}
                />
              </>
              );
            }}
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

/** The "Not in the list" choice of the Unit list. */
const TYPED = "__typed";

type Form = {
  name: string;
  category: string;
  description: string;
  unitId: string | null;
  unitLabel: string;
  status: string | null;
  hidden: boolean;
  photoUrls: string[];
  hours: string;
  phone: string;
  keywords: string;
};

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
  /** The photos, status and typed unit columns exist. */
  details: boolean;
  units: Unit[];
  linkedTo: Map<string, MapPlace>;
  /** What the form holds now; null once it closes. */
  onDraft: (edit: MapEdit | null) => void;
  onSaved: () => void;
}) {
  const plan = PLACES.find((p) => p.id === place.id)!;
  const [form, setForm] = useState<Form>(() => ({
    name: edit?.name ?? "",
    category: edit?.category ?? plan.cat,
    description: edit?.description ?? plan.desc ?? "",
    unitId: edit?.unitId ?? null,
    unitLabel: edit?.unitLabel ?? "",
    status: edit?.status ?? null,
    hidden: !!edit?.hidden,
    photoUrls: edit?.photoUrls ?? [],
    hours: edit?.hours ?? "",
    phone: edit?.phone ?? "",
    keywords: edit?.keywords ?? "",
  }));
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  // "Not in the list": the unit number is typed instead.
  const [typedUnit, setTypedUnit] = useState(!edit?.unitId && !!edit?.unitLabel);
  const [busy, setBusy] = useState<"save" | "reset" | "photo" | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Every change shows on the map and in the panel above at once.
  const opened = useRef(form);
  const draft = useRef(onDraft);
  useEffect(() => {
    draft.current = onDraft;
  });
  useEffect(() => {
    if (form !== opened.current) draft.current(form);
  }, [form]);
  // Leaving without saving: the map goes back to what is saved.
  useEffect(() => () => draft.current(null), []);

  const linked = units.find((u) => u.unitId === form.unitId);
  // What the place is when the office doesn't pick: its unit's own status, or the plan's.
  const autoStatus: MapStatusId = linked ? unitStatusId(linked.status) : (plan.status ?? "other");
  const status = form.status && !(form.unitId && unitDecides(form.status)) ? form.status : "";

  const addPhotos = async (files: File[]) => {
    const room = MAX_PHOTOS - form.photoUrls.length;
    if (!files.length) return;
    if (files.length > room) toast.error(`A place can have up to ${MAX_PHOTOS} photos. Only the first ${room} will be added.`);
    setBusy("photo");
    for (const file of files.slice(0, room)) {
      const body = new FormData();
      try {
        // Phone photos are too big to send as they are.
        body.append("file", await shrinkImage(file));
        const res = await uploadMallMapPhotoAction(body);
        if (res.success) setForm((f) => ({ ...f, photoUrls: [...f.photoUrls, res.url].slice(0, MAX_PHOTOS) }));
        else toast.error(`${file.name}: ${res.error}`);
      } catch {
        toast.error(`${file.name} couldn't be uploaded. Please try again.`);
      }
    }
    setBusy(null);
    if (fileRef.current) fileRef.current.value = "";
  };

  const save = async () => {
    if (typedUnit && !form.unitLabel.trim()) return void toast.error("Type the unit number, or choose Not linked.");
    setBusy("save");
    const res = await saveMallMapPlaceAction(place.id, form);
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

  const shopName = place.unit?.shop && place.unit.status === "OCCUPIED" ? place.unit.shop.name : null;
  const select = "w-full rounded-lg border border-kumo-line bg-kumo-base px-3 py-2 text-sm text-kumo-default";

  return (
    <section className="space-y-3 rounded-lg border border-kumo-line p-3">
      <h4 className="text-sm font-semibold text-kumo-default">Edit this place</h4>
      {place.other && (
        <p className="text-xs text-kumo-subtle">
          This place is on two floors, {FLOOR[place.floor].name} and {FLOOR[place.other.floor].name}. Changes show on both.
        </p>
      )}
      <label className="block space-y-1">
        <span className="text-sm font-medium text-kumo-default">Status</span>
        <span className="relative block">
          <span
            className="pointer-events-none absolute left-3 top-1/2 size-3 -translate-y-1/2 rounded-sm border"
            style={{ backgroundColor: MAP_STATUS[(status || autoStatus) as MapStatusId].fill, borderColor: MAP_STATUS[(status || autoStatus) as MapStatusId].line }}
            aria-hidden
          />
          <select value={status} disabled={!details} onChange={(e) => set({ status: e.target.value || null })} className={`${select} pl-8`}>
            <option value="">
              Automatic ({MAP_STATUS[autoStatus].label})
            </option>
            {MAP_STATUSES.map((s) => (
              <option key={s.id} value={s.id} disabled={!!form.unitId && unitDecides(s.id)}>
                {s.label}
              </option>
            ))}
          </select>
        </span>
        <span className="block text-xs text-kumo-subtle">
          {status
            ? MAP_STATUS[status as MapStatusId].hint
            : form.unitId
              ? `Follows Unit ${form.unitId}. To change it, edit the unit in Floor Spaces.`
              : "Sets the color on the map."}
          {status && form.unitId && autoStatus === "free" ? ` Unit ${form.unitId} can still be reserved from the list of spaces.` : ""}
        </span>
      </label>
      <label className="block space-y-1">
        <span className="text-sm font-medium text-kumo-default">Unit</span>
        <select
          value={typedUnit ? TYPED : (form.unitId ?? "")}
          onChange={(e) => {
            const v = e.target.value;
            setTypedUnit(v === TYPED);
            set(v === TYPED ? { unitId: null } : { unitId: v || null, unitLabel: "" });
          }}
          className={select}
        >
          <option value="">Not linked</option>
          <option value={TYPED} disabled={!details}>
            Not in the list, type it
          </option>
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
          {typedUnit
            ? "For a shop whose unit isn't in the system. Type its unit here and the shop's name below."
            : "A linked unit shows its shop and whether it can be rented. Visitors can reserve it from the map."}
        </span>
      </label>
      {typedUnit && (
        <Input
          label="Unit number"
          value={form.unitLabel}
          maxLength={40}
          placeholder="UG-12"
          onChange={(e) => set({ unitLabel: e.target.value })}
          className="w-full"
        />
      )}
      <Input
        label={typedUnit ? "Shop name" : "Name"}
        value={form.name}
        maxLength={80}
        placeholder={shopName ?? plan.name}
        description={shopName ? "Leave empty to show the shop's own name." : `Leave empty to use the floor plan name, ${plan.name}.`}
        onChange={(e) => set({ name: e.target.value })}
        className="w-full"
      />
      <label className="block space-y-1">
        <span className="text-sm font-medium text-kumo-default">Type</span>
        <select value={form.category} onChange={(e) => set({ category: e.target.value })} className={select}>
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
        value={form.description}
        onValueChange={(description) => set({ description })}
        description={place.unit?.shop ? "Leave empty to show the shop's own description." : undefined}
        className="w-full"
      />
      <div className="space-y-1.5">
        <span className="flex justify-between text-sm font-medium text-kumo-default">
          Photos
          <span className="font-normal text-kumo-subtle">
            {form.photoUrls.length} of {MAX_PHOTOS}
          </span>
        </span>
        {form.photoUrls.length > 0 && (
          <div className="grid grid-cols-2 gap-2">
            {form.photoUrls.map((url, i) => (
              <div key={url} className="space-y-1">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={optimizedImage(url, 320)} alt={`Photo ${i + 1}`} className="aspect-[4/3] w-full rounded-lg bg-kumo-recessed object-cover" />
                <div className="flex items-center justify-between gap-1 text-xs">
                  {i === 0 ? (
                    <span className="text-kumo-subtle">Shown first</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => set({ photoUrls: [url, ...form.photoUrls.filter((u) => u !== url)] })}
                      className="flex cursor-pointer items-center gap-1 font-medium text-kumo-link hover:underline"
                    >
                      <Star size={12} /> Show first
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={`Remove photo ${i + 1}`}
                    onClick={() => set({ photoUrls: form.photoUrls.filter((u) => u !== url) })}
                    className="flex cursor-pointer items-center gap-1 text-kumo-danger hover:underline"
                  >
                    <Trash size={12} /> Remove
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        {form.photoUrls.length < MAX_PHOTOS && (
          <button
            type="button"
            disabled={busy === "photo"}
            onClick={() => fileRef.current?.click()}
            className="flex w-full cursor-pointer flex-col items-center gap-1 rounded-lg border border-dashed border-kumo-line px-3 py-4 text-sm text-kumo-subtle hover:bg-kumo-recessed disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy === "photo" ? <Loader size="sm" /> : <ImageSquare size={22} aria-hidden />}
            {busy === "photo" ? "Uploading..." : "Add photos (JPG, PNG or WebP, up to 5 MB each)"}
          </button>
        )}
        <input
          ref={fileRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp"
          hidden
          onChange={(e) => addPhotos(Array.from(e.target.files ?? []))}
        />
        {shopName && <span className="block text-xs text-kumo-subtle">The shop&apos;s own photo is shown first, then these.</span>}
      </div>
      <HoursPicker value={form.hours} onChange={(hours) => set({ hours })} select={select} shopHours={!!place.unit?.shop?.openingHours} />
      <Input
        label="Phone"
        value={form.phone}
        maxLength={40}
        placeholder="0917 123 4567"
        onChange={(e) => set({ phone: e.target.value })}
        className="w-full"
      />
      <Input
        label="Search words"
        value={form.keywords}
        maxLength={200}
        placeholder="CR, comfort room, toilet"
        description="Other words visitors might search for. Not shown on the map."
        onChange={(e) => set({ keywords: e.target.value })}
        className="w-full"
      />
      {!details && (
        <p className="text-xs text-kumo-subtle">The status, typed units and more than one photo need a database update before they can be saved.</p>
      )}
      <Checkbox label="Hide this place from visitors" checked={form.hidden} onCheckedChange={(v) => set({ hidden: v === true })} />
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

/** Opening and closing time, picked from lists. */
function HoursPicker({
  value,
  onChange,
  select,
  shopHours,
}: {
  value: string;
  onChange: (hours: string) => void;
  select: string;
  /** The shop set its own hours, which visitors see instead. */
  shopHours: boolean;
}) {
  const picked = readHours(value);
  const range = picked.kind === "range" ? picked : null;
  // A saved time that isn't on the half hour stays in the list.
  const times = (own?: number) => (own === undefined || TIMES.includes(own) ? TIMES : [own, ...TIMES]);
  return (
    <div className="space-y-1">
      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1">
          <span className="text-sm font-medium text-kumo-default">Opens</span>
          <select
            value={range ? String(range.opens) : picked.kind}
            onChange={(e) => {
              const v = e.target.value;
              if (v === "none") return onChange("");
              if (v === "allday") return onChange(ALL_DAY);
              if (v === "custom") return;
              const opens = Number(v);
              onChange(rangeWords(opens, range && range.closes !== opens ? range.closes : usualClosing(opens)));
            }}
            className={select}
          >
            <option value="none">Not shown</option>
            <option value="allday">{ALL_DAY}</option>
            {picked.kind === "custom" && <option value="custom">{picked.text}</option>}
            {times(range?.opens).map((m) => (
              <option key={m} value={m}>
                {clockWords(m)}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium text-kumo-default">Closes</span>
          <select
            value={range ? String(range.closes) : ""}
            disabled={!range}
            onChange={(e) => range && onChange(rangeWords(range.opens, Number(e.target.value)))}
            className={`${select} disabled:opacity-60`}
          >
            {!range && <option value="">Pick an opening time</option>}
            {times(range?.closes)
              .filter((m) => m !== range?.opens)
              .map((m) => (
                <option key={m} value={m}>
                  {clockWords(m)}
                </option>
              ))}
          </select>
        </label>
      </div>
      {shopHours && <span className="block text-xs text-kumo-subtle">Visitors see the hours the shop set itself.</span>}
    </div>
  );
}
