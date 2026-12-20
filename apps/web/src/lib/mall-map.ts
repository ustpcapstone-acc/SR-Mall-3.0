/**
 * Mall Map: the traced floor plan (mall-map-data.ts) combined with the
 * office's changes and the units linked to places. Plain math here, no
 * Leaflet, so it works on the server and in tests too.
 */
import {
  CATEGORIES,
  FLOORS,
  GEO,
  LABEL_AT,
  PLACES,
  type MapCategoryId,
  type MapFloorId,
  type Pt,
} from "@/lib/mall-map-data";

/** What the office changed on one place (null: the plan's own value). */
export type MapEdit = {
  name?: string | null;
  category?: string | null;
  description?: string | null;
  unitId?: string | null;
  hidden?: boolean;
  photoUrls?: string[];
  status?: string | null;
  unitLabel?: string | null;
  hours?: string | null;
  phone?: string | null;
  keywords?: string | null;
};

/** A shop's public profile, for the place panel. */
export type MapShop = {
  id: string;
  name: string;
  logoUrl: string | null;
  cover: string | null;
  category: string | null;
  description: string | null;
  phone: string | null;
  openingHours: string | null;
  isOpen: boolean;
  /** A sale running now. */
  sale: { title: string; endsOn: string } | null;
};

/** A unit linked to a place: its shop when rented, and whether it is free. */
export type MapUnit = {
  slotId: string;
  unitId: string;
  status: string;
  sqm: number;
  rent: number;
  /** The first photo of the space. */
  photo: string | null;
  shop: MapShop | null;
};

export type MapPlace = {
  id: string;
  floor: MapFloorId;
  cat: MapCategoryId;
  name: string;
  desc: string;
  tag: string | null;
  kind: "unit" | "area";
  poly: Pt[];
  center: Pt;
  /** The number on its badge; null for icon badges (restrooms, stairs, parking, areas). */
  num: number | null;
  areaM2: number;
  /** True when the area was measured from the drawing, not given on the plan. */
  areaIsPlan: boolean;
  hidden: boolean;
  unit: MapUnit | null;
  /** The unit it is linked to. */
  unitId: string | null;
  /** The unit number visitors read: the linked unit, or the one the office typed. */
  unitName: string | null;
  /** What visitors are told about the place; null for an ordinary place. */
  state: MapState | null;
  photos: string[];
  hours: string | null;
  phone: string | null;
  keywords: string | null;
  /** The place this one is, seen from another floor (the Grand Canal). */
  sameAs: string | null;
  /** The same place on its other floor, either way round. */
  other: { id: string; floor: MapFloorId } | null;
  /** The office changed something here. */
  edited: boolean;
  /** The name on the floor plan, before any change. */
  planName: string;
};

export const CATEGORY = Object.fromEntries(CATEGORIES.map((c) => [c.id, c])) as Record<MapCategoryId, (typeof CATEGORIES)[number]>;
export const FLOOR = Object.fromEntries(FLOORS.map((f) => [f.id, f])) as Record<MapFloorId, (typeof FLOORS)[number]>;
const ICON_CATS = new Set<MapCategoryId>(["restroom", "transit", "parking"]);

/* ---------- plan point to latitude / longitude ---------- */
const M_PER_DEG = 111320;
const rad = (d: number) => (d * Math.PI) / 180;

export function toLatLng(pt: Pt): [number, number] {
  const { anchor, bearing, scale } = GEO;
  const dx = (pt[0] - anchor.x) * scale;
  const dy = (pt[1] - anchor.y) * scale;
  const s = Math.sin(rad(bearing));
  const c = Math.cos(rad(bearing));
  const east = dx * s + dy * c;
  const north = dx * c - dy * s;
  return [anchor.lat + north / M_PER_DEG, anchor.lng + east / (M_PER_DEG * Math.cos(rad(anchor.lat)))];
}

/** Metres between two plan points. */
export const planDistance = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]) * GEO.scale;

function centroid(poly: Pt[]): Pt {
  let a = 0;
  let x = 0;
  let y = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const f = poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
    a += f;
    x += (poly[j][0] + poly[i][0]) * f;
    y += (poly[j][1] + poly[i][1]) * f;
  }
  if (Math.abs(a) < 1e-9) return poly[0];
  return [x / (3 * a), y / (3 * a)];
}

function areaOf(poly: Pt[]) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
  return Math.abs(a / 2) * GEO.scale * GEO.scale;
}

const circlePoly = (cx: number, cy: number, r: number, n = 40): Pt[] =>
  Array.from({ length: n }, (_, i) => [cx + r * Math.cos((i / n) * 2 * Math.PI), cy + r * Math.sin((i / n) * 2 * Math.PI)]);

/** Every place of the plan, with the office's changes and linked units applied (hidden ones included). */
export function buildPlaces(edits: Record<string, MapEdit> = {}, units: Record<string, MapUnit> = {}): MapPlace[] {
  let n = 0;
  const numbers = new Map<string, number | null>();
  return PLACES.map((p) => {
    const poly = p.circle ? circlePoly(...p.circle) : (p.poly ?? []);
    const kind = p.kind === "area" ? "area" : "unit";
    const main = p.sameAs ?? p.id;
    const e = edits[main] ?? {};
    const cat = (e.category && e.category in CATEGORY ? e.category : p.cat) as MapCategoryId;
    const iconBadge = kind === "area" || ICON_CATS.has(cat);
    const unit = e.unitId ? (units[e.unitId] ?? null) : null;
    // A rented unit shows its shop's name, unless the office typed one.
    const name = e.name || (unit?.shop && unit.status === "OCCUPIED" ? unit.shop.name : null) || p.name;
    const unitId = e.unitId ?? null;
    const other = PLACES.find((q) => (p.sameAs ? q.id === p.sameAs : q.sameAs === p.id));
    const num = iconBadge ? null : p.sameAs ? (numbers.get(main) ?? null) : ++n;
    numbers.set(p.id, num);
    return {
      id: p.id,
      floor: p.floor,
      cat,
      name,
      desc: e.description ?? p.desc ?? "",
      tag: p.tag ?? null,
      kind,
      poly,
      center: LABEL_AT[p.id] ?? (p.circle ? [p.circle[0], p.circle[1]] : centroid(poly)),
      num,
      areaM2: p.area ?? Math.round(areaOf(poly)),
      areaIsPlan: !p.area,
      hidden: !!e.hidden,
      unit,
      unitId,
      unitName: unitId ?? e.unitLabel ?? null,
      state: stateOf(unit, unitId, e.status ?? p.status ?? null),
      photos: e.photoUrls ?? [],
      hours: e.hours ?? null,
      phone: e.phone ?? null,
      keywords: e.keywords ?? null,
      sameAs: p.sameAs ?? null,
      other: other ? { id: other.id, floor: other.floor } : null,
      edited: !!edits[main],
      planName: p.name,
    };
  });
}

/** The most photos one place can have. */
export const MAX_PHOTOS = 5;

/**
 * What a place can be, in the order the admin list and the color guide show.
 * The colors are the shapes on the map.
 */
export const MAP_STATUSES = [
  { id: "free", label: "Available to rent", hint: "An empty space someone can rent.", fill: "#6ee7b7", line: "#047857" },
  { id: "pending", label: "Pending", hint: "Someone is already applying for it.", fill: "#fdba74", line: "#c2410c" },
  { id: "rented", label: "Rented", hint: "A shop is here already.", fill: "#7cb0f5", line: "#1d4ed8" },
  { id: "notrent", label: "Not for rent", hint: "A big or permanent shop, or a space the mall keeps.", fill: "#e8a0b4", line: "#9f1239" },
  { id: "view", label: "View only", hint: "A place to look at or visit, like the water canal.", fill: "#c4b5fd", line: "#6d28d9" },
  { id: "other", label: "Other places", hint: "Restrooms, stairs, parking and anything else.", fill: "#8e9bb3", line: "#1b2740" },
] as const;

export type MapStatusId = (typeof MAP_STATUSES)[number]["id"];
export type MapState = { id: Exclude<MapStatusId, "other">; word: string };
export const MAP_STATUS = Object.fromEntries(MAP_STATUSES.map((s) => [s.id, s])) as Record<MapStatusId, (typeof MAP_STATUSES)[number]>;

/** These come from the unit itself once a place is linked to one, so the map never disagrees with the unit. */
const UNIT_DECIDES = new Set<string>(["free", "pending", "rented"]);
export const unitDecides = (status: string) => UNIT_DECIDES.has(status);

/** What a unit's own status means on the map. */
export function unitStatusId(status: string): Exclude<MapStatusId, "other" | "view"> {
  if (status === "AVAILABLE") return "free";
  if (status === "RESERVED") return "pending";
  return status === "OCCUPIED" ? "rented" : "notrent";
}

function stateOf(unit: MapUnit | null, unitId: string | null, picked: string | null): MapState | null {
  const manual = picked && picked in MAP_STATUS ? (picked as MapStatusId) : null;
  if (manual && !(unitId && unitDecides(manual))) return manual === "other" ? null : { id: manual, word: MAP_STATUS[manual].label };
  if (!unit) return null;
  const id = unitStatusId(unit.status);
  return { id, word: id === "notrent" ? "Not available" : MAP_STATUS[id].label };
}
