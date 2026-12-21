/**
 * The home page hero carousel: every live ad takes its turn, one on screen,
 * in order, then it starts again. Client/server safe.
 */
/** Ads of the same owner are kept this far apart where possible. */
const SPREAD = 3;
/** How long one ad stays on screen. */
export const HERO_SLIDE_MS = 8000;

/** Keeps the given order, but spreads out ads of the same owner so the same tenant doesn't show twice in a row. */
export function spreadByOwner<T>(ads: T[], ownerOf: (ad: T) => string): T[] {
  const left = [...ads];
  const out: T[] = [];
  while (left.length) {
    const recent = out.slice(-(SPREAD - 1)).map(ownerOf);
    const next = left.findIndex((ad) => !recent.includes(ownerOf(ad)));
    out.push(...left.splice(Math.max(next, 0), 1));
  }
  return out;
}

/** The ad after this one, back to the first after the last. */
export const nextAd = (index: number, total: number) => (total > 0 ? (index + 1) % total : 0);
