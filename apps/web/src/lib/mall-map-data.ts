// Kept as close to the original data.js as possible, so it can be compared and updated.

/** A point on the floor plan (plan points, see GEO). */
export type Pt = [number, number];
export type MapFloorId = 'loft' | 'ug' | 'lg';
export type MapFloor = { id: MapFloorId; short: string; name: string; image: string };
export type MapCategoryId = 'shops' | 'sports' | 'food' | 'events' | 'services' | 'restroom' | 'transit' | 'parking';
export type MapCategory = { id: MapCategoryId; name: string; icon: string };
/** One place as drawn on the plan. Name, category and description can be changed on the admin Mall Map page. */
export type BasePlace = {
  id: string;
  floor: MapFloorId;
  cat: MapCategoryId;
  name: string;
  /** Floor area in m² from the plan, when it gives one. */
  area?: number;
  tag?: string;
  desc?: string;
  /** Its status until the office picks one (lib/mall-map MAP_STATUSES). */
  status?: 'view';
  /** The same place seen from another floor: it takes that place's number and everything the office set on it. */
  sameAs?: string;
  /** 'area' for big zones (parking, lobby) drawn under the units. */
  kind?: 'area';
  poly?: Pt[];
  /** [cx, cy, r] for round places. */
  circle?: [number, number, number];
};

/* Sophie Red Mall: map data (copied from the sophiered-map project)
 * ------------------------------------------------------------------
 * Every shape is traced from SR-MALL-FLOOR-PLAN.pdf (Palad Design
 * Consultants, as-built plan). Coordinates are in "plan points": the
 * Upper Ground sheet's PDF points (1 pt = 0.1282 m, worked out from the
 * 106.77 m between grids A and Q). The rear "upper portion" sheets were
 * shifted onto the same frame, so one coordinate system covers the
 * whole mall.
 *
 * components/mall-map turns plan points into lat/lng with GEO below. To nudge the
 * overlay so it sits on the imagery, change anchor/bearing/scale only.
 */
export const MALL = {
  name: 'Sophie Red Mall',
  short: 'SR Mall',
  address: 'National Highway, Brgy. Luz Banzon, Jasaan, Misamis Oriental 9002',
  pin: [8.6401918, 124.7642264],
  googleMaps: 'https://www.google.com/maps/place/Sophie+Red+Mall/@8.6401865,124.763964,21z/data=!4m9!1m2!2m1!1snational+highway+in+Brgy.+Luz+Banzon,+Jasaan,+Misamis+Oriental,+9002,+Philippines!3m5!1s0x32ffe583faa1a8b5:0x4465b912f19f4403!8m2!3d8.6401918!4d124.7642264!16s%2Fg%2F11r9ngrmtw?hl=en-US',
  streetView: 'https://www.google.com/maps/@8.6404261,124.7644808,3a,75y,223.62h,77.96t/data=!3m7!1e1!3m5!1sf-jQLCAe1SFumYubBdBC4A!2e0!6shttps:%2F%2Fstreetviewpixels-pa.clients6.google.com%2Fv1%2Fthumbnail%3Fcb_client%3Dmaps_sv.tactile%26w%3D900%26h%3D600%26pitch%3D12.038397990478558%26panoid%3Df-jQLCAe1SFumYubBdBC4A%26yaw%3D223.62075870081335!7i16384!8i8192?hl=en-US'
};

/* Georeference: plan point (anchor.x, anchor.y) sits at anchor.lat/lng.
 * bearing = compass bearing of the plan's +x axis (grid A -> grid Q).
 * scale   = metres per plan point. */
export const GEO = {
  // fitted against Esri imagery: front facade midpoint on the roof's highway edge
  anchor: { x: 561, y: 548, lat: 8.6401537, lng: 124.7642612 },
  bearing: 327.5,
  scale: 0.122
};

/* Floor drawings (see assets/). Image covers plan rect x 40..1190, y -500..740 */
export const PLAN_IMAGE_RECT = { x0: 40, y0: -500, x1: 1190, y1: 740 };

export const FLOORS: MapFloor[] = [
  { id: 'loft', short: 'L', name: 'Loft / Barracks', image: '/mall-map/plan-loft.webp' },
  { id: 'ug', short: 'UG', name: 'Upper Ground', image: '/mall-map/plan-upper.webp' },
  { id: 'lg', short: 'LG', name: 'Lower Ground', image: '/mall-map/plan-lower.webp' }
];
export const DEFAULT_FLOOR: MapFloorId = 'ug';

export const CATEGORIES: MapCategory[] = [
  { id: 'shops', name: 'Shops', icon: 'bag' },
  { id: 'sports', name: 'Sports Equipment', icon: 'dumbbell' },
  { id: 'food', name: 'Food & Dining', icon: 'food' },
  { id: 'events', name: 'Events & Leisure', icon: 'star' },
  { id: 'services', name: 'Services', icon: 'wrench' },
  { id: 'restroom', name: 'Restrooms', icon: 'restroom' },
  { id: 'transit', name: 'Stairs & Escalators', icon: 'stairs' },
  { id: 'parking', name: 'Parking', icon: 'car' }
];

/* ---- shape helpers (plan points) --------------------------------- */
const R = (x0: number, y0: number, x1: number, y1: number): Pt[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
function arc(cx: number, cy: number, r: number, a0: number, a1: number, steps = 24): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (a0 + (a1 - a0) * i / steps) * Math.PI / 180;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}
// one cell of a quad strip [a,b,c,d] (a-b = start edge, d-c = end edge), split into n along a->d
function cell(q: Pt[], n: number, i: number): Pt[] {
  const [a, b, c, d] = q, L = (p: Pt, r: Pt, t: number): Pt => [p[0] + (r[0] - p[0]) * t, p[1] + (r[1] - p[1]) * t];
  const t0 = i / n, t1 = (i + 1) / n;
  return [L(a, d, t0), L(b, c, t0), L(b, c, t1), L(a, d, t1)];
}
// sub-rectangle of a parallelogram o + s*u + t*v, s,t in [0,1]
function para(o: Pt, u: Pt, v: Pt, s0: number, s1: number, t0: number, t1: number): Pt[] {
  const P = (s: number, t: number): Pt => [o[0] + s * u[0] + t * v[0], o[1] + s * u[1] + t * v[1]];
  return [P(s0, t0), P(s1, t0), P(s1, t1), P(s0, t1)];
}

const BARRACKS: { o: Pt; u: Pt; v: Pt } = { o: [705, -232], u: [58, -99], v: [115, 54] };
const WING_L: Pt[] = [[593, -257], [604, -253], [559, -134], [536, -140]];
const WING_R: Pt[] = [[606, -252], [668, -231], [621, -111], [590, -122]];
const DROP_OFF = arc(585, 645.5, 105.5, 200, 340);

/* ---- places ------------------------------------------------------
 * kind: 'unit' (default), 'area' (big zones such as parking, drawn under units)
 */
export const PLACES: BasePlace[] = [
  /* ================= UPPER GROUND ================= */
  { id: 'robinsons', floor: 'ug', cat: 'shops', name: 'Robinsons Supermarket', area: 2604.78,
    desc: 'Anchor supermarket in the rear wing of the mall.',
    poly: [[390, 150], [591, -257], [705, -230], [763, -330], [867, -280], [819, -178], [1003, -123], [987, -75], [901, -6], [687, -6], [687, 150]] },
  { id: 'jollibee', floor: 'ug', cat: 'food', name: 'Jollibee', area: 634, tag: 'Proposed retail',
    desc: 'Corner restaurant facing the National Highway, with drive-thru lane around it.',
    poly: [[188, 408], [203, 393], [383, 393], [398, 408], [398, 516], [322, 516], [322, 503], [188, 503]] },
  { id: 'resto-1', floor: 'ug', cat: 'food', name: 'Restaurant 1', area: 245, tag: 'Proposed restaurant', poly: R(426, 364, 522, 516) },
  { id: 'resto-2', floor: 'ug', cat: 'food', name: 'Restaurant 2', area: 190.2, tag: 'Proposed restaurant', poly: R(652, 411, 745, 534) },
  { id: 'resto-3', floor: 'ug', cat: 'food', name: 'Restaurant 3', area: 190.6, tag: 'Proposed restaurant', poly: R(745, 411, 838, 534) },
  { id: 'resto-4', floor: 'ug', cat: 'food', name: 'Restaurant 4', area: 126.67, tag: 'Proposed restaurant', poly: R(838, 411, 900, 534) },
  { id: 'retail-corner', floor: 'ug', cat: 'shops', name: 'Corner Retail', area: 145.45, tag: 'Proposed retail', poly: [[900, 411], [940, 411], [998, 534], [900, 534]] },
  { id: 'retail-13', floor: 'ug', cat: 'shops', name: 'Retail Store 13', area: 41.24, poly: R(651, 290, 698, 349) },
  { id: 'retail-14', floor: 'ug', cat: 'shops', name: 'Retail Store 14', area: 44.17, poly: R(698, 290, 742, 349) },
  { id: 'retail-15', floor: 'ug', cat: 'shops', name: 'Retail Store 15', area: 44.24, poly: R(742, 290, 787, 349) },
  { id: 'retail-16', floor: 'ug', cat: 'shops', name: 'Retail Store 16', area: 44.16, poly: R(787, 290, 833, 349) },
  { id: 'retail-17', floor: 'ug', cat: 'shops', name: 'Retail Store 17', area: 56.33, poly: R(652, 373, 742, 410) },
  { id: 'retail-18', floor: 'ug', cat: 'shops', name: 'Retail Store 18', area: 56.18, poly: R(742, 373, 833, 410) },
  { id: 'retail-19', floor: 'ug', cat: 'shops', name: 'Retail Store 19', area: 36.56, poly: R(833, 373, 891, 410) },
  { id: 'retail-20', floor: 'ug', cat: 'shops', name: 'Retail Store 20', area: 22.33, poly: R(891, 373, 928, 410) },
  { id: 'retail-21', floor: 'ug', cat: 'shops', name: 'Retail Store 21', area: 24.25, poly: [[928, 373], [955, 373], [970, 410], [928, 410]] },
  { id: 'retail-22', floor: 'ug', cat: 'shops', name: 'Retail 22', area: 61, desc: 'Kiosk in the main entrance lobby.', poly: R(565, 362, 615, 445) },

  { id: 'stall-1', floor: 'ug', cat: 'food', name: 'Food Stall 1', poly: R(160, 267, 191, 294) },
  { id: 'stall-2', floor: 'ug', cat: 'food', name: 'Food Stall 2', poly: R(160, 294, 191, 318) },
  { id: 'stall-3', floor: 'ug', cat: 'food', name: 'Food Stall 3', poly: R(160, 336, 208, 363) },
  { id: 'stall-4', floor: 'ug', cat: 'food', name: 'Food Stall 4', poly: R(208, 336, 238, 363) },
  { id: 'stall-5', floor: 'ug', cat: 'food', name: 'Food Stall 5', poly: R(238, 336, 270, 363) },
  { id: 'stall-6', floor: 'ug', cat: 'food', name: 'Food Stall 6', poly: R(270, 336, 302, 363) },
  { id: 'stall-7', floor: 'ug', cat: 'food', name: 'Food Stall 7', poly: R(302, 336, 334, 363) },
  { id: 'stall-8', floor: 'ug', cat: 'food', name: 'Food Stall 8', poly: R(334, 336, 365, 363) },
  { id: 'stall-9', floor: 'ug', cat: 'food', name: 'Food Stall 9', poly: R(365, 336, 397, 363) },
  { id: 'stall-10', floor: 'ug', cat: 'food', name: 'Food Stall 10', poly: R(397, 336, 428, 363) },
  { id: 'stall-11', floor: 'ug', cat: 'food', name: 'Food Stall 11', poly: R(428, 336, 458, 363) },
  { id: 'stall-12', floor: 'ug', cat: 'food', name: 'Food Stall 12', poly: R(320, 192, 365, 220) },
  { id: 'stall-13', floor: 'ug', cat: 'food', name: 'Food Stall 13', poly: R(365, 192, 398, 220) },
  { id: 'stall-14', floor: 'ug', cat: 'food', name: 'Food Stall 14', poly: R(398, 192, 434, 220) },
  { id: 'stall-15', floor: 'ug', cat: 'food', name: 'Food Stall 15', poly: R(434, 192, 475, 221) },
  { id: 'food-park', floor: 'ug', cat: 'food', name: 'Food Park', kind: 'area',
    desc: 'Shared seating for the food stalls.', poly: [[191, 222], [460, 222], [460, 334], [191, 334]] },

  { id: 'events-space', floor: 'ug', cat: 'events', name: 'Open Space (Events)', kind: 'area',
    desc: 'Open court for mall events and pop-ups, next to the escalators.', poly: R(462, 252, 640, 356) },
  { id: 'function-hall', floor: 'ug', cat: 'events', name: 'Function Hall',
    desc: 'Banquet hall with stage, buffet tables and its own food preparation area.',
    poly: [[760, 150], [862, 150], [940, 125], [975, 25], [1100, 62], [1052, 211], [892, 248], [840, 222], [760, 222]] },
  { id: 'food-prep', floor: 'ug', cat: 'services', name: 'Food Preparation Area', poly: R(700, 146, 732, 178) },
  { id: 'reception', floor: 'ug', cat: 'services', name: 'Reception Area', desc: 'Function hall reception and lobby.', poly: R(760, 222, 840, 262) },
  // The Grand Canal is one place on two floors: this opening, and the water below it (lg-canal).
  { id: 'atrium', floor: 'ug', cat: 'events', name: 'Grand Canal', status: 'view', circle: [835, 65, 36],
    desc: 'Circular atrium looking down onto the water canal and gazebo on the Lower Ground.' },
  { id: 'lobby', floor: 'ug', cat: 'services', name: 'Main Entrance Lobby', kind: 'area',
    desc: 'Main entrance from the drop-off, leading to the events space and escalators.', poly: R(522, 360, 650, 540) },

  { id: 'wc-ug', floor: 'ug', cat: 'restroom', name: 'Restrooms', desc: 'Male, female and PWD toilets.', poly: [[834, 262], [905, 262], [940, 349], [834, 349]] },
  { id: 'wc-hall', floor: 'ug', cat: 'restroom', name: 'Function Hall Restrooms', poly: R(840, 222, 890, 255) },
  { id: 'esc-ug', floor: 'ug', cat: 'transit', name: 'Escalators', desc: 'Up from / down to the Lower Ground.', poly: R(628, 207, 696, 250) },
  { id: 'loading-bay', floor: 'ug', cat: 'services', name: 'Loading Bay', desc: 'Service court for supermarket deliveries.', poly: [[763, -330], [807, -413], [910, -370], [867, -280]] },

  { id: 'parking-front', floor: 'ug', cat: 'parking', name: 'Front Parking', kind: 'area',
    desc: 'Open parking along the National Highway frontage.', poly: [[150, 548], [1000, 548], [1012, 592], [150, 592]] },
  { id: 'drop-off', floor: 'ug', cat: 'parking', name: 'Drop-off', kind: 'area',
    desc: 'Covered drop-off in front of the main entrance.', poly: DROP_OFF },

  /* ================= LOWER GROUND ================= */
  { id: 'lg-parking-front', floor: 'lg', cat: 'parking', name: 'Basement Parking', kind: 'area',
    desc: 'Covered parking under the front of the mall, entered from the ramp beside the building.',
    poly: [[125, 215], [470, 215], [470, 250], [760, 250], [760, 300], [905, 300], [950, 410], [125, 410]] },
  { id: 'lg-parking-rear', floor: 'lg', cat: 'parking', name: 'Rear Parking', kind: 'area',
    desc: 'Parking under the supermarket wing.',
    poly: [[395, 150], [592, -255], [705, -230], [763, -330], [807, -413], [910, -370], [867, -280], [820, -178], [790, -110], [700, -110], [700, 150]] },
  { id: 'lg-moto', floor: 'lg', cat: 'parking', name: 'Motorcycle Parking', poly: R(226, 251, 426, 271) },

  { id: 'lg-store-3', floor: 'lg', cat: 'shops', name: 'Retail Store 3', poly: [[765, 247], [895, 247], [906, 290], [765, 290]] },
  { id: 'lg-store-4', floor: 'lg', cat: 'shops', name: 'Retail Store 4', area: 130.81, poly: [[765, 151], [866, 151], [884, 222], [765, 222]] },
  { id: 'lg-store-5', floor: 'lg', cat: 'shops', name: 'Retail Store 5', area: 166.69, poly: [[866, 151], [964, 126], [985, 222], [890, 247]] },
  { id: 'lg-store-6', floor: 'lg', cat: 'shops', name: 'Retail Store 6', area: 172.85, poly: [[964, 126], [982, 90], [1080, 119], [1050, 210], [985, 222]] },
  { id: 'lg-store-7', floor: 'lg', cat: 'shops', name: 'Retail Store 7', area: 104.38, poly: [[995, 30], [1100, 59], [1080, 119], [980, 90]] },
  { id: 'lg-retail-1', floor: 'lg', cat: 'shops', name: 'Retail 1', poly: [[493, -74], [536, -69], [530, -26], [484, -40]] },
  { id: 'lg-retail-2', floor: 'lg', cat: 'shops', name: 'Retail 2', poly: [[536, -69], [544, -60], [576, -46], [573, -11], [530, -26]] },
  ...[0, 1, 2, 3, 4].map((i): BasePlace => ({ id: `lg-kiosk-a${i + 1}`, floor: 'lg', cat: 'shops', name: `Retail Unit A${i + 1}`, poly: cell(WING_L, 5, i) })),
  ...[0, 1, 2, 3, 4, 5].map((i): BasePlace => ({ id: `lg-kiosk-b${i + 1}`, floor: 'lg', cat: 'shops', name: `Retail Unit B${i + 1}`, poly: cell(WING_R, 6, i) })),

  { id: 'lg-canal', floor: 'lg', cat: 'events', name: 'Grand Canal', status: 'view', sameAs: 'atrium',
    desc: 'Water canal (336 m²) with a round gazebo under the rotunda, crossed by two bridgeways.',
    poly: [[700, 20], [975, 15], [962, 112], [860, 135], [755, 135], [700, 100]] },

  { id: 'wc-lg', floor: 'lg', cat: 'restroom', name: 'Restrooms', desc: 'Male and female toilets, beside the proposed elevator.', poly: R(510, 198, 603, 226) },
  { id: 'esc-lg', floor: 'lg', cat: 'transit', name: 'Escalators', desc: 'Up to the Upper Ground.', poly: R(617, 206, 700, 251) },
  { id: 'lg-admin', floor: 'lg', cat: 'services', name: 'Admin Office & Reception', desc: 'Mall administration, clerical room and pantry.', poly: R(491, 360, 631, 406) },
  { id: 'lg-power-front', floor: 'lg', cat: 'services', name: 'Genset, EE & Transformer Rooms', poly: [[234, 190], [363, 161], [363, 203], [234, 214]] },
  { id: 'lg-genset', floor: 'lg', cat: 'services', name: 'Genset Room', poly: R(799, -63, 836, -23) },
  { id: 'lg-ee', floor: 'lg', cat: 'services', name: 'EE Room', poly: R(836, -63, 864, -23) },
  { id: 'lg-transformer', floor: 'lg', cat: 'services', name: 'Transformer Room', poly: R(864, -63, 901, -23) },
  { id: 'lg-pump', floor: 'lg', cat: 'services', name: 'Pump Room', poly: R(799, -23, 850, -6) },
  { id: 'lg-filtration', floor: 'lg', cat: 'services', name: 'Canal Filtration Room', poly: R(850, -23, 901, -6) },
  { id: 'lg-garbage', floor: 'lg', cat: 'services', name: 'Garbage Room', poly: R(959, -134, 1004, -97) },
  { id: 'lg-waste', floor: 'lg', cat: 'services', name: 'Transitory Waste Storage', poly: R(941, -97, 999, -74) },

  /* ================= LOFT / BARRACKS ================= */
  { id: 'loft-living', floor: 'loft', cat: 'services', name: 'Living & Dining Area', poly: para(BARRACKS.o, BARRACKS.u, BARRACKS.v, 0, 0.55, 0, 0.4) },
  { id: 'loft-manager', floor: 'loft', cat: 'services', name: "Manager's Room", poly: para(BARRACKS.o, BARRACKS.u, BARRACKS.v, 0.65, 1, 0, 0.2) },
  { id: 'loft-male', floor: 'loft', cat: 'services', name: 'Male Dormitory', poly: para(BARRACKS.o, BARRACKS.u, BARRACKS.v, 0.55, 1, 0.2, 0.5) },
  { id: 'loft-female', floor: 'loft', cat: 'services', name: 'Female Dormitory', poly: para(BARRACKS.o, BARRACKS.u, BARRACKS.v, 0, 0.6, 0.5, 1) },
  { id: 'loft-tb', floor: 'loft', cat: 'restroom', name: 'Staff T&B', desc: 'Male and female toilet & bath.', poly: para(BARRACKS.o, BARRACKS.u, BARRACKS.v, 0.62, 1, 0.5, 1) },
  { id: 'loft-stairs', floor: 'loft', cat: 'transit', name: 'Barracks Stairs', poly: para(BARRACKS.o, BARRACKS.u, BARRACKS.v, 0, 0.5, 0.4, 0.5) }
];

/* Label positions for shapes whose centroid falls in an awkward spot */
export const LABEL_AT: Record<string, Pt> = {
  'robinsons': [640, -60], 'function-hall': [965, 150], 'lg-parking-rear': [655, -150],
  'lg-parking-front': [300, 330], 'lg-canal': [915, 70], 'drop-off': [585, 590], 'food-park': [325, 280]
};

/* Building outline, drawn as a light "paper" base under each floor */
export const FOOTPRINT: Pt[] = [[122, 548], [115, 240], [390, 150], [591, -257], [705, -230], [763, -330], [807, -413], [910, -370], [867, -280], [819, -178], [1003, -123], [987, -75], [901, -6], [975, 25], [1100, 62], [1052, 211], [915, 240], [1000, 548]];

/* Roof outlines drawn on the Loft floor, not clickable */
export const ROOFS: Pt[][] = [
  [[390, 150], [591, -257], [705, -230], [705, -232], [820, -178], [1003, -123], [987, -75], [901, -6], [687, -6], [687, 150]],
  [[687, -6], [901, -6], [1100, 62], [1052, 211], [892, 248], [687, 248]],
  [[122, 548], [115, 240], [390, 150], [687, 150], [687, 248], [915, 240], [1000, 548]]
];
