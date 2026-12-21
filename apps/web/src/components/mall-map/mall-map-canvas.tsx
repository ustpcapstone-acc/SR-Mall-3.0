"use client";

/**
 * The SR Mall map: satellite imagery with the traced floor plan on top, one
 * floor at a time (ported from the sophiered-map project, Leaflet 1.9).
 * Leaflet needs the browser, so it is loaded once the component is on screen.
 */
import { useEffect, useRef, useState } from "react";
import type * as Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";
import "./mall-map.css";
import { cn } from "@cloudflare/kumo";
import { CornersIn, CornersOut, House, Minus, Plus, StackSimple } from "@phosphor-icons/react";
import { FLOORS, FOOTPRINT, MALL, PLAN_IMAGE_RECT, ROOFS, type MapFloorId } from "@/lib/mall-map-data";
import { MapGuide } from "./map-guide";
import { CATEGORY, FLOOR, MAP_STATUS, toLatLng, type MapPlace } from "@/lib/mall-map";

const ICONS: Record<string, string> = {
  bag: '<path d="M6 7h12l1 14H5L6 7z"/><path d="M9 10V6a3 3 0 0 1 6 0v4"/>',
  dumbbell: '<path d="M8 12h8M8 6v12M5 8v8M2.5 10.5v3M16 6v12M19 8v8M21.5 10.5v3"/>',
  food: '<path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M17 21V3c-2 1-3 4-3 7h3"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  wrench: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>',
  restroom:
    '<circle cx="7" cy="4.5" r="1.8"/><circle cx="17" cy="4.5" r="1.8"/><path d="M5 9h4l1 6H8.5v6h-3v-6H4zM15 9h4l2 7h-2.5v5h-3v-5H13zM12 3v18"/>',
  stairs: '<path d="M3 20h5v-5h5v-5h5V5h3"/>',
  car: '<path d="M5 16V11l2-5h10l2 5v5"/><path d="M3 16h18v3H3z"/><circle cx="7.5" cy="13" r=".6"/><circle cx="16.5" cy="13" r=".6"/>',
};
export const iconSvg = (name: string) => `<svg viewBox="0 0 24 24">${ICONS[name] ?? ""}</svg>`;
const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

type Style = Leaflet.PathOptions;
const STYLE: Record<string, Style> = {
  unit: { color: "#1b2740", weight: 1.2, fillColor: "#8e9bb3", fillOpacity: 0.8, opacity: 0.95, dashArray: undefined },
  area: { color: "#24324d", weight: 1, dashArray: "4 4", fillColor: "#d9dee7", fillOpacity: 0.5, opacity: 0.8 },
  parking: { color: "#24324d", weight: 1, dashArray: "2 5", fillColor: "#e8eaee", fillOpacity: 0.45, opacity: 0.7 },
  restroom: { fillColor: "#a9c1dd" },
  transit: { fillColor: "#b9c2d0" },
  sel: { color: "#7a4c00", weight: 2.5, fillColor: "#f2b51c", fillOpacity: 0.92, dashArray: undefined, opacity: 1 },
  dim: { fillOpacity: 0.15, opacity: 0.35 },
};

function baseStyle(p: MapPlace): Style {
  const own = p.cat === "parking" ? STYLE.parking : p.kind === "area" ? STYLE.area : { ...STYLE.unit, ...(STYLE[p.cat] ?? {}) };
  const status = p.state && MAP_STATUS[p.state.id];
  return { ...own, ...(status ? { fillColor: status.fill, color: status.line, weight: 1.8 } : {}) };
}

/** The floor drawing layer's own fields (Leaflet's class style). */
type RotatedImageLayer = Leaflet.Layer & {
  _url: string;
  _img: HTMLImageElement;
  _w?: number;
  _h?: number;
  _map?: Leaflet.Map;
  _reset(): void;
  _anim(e: Leaflet.ZoomAnimEvent): void;
  _apply(tl: Leaflet.Point, tr: Leaflet.Point, bl: Leaflet.Point): void;
};
/** Leaflet's own helper for zoom animations (not in its public types). */
type AnimMap = Leaflet.Map & { _latLngToNewLayerPoint(ll: Leaflet.LatLng, zoom: number, center: Leaflet.LatLng): Leaflet.Point };

type Drawn = { place: MapPlace; layer: Leaflet.Polygon; marker: Leaflet.Marker };
type Mm = {
  L: typeof Leaflet;
  map: Leaflet.Map;
  bases: Record<"sat" | "map", Leaflet.TileLayer>;
  base: Leaflet.TileLayer;
  plans: Record<MapFloorId, Leaflet.Layer>;
  roofs: Leaflet.LayerGroup;
  groups: Record<MapFloorId, Leaflet.LayerGroup>;
  drawn: Map<string, Drawn>;
  mallBounds: Leaflet.LatLngBounds;
  /** Draws each pane's shapes well past the edge, so a drag never shows them cut off. */
  renderers: Record<"paper" | "areas" | "units", Leaflet.Renderer>;
};

export function MallMapCanvas({
  places,
  floor,
  onFloorChange,
  selectedId,
  onSelect,
  onHover,
  shownId = null,
  dimmed,
  className,
  bare = false,
  guide = false,
  full = false,
  onFullChange,
}: {
  /** The places to draw (hidden ones already left out by the caller, or shown on purpose). */
  places: MapPlace[];
  floor: MapFloorId;
  onFloorChange: (floor: MapFloorId) => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** The place under the mouse, null once it leaves. Never on touch screens, where a tap selects. */
  onHover?: (id: string | null) => void;
  /** The place whose details are on screen after pointing at it: stays lit when the mouse leaves. */
  shownId?: string | null;
  /** Places that don't match a search or filter: drawn faded. */
  dimmed?: Set<string>;
  className?: string;
  /** Inside a card that draws its own border and corners. */
  bare?: boolean;
  /** Shows what the colors mean, on the map. */
  guide?: boolean;
  /** The map fills the screen. */
  full?: boolean;
  /** Adds the full screen button. */
  onFullChange?: (full: boolean) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const mm = useRef<Mm | null>(null);
  const [ready, setReady] = useState(false);
  const [base, setBase] = useState<"sat" | "map">("sat");
  const [showPlan, setShowPlan] = useState(true);
  const [layersOpen, setLayersOpen] = useState(false);
  const pick = useRef(onSelect);
  const point = useRef(onHover);
  useEffect(() => {
    pick.current = onSelect;
    point.current = onHover;
  });
  // The place under the mouse: it lights up like the picked one.
  const hoverRef = useRef<string | null>(null);
  const hover = (id: string | null) => {
    if (hoverRef.current === id || (id && !window.matchMedia("(hover: hover)").matches)) return;
    hoverRef.current = id;
    restyleAll();
    point.current?.(id);
  };

  // The map itself, once.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !box.current) return;
      const ll = (pt: [number, number]) => L.latLng(...toLatLng(pt));
      const map = L.map(box.current, {
        zoomControl: false,
        minZoom: 16,
        maxZoom: 22,
        zoomSnap: 0.25,
        zoomDelta: 0.5,
        wheelPxPerZoomLevel: 90,
        maxBounds: L.latLngBounds(ll([-1500, -1500]), ll([2600, 2400])).pad(0.5),
      });
      map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
      const bases = {
        sat: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
          maxNativeZoom: 18,
          maxZoom: 22,
          attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics",
        }),
        map: L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxNativeZoom: 19,
          maxZoom: 22,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        }),
      };
      bases.sat.addTo(map);
      map.createPane("paper").style.zIndex = "340";
      map.createPane("plan").style.zIndex = "360";
      map.createPane("areas").style.zIndex = "390";
      map.createPane("units").style.zIndex = "410";
      map.getPane("plan")!.style.pointerEvents = "none";
      map.getPane("paper")!.style.pointerEvents = "none";

      const renderers = {
        paper: L.svg({ pane: "paper", padding: 1 }),
        areas: L.svg({ pane: "areas", padding: 1 }),
        units: L.svg({ pane: "units", padding: 1 }),
      };

      // The floor drawing, turned to match the building, placed by three corners.
      const R = PLAN_IMAGE_RECT;
      const corners = [ll([R.x0, R.y0]), ll([R.x1, R.y0]), ll([R.x0, R.y1])];
      const RotatedImage = L.Layer.extend({
        initialize(this: RotatedImageLayer, url: string) {
          this._url = url;
        },
        onAdd(this: RotatedImageLayer, m: Leaflet.Map) {
          const img = (this._img = L.DomUtil.create("img", "plan-image leaflet-zoom-animated") as HTMLImageElement);
          img.src = this._url;
          img.alt = "";
          img.style.opacity = "0.55";
          img.onload = () => {
            this._w = img.naturalWidth;
            this._h = img.naturalHeight;
            img.width = img.naturalWidth;
            img.height = img.naturalHeight;
            this._reset();
          };
          m.getPane("plan")!.appendChild(img);
          m.on("zoom viewreset", this._reset, this);
          m.on("zoomanim", this._anim, this);
          this._reset();
        },
        onRemove(this: RotatedImageLayer, m: Leaflet.Map) {
          L.DomUtil.remove(this._img);
          m.off("zoom viewreset", this._reset, this);
          m.off("zoomanim", this._anim, this);
        },
        _apply(this: RotatedImageLayer, tl: Leaflet.Point, tr: Leaflet.Point, bl: Leaflet.Point) {
          if (!this._w || !this._h) return;
          const a = (tr.x - tl.x) / this._w;
          const b = (tr.y - tl.y) / this._w;
          const c = (bl.x - tl.x) / this._h;
          const d = (bl.y - tl.y) / this._h;
          this._img.style.transform = `matrix(${a},${b},${c},${d},${tl.x},${tl.y})`;
        },
        _reset(this: RotatedImageLayer) {
          const m = this._map;
          if (!m) return;
          const [tl, tr, bl] = corners.map((c) => m.latLngToLayerPoint(c));
          this._apply(tl, tr, bl);
        },
        _anim(this: RotatedImageLayer, e: Leaflet.ZoomAnimEvent) {
          const m = this._map as AnimMap | undefined;
          if (!m) return;
          const [tl, tr, bl] = corners.map((c) => m._latLngToNewLayerPoint(c, e.zoom, e.center).round());
          this._apply(tl, tr, bl);
        },
      }) as unknown as new (url: string) => Leaflet.Layer;
      const plans = Object.fromEntries(FLOORS.map((f) => [f.id, new RotatedImage(f.image)])) as Record<MapFloorId, Leaflet.Layer>;

      L.polygon(FOOTPRINT.map(ll), {
        pane: "paper",
        renderer: renderers.paper,
        color: "#5b6478",
        weight: 1.5,
        fillColor: "#f6f3ec",
        fillOpacity: 0.9,
        interactive: false,
      }).addTo(map);
      const roofs = L.layerGroup(
        ROOFS.map((r) =>
          L.polygon(r.map(ll), { pane: "areas", renderer: renderers.areas, color: "#5b6478", weight: 1, dashArray: "6 4", fillColor: "#cbd2dd", fillOpacity: 0.35, interactive: false }),
        ),
      );
      const pin = L.marker(L.latLng(MALL.pin[0], MALL.pin[1]), {
        icon: L.divIcon({ className: "", html: '<div class="pin-mall"><span>SR</span></div>', iconSize: [34, 34], iconAnchor: [17, 40] }),
        title: MALL.name,
      });
      const mallBounds = L.latLngBounds(FOOTPRINT.map(ll));
      pin.on("click", () => map.flyToBounds(mallBounds, { padding: [30, 30], duration: 0.6 }));

      const el = map.getContainer();
      el.classList.add("labels-on");
      const onZoom = () => {
        const z = map.getZoom();
        el.classList.toggle("z-labels", z >= 20.25);
        el.classList.toggle("z-far", z < 19.25);
        if (z < 17.5) pin.addTo(map);
        else pin.remove();
      };
      map.on("zoomend", onZoom);
      map.on("click", () => pick.current(null));
      map.fitBounds(mallBounds, { padding: [30, 30] });
      onZoom();

      mm.current = {
        L,
        map,
        bases,
        base: bases.sat,
        plans,
        roofs,
        groups: Object.fromEntries(FLOORS.map((f) => [f.id, L.layerGroup()])) as Record<MapFloorId, Leaflet.LayerGroup>,
        drawn: new Map(),
        mallBounds,
        renderers,
      };
      setReady(true);
    })();
    return () => {
      cancelled = true;
      mm.current?.map.remove();
      mm.current = null;
    };
  }, []);

  // Leaflet only notices the window changing size, not its own box. Going in or
  // out of full screen also shows the whole mall again, at the size that fits.
  const refit = useRef(false);
  const wasFull = useRef(full);
  useEffect(() => {
    if (wasFull.current !== full) refit.current = true;
    wasFull.current = full;
  }, [full]);
  useEffect(() => {
    if (!ready || !box.current) return;
    const watch = new ResizeObserver(() => {
      const m = mm.current;
      if (!m) return;
      m.map.invalidateSize({ animate: false });
      if (refit.current) m.map.fitBounds(m.mallBounds, { padding: [30, 30], animate: false });
    });
    watch.observe(box.current);
    return () => watch.disconnect();
  }, [ready]);
  // The box can change size more than once on the way (the browser hides its bars): stop refitting after that.
  useEffect(() => {
    const t = setTimeout(() => (refit.current = false), 1200);
    return () => clearTimeout(t);
  }, [full]);

  // The places: drawn again whenever they change (names, links, hidden).
  useEffect(() => {
    const m = mm.current;
    if (!ready || !m) return;
    const { L } = m;
    Object.values(m.groups).forEach((g) => g.clearLayers());
    m.drawn.clear();
    const ll = (pt: [number, number]) => L.latLng(...toLatLng(pt));
    // Areas first, so units sit on top.
    [...places]
      .sort((a, b) => (a.kind === "area" ? 0 : 1) - (b.kind === "area" ? 0 : 1))
      .forEach((p) => {
        const pane = p.kind === "area" ? "areas" : "units";
        const layer = L.polygon(p.poly.map(ll), { ...baseStyle(p), pane, renderer: m.renderers[pane] });
        const sub = [CATEGORY[p.cat].name, p.state?.word ?? p.tag].filter(Boolean).join(" · ");
        layer.bindTooltip(`${esc(p.name)}<small>${esc(sub)}</small>`, { className: "tip", sticky: true, direction: "top", offset: [0, -8] });
        layer.on("mouseover", () => hover(p.id));
        layer.on("mouseout", () => hover(null));
        layer.on("click", (e) => {
          L.DomEvent.stopPropagation(e);
          pick.current(p.id);
        });
        const tone = p.state ? ` ${p.state.id}` : "";
        const badgeCls = p.num ? tone : p.kind === "area" ? " area" : " icon";
        const inner = p.num ? String(p.num) : iconSvg(CATEGORY[p.cat].icon);
        const minor = p.kind === "area" || (!p.num && p.cat !== "restroom") || p.areaM2 < 30;
        const html = `<div class="m-wrap${minor ? " minor" : ""}"><div class="m-badge${badgeCls}">${inner}</div><div class="m-label">${esc(p.name)}</div></div>`;
        const marker = L.marker(ll(p.center), {
          icon: L.divIcon({ className: "", html, iconSize: [22, 22], iconAnchor: [11, 11] }),
          keyboard: false,
          title: p.name,
          riseOnHover: true,
        });
        marker.on("mouseover", () => hover(p.id));
        marker.on("mouseout", () => hover(null));
        marker.on("click", () => pick.current(p.id));
        m.groups[p.floor].addLayer(layer);
        m.groups[p.floor].addLayer(marker);
        m.drawn.set(p.id, { place: p, layer, marker });
      });
    restyleAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, places]);

  // Which floor is on screen.
  useEffect(() => {
    const m = mm.current;
    if (!ready || !m) return;
    FLOORS.forEach((f) => {
      const on = f.id === floor;
      if (on) m.groups[f.id].addTo(m.map);
      else m.groups[f.id].remove();
      if (on && showPlan) m.plans[f.id].addTo(m.map);
      else m.plans[f.id].remove();
    });
    if (floor === "loft") m.roofs.addTo(m.map);
    else m.roofs.remove();
    // Markers make their elements again when added back.
    const t = setTimeout(restyleAll, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, floor, showPlan, places]);

  // Satellite or street map.
  useEffect(() => {
    const m = mm.current;
    if (!ready || !m) return;
    m.map.removeLayer(m.base);
    m.base = m.bases[base].addTo(m.map);
  }, [ready, base]);

  // The selected place stands out, and comes into view when it isn't.
  const selectedRef = useRef(selectedId);
  const dimRef = useRef(dimmed);
  const shownRef = useRef(shownId);
  useEffect(() => {
    shownRef.current = shownId;
    restyleAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownId]);
  useEffect(() => {
    selectedRef.current = selectedId;
    dimRef.current = dimmed;
    restyleAll();
    const m = mm.current;
    const d = selectedId ? m?.drawn.get(selectedId) : null;
    if (m && d && d.place.floor === floor) {
      const b = d.layer.getBounds();
      if (!m.map.getBounds().contains(b)) m.map.flyToBounds(b, { maxZoom: d.place.kind === "area" ? 20.5 : 21, padding: [90, 90], duration: 0.6 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, dimmed, floor, ready]);

  function restyle(id: string) {
    const d = mm.current?.drawn.get(id);
    if (!d) return;
    const p = d.place;
    const s = baseStyle(p);
    const sel = selectedRef.current === id;
    const lit = (hoverRef.current ?? shownRef.current) === id;
    const faded = !!dimRef.current?.has(id);
    if (sel) {
      d.layer.setStyle({ ...s, ...STYLE.sel });
      d.layer.bringToFront();
    } else if (lit) {
      // Not brought to the front: it would cover a smaller place inside it.
      d.layer.setStyle({ ...s, ...STYLE.sel, fillOpacity: 0.75 });
    } else d.layer.setStyle(faded ? { ...s, ...STYLE.dim } : s);
    const el = d.marker.getElement()?.querySelector(".m-wrap");
    if (el) {
      el.classList.toggle("dim", faded && !sel);
      el.classList.toggle("sel-wrap", sel);
      el.querySelector(".m-badge")?.classList.toggle("sel", sel || lit);
    }
  }
  function restyleAll() {
    mm.current?.drawn.forEach((_, id) => restyle(id));
  }

  const zoom = (by: number) => mm.current?.map.setZoom(mm.current.map.getZoom() + by);
  const home = () => {
    const m = mm.current;
    if (m) m.map.flyToBounds(m.mallBounds, { padding: [30, 30], duration: 0.6 });
  };
  const ctrl =
    "flex size-9 cursor-pointer items-center justify-center bg-white text-slate-800 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-slate-900";

  return (
    <div className={cn("mall-map relative isolate overflow-hidden bg-slate-200", !bare && "rounded-xl border border-kumo-line", className)}>
      <div ref={box} className="absolute inset-0" aria-label="Mall map" />

      {/* Floors */}
      <div className="absolute left-3 top-3 z-[1000] flex flex-col items-start gap-2">
        <div role="radiogroup" aria-label="Floor" className="flex overflow-hidden rounded-lg bg-white shadow-md">
          {FLOORS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="radio"
              aria-checked={f.id === floor}
              title={f.name}
              onClick={() => onFloorChange(f.id)}
              className={cn(
                "min-w-11 cursor-pointer px-3 py-2 text-sm font-semibold",
                f.id === floor ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-100",
              )}
            >
              {f.short}
            </button>
          ))}
        </div>
        <span className="rounded-md bg-white/90 px-2 py-1 text-xs font-semibold text-slate-800 shadow">{FLOOR[floor].name}</span>
      </div>

      {guide && (
        <MapGuide className="absolute bottom-6 left-3 z-[1000] hidden rounded-lg bg-white/95 px-3 py-2.5 text-slate-800 shadow-md sm:flex sm:flex-col" />
      )}

      {/* Zoom, whole mall, layers */}
      <div className="absolute right-3 top-3 z-[1000] flex flex-col gap-2">
        <div className="flex flex-col divide-y divide-slate-200 overflow-hidden rounded-lg shadow-md">
          <button type="button" className={ctrl} onClick={() => zoom(0.5)} aria-label="Zoom in" title="Zoom in">
            <Plus size={16} />
          </button>
          <button type="button" className={ctrl} onClick={() => zoom(-0.5)} aria-label="Zoom out" title="Zoom out">
            <Minus size={16} />
          </button>
        </div>
        {onFullChange && (
          <button
            type="button"
            className={cn(ctrl, "rounded-lg shadow-md")}
            onClick={() => onFullChange(!full)}
            aria-label={full ? "Close full screen" : "Full screen"}
            title={full ? "Close full screen (Esc)" : "Full screen"}
          >
            {full ? <CornersIn size={16} /> : <CornersOut size={16} />}
          </button>
        )}
        <div className="flex flex-col divide-y divide-slate-200 overflow-hidden rounded-lg shadow-md">
          <button type="button" className={ctrl} onClick={home} aria-label="Show the whole mall" title="Show the whole mall">
            <House size={16} />
          </button>
          <button
            type="button"
            className={ctrl}
            onClick={() => setLayersOpen((o) => !o)}
            aria-label="Map layers"
            title="Map layers"
            aria-expanded={layersOpen}
          >
            <StackSimple size={16} />
          </button>
        </div>
        {layersOpen && (
          <div className="w-44 space-y-2 rounded-lg bg-white p-3 text-sm text-slate-800 shadow-md">
            <p className="text-xs font-semibold text-slate-500">Base map</p>
            {(
              [
                ["sat", "Satellite"],
                ["map", "Street map"],
              ] as const
            ).map(([id, label]) => (
              <label key={id} className="flex cursor-pointer items-center gap-2">
                <input type="radio" name="mall-map-base" checked={base === id} onChange={() => setBase(id)} />
                {label}
              </label>
            ))}
            <label className="flex cursor-pointer items-center gap-2 border-t border-slate-200 pt-2">
              <input type="checkbox" checked={showPlan} onChange={(e) => setShowPlan(e.target.checked)} />
              Floor plan drawing
            </label>
          </div>
        )}
      </div>
    </div>
  );
}
