/**
 * The home page hero carousel: at most three ads at a time, one on screen.
 * After a round of three the group moves on by one (1 2 3, 2 3 4, 3 4 5 ...),
 * so every ad gets its turn however many there are. Client/server safe.
 */
export const HERO_GROUP = 3;
/** How long one ad stays on screen. */
export const HERO_SLIDE_MS = 8000;

/** Keeps the given order, but spreads out ads of the same owner so one group shows three different tenants where possible. */
export function spreadByOwner<T>(ads: T[], ownerOf: (ad: T) => string): T[] {
  const left = [...ads];
  const out: T[] = [];
  while (left.length) {
    const recent = out.slice(-(HERO_GROUP - 1)).map(ownerOf);
    const next = left.findIndex((ad) => !recent.includes(ownerOf(ad)));
    out.push(...left.splice(Math.max(next, 0), 1));
  }
  return out;
}

export type HeroSpot = { start: number; pos: number };

export const groupSize = (total: number) => Math.min(HERO_GROUP, total);

/** Which ads are in the group on now. */
export const heroGroup = (spot: HeroSpot, total: number) =>
  Array.from({ length: groupSize(total) }, (_, i) => (spot.start + i) % total);

/** The next ad of the group, or the first of the next group. */
export function nextSpot(spot: HeroSpot, total: number): HeroSpot {
  if (spot.pos + 1 < groupSize(total)) return { ...spot, pos: spot.pos + 1 };
  return { start: total > HERO_GROUP ? (spot.start + 1) % total : 0, pos: 0 };
}
