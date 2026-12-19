"use client";

/**
 * The mall map with its side panel: search, categories, the list of places and
 * the details of the one picked. Used on Available Spaces and on the admin
 * Mall Map page (which puts its edit form in the details).
 */
import { useMemo, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { cn } from "@cloudflare/kumo";
import { MagnifyingGlass } from "@phosphor-icons/react";
import { CATEGORIES, DEFAULT_FLOOR, FLOORS, type MapCategoryId, type MapFloorId } from "@/lib/mall-map-data";
import { CATEGORY, FLOOR, unitState, type MapPlace } from "@/lib/mall-map";
import { iconSvg } from "./mall-map-canvas";
import { PlaceDetails } from "./place-details";

// Leaflet only runs in the browser.
const MallMapCanvas = dynamic(() => import("./mall-map-canvas").then((m) => m.MallMapCanvas), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse rounded-xl bg-kumo-recessed" />,
});

const byName = (a: MapPlace, b: MapPlace) => a.name.localeCompare(b.name, undefined, { numeric: true });

function Badge({ p, className }: { p: MapPlace; className?: string }) {
  const tone = unitState(p.unit)?.tone;
  if (p.num) {
    return (
      <span
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-md text-xs font-bold text-white",
          tone === "free" ? "bg-emerald-700" : tone === "pending" ? "bg-orange-700" : "bg-slate-900",
          className,
        )}
      >
        {p.num}
      </span>
    );
  }
  return (
    <span
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-full border border-slate-700 bg-white text-slate-900 [&_svg]:size-3.5 [&_svg]:fill-none [&_svg]:stroke-current [&_svg]:stroke-2",
        className,
      )}
      dangerouslySetInnerHTML={{ __html: iconSvg(CATEGORY[p.cat].icon) }}
    />
  );
}

export function MallMapExplorer({
  places,
  showHidden = false,
  detailExtra,
}: {
  places: MapPlace[];
  /** Admin: hidden places stay on the map and in the list, marked. */
  showHidden?: boolean;
  /** Shown under the details of the picked place (a unit button, an edit form). */
  detailExtra?: (place: MapPlace) => ReactNode;
}) {
  // A shared link (?place=retail-31) opens on that place. The explorer only
  // mounts in the browser (after the map data loads), so the address is there.
  const [linked] = useState(() => {
    const id = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("place");
    return places.find((p) => p.id === id && (showHidden || !p.hidden)) ?? null;
  });
  const [floor, setFloor] = useState<MapFloorId>(linked?.floor ?? DEFAULT_FLOOR);
  const [selectedId, setSelectedId] = useState<string | null>(linked?.id ?? null);
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState<MapCategoryId | null>(null);
  const [sort, setSort] = useState<"cat" | "floor">("cat");

  const shown = useMemo(() => (showHidden ? places : places.filter((p) => !p.hidden)), [places, showHidden]);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (p: MapPlace) => {
    if (cat && p.cat !== cat) return false;
    if (!words.length) return true;
    const hay = [p.name, p.planName, CATEGORY[p.cat].name, p.tag, p.desc, p.keywords, FLOOR[p.floor].name, p.unitId ? `unit ${p.unitId}` : ""]
      .join(" ")
      .toLowerCase();
    return words.every((w) => hay.includes(w));
  };
  const rows = shown.filter(matches);
  const filtering = !!cat || words.length > 0;
  const dimmed = useMemo(
    () => (filtering ? new Set(shown.filter((p) => !rows.includes(p)).map((p) => p.id)) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filtering, shown, query, cat],
  );
  const selected = shown.find((p) => p.id === selectedId) ?? null;

  const select = (id: string | null) => {
    setSelectedId(id);
    const p = id ? shown.find((x) => x.id === id) : null;
    if (p && p.floor !== floor) setFloor(p.floor);
    // The address names the place, so it can be shared or reloaded.
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("place", id);
    else url.searchParams.delete("place");
    window.history.replaceState(window.history.state, "", url);
  };

  const changeFloor = (f: MapFloorId) => {
    if (selected && selected.floor !== f) setSelectedId(null);
    setFloor(f);
  };
  // A search with nothing on this floor moves to a floor that has results.
  const onSearch = (q: string, c: MapCategoryId | null) => {
    setQuery(q);
    setCat(c);
    const ws = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!ws.length && !c) return;
    const hit = (p: MapPlace) =>
      (!c || p.cat === c) &&
      ws.every((w) => [p.name, p.planName, CATEGORY[p.cat].name, p.tag, p.desc, p.keywords, p.unitId ? `unit ${p.unitId}` : ""].join(" ").toLowerCase().includes(w));
    if (!shown.some((p) => p.floor === floor && hit(p))) {
      const other = shown.find(hit);
      if (other) setFloor(other.floor);
    }
  };

  const groups =
    sort === "floor"
      ? FLOORS.map((f) => ({ title: f.name, items: rows.filter((p) => p.floor === f.id).sort(byName) }))
      : CATEGORIES.map((c) => ({ title: c.name, items: rows.filter((p) => p.cat === c.id).sort(byName) }));

  const item = (p: MapPlace, right?: ReactNode) => {
    const state = unitState(p.unit);
    return (
      <button
        key={p.id}
        type="button"
        onClick={() => select(p.id)}
        className={cn(
          "flex w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-kumo-recessed",
          selectedId === p.id && "bg-kumo-recessed",
        )}
      >
        <Badge p={p} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-kumo-default">
            {p.name}
            {p.hidden && <span className="font-normal text-kumo-subtle"> (hidden)</span>}
          </span>
          <span className="block truncate text-xs text-kumo-subtle">
            {[state?.word ?? p.tag ?? CATEGORY[p.cat].name, p.unitId ? `Unit ${p.unitId}` : null].filter(Boolean).join(", ")}
          </span>
        </span>
        {right ?? <span className="shrink-0 text-xs font-semibold text-kumo-subtle" title={FLOOR[p.floor].name}>{FLOOR[p.floor].short}</span>}
      </button>
    );
  };

  return (
    <div className="grid gap-4 lg:h-[72vh] lg:min-h-[520px] lg:grid-cols-[340px_1fr]">
      {/* Side panel */}
      <aside className="order-2 flex max-h-[70vh] min-h-0 flex-col rounded-xl border border-kumo-line bg-kumo-base lg:order-1 lg:max-h-none">
        {selected ? (
          <PlaceDetails
            place={selected}
            places={shown}
            badge={(p, className) => <Badge p={p} className={className} />}
            item={item}
            onBack={() => select(null)}
            onSelect={select}
            extra={detailExtra?.(selected)}
          />
        ) : (
          <>
            <div className="space-y-3 border-b border-kumo-line p-4">
              <label className="flex items-center gap-2 rounded-lg border border-kumo-line bg-kumo-base px-3 py-2 focus-within:border-kumo-brand">
                <MagnifyingGlass size={16} className="shrink-0 text-kumo-subtle" aria-hidden />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => onSearch(e.target.value, cat)}
                  placeholder="Search shops, food, restrooms"
                  aria-label="Search places"
                  className="min-w-0 flex-1 bg-transparent text-sm text-kumo-default outline-none placeholder:text-kumo-subtle"
                />
              </label>
              <div className="flex flex-wrap gap-1.5" role="toolbar" aria-label="Filter by category">
                {CATEGORIES.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={cat === c.id}
                    onClick={() => onSearch(query, cat === c.id ? null : c.id)}
                    className={cn(
                      "cursor-pointer rounded-full border px-2.5 py-1 text-xs font-medium",
                      cat === c.id ? "border-slate-900 bg-slate-900 text-white" : "border-kumo-line text-kumo-default hover:bg-kumo-recessed",
                    )}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between text-xs text-kumo-subtle">
                <span>
                  <b className="text-kumo-default">{rows.length}</b> places
                </span>
                <div className="flex gap-1" role="group" aria-label="Sort">
                  {(
                    [
                      ["cat", "By type"],
                      ["floor", "By floor"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSort(id)}
                      className={cn("cursor-pointer rounded px-2 py-0.5", sort === id ? "bg-kumo-recessed font-semibold text-kumo-default" : "hover:underline")}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {rows.length === 0 ? (
                <p className="p-6 text-center text-sm text-kumo-subtle">No places match. Try another name or clear the filter.</p>
              ) : (
                groups
                  .filter((g) => g.items.length)
                  .map((g) => (
                    <div key={g.title} className="mb-2">
                      <p className="flex justify-between px-2 pb-1 pt-2 text-xs font-semibold text-kumo-subtle">
                        <span>{g.title}</span>
                        <span>{g.items.length}</span>
                      </p>
                      {g.items.map((p) => item(p))}
                    </div>
                  ))
              )}
            </div>
          </>
        )}
      </aside>

      {/* Map */}
      <MallMapCanvas
        places={shown}
        floor={floor}
        onFloorChange={changeFloor}
        selectedId={selectedId}
        onSelect={select}
        dimmed={dimmed}
        className="order-1 h-[60vh] min-h-[420px] lg:order-2 lg:h-auto"
      />
    </div>
  );
}
