/**
 * How many spaces a tenant account rents now. Active leases are the record of
 * it; an older tenant with a unit but no lease shows that unit and says so.
 * Safe to import from client and server code.
 */
export type TenantSpace = {
  unitId: string;
  /** Null when no rent is recorded. */
  monthlyRent: number | null;
  startDate: string | null;
  /** Rent is paid through this day. */
  endDate: string | null;
};

export type TenantSpaces = {
  id: string;
  shopName: string;
  ownerName: string | null;
  email: string | null;
  spaces: TenantSpace[];
  /** Total for a month, over the spaces that have a rent. */
  monthlyRent: number;
  /** True when there is no lease and the space comes from the tenant's account only. */
  noLease: boolean;
};

export const spacesText = (n: number) => `${n} ${n === 1 ? "space" : "spaces"}`;

/** Tenants matching every word typed: shop, owner, email or a unit they rent. */
export function searchTenantSpaces(list: TenantSpaces[], query: string): TenantSpaces[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return list.filter((t) => {
    const text = [t.shopName, t.ownerName, t.email, ...t.spaces.map((s) => s.unitId)].map((f) => (f ?? "").toLowerCase()).join(" ");
    return words.every((w) => text.includes(w));
  });
}

/** Most spaces first, then by shop name. */
export const mostSpaces = (list: TenantSpaces[]) =>
  [...list].sort((a, b) => b.spaces.length - a.spaces.length || a.shopName.localeCompare(b.shopName));
