"use client";

/**
 * Available Spaces: the mall map for visitors. Places the office linked to a
 * unit show whether it can be rented, and open the same unit details as the
 * list does.
 */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Banner, Button } from "@cloudflare/kumo";
import type { AreaSlot } from "@srmall/database";
import { getMallMapAction } from "@/app/actions/mall-map";
import { buildPlaces, type MapEdit, type MapUnit } from "@/lib/mall-map";
import { slotAccess } from "@/lib/slot-live";
import { MallMapExplorer } from "./mall-map-explorer";

export function PublicMallMap({
  slots,
  viewerId,
  onOpen,
}: {
  /** Every unit, kept live by the page: the map uses its current status. */
  slots: AreaSlot[];
  viewerId?: string | null;
  onOpen: (slot: AreaSlot) => void;
}) {
  const [data, setData] = useState<{ edits: Record<string, MapEdit>; units: Record<string, MapUnit> } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getMallMapAction()
      .then((res) => {
        if (!alive) return;
        if (res.success) setData(res.data);
        else setError(res.error);
      })
      .catch(() => alive && setError("Couldn't load the mall map."));
    return () => {
      alive = false;
    };
  }, []);

  const bySlot = useMemo(() => new Map(slots.map((s) => [s.unit_id, s])), [slots]);
  const places = useMemo(() => {
    if (!data) return null;
    // The page's copy of each unit is live (a reservation flips it to Pending).
    const units = Object.fromEntries(
      Object.entries(data.units).map(([id, u]) => [id, { ...u, status: bySlot.get(id)?.status ?? u.status }]),
    );
    return buildPlaces(data.edits, units);
  }, [data, bySlot]);

  if (error) return <Banner variant="error" description={error} />;
  if (!places) return <div className="h-[60vh] animate-pulse rounded-xl bg-kumo-base" />;

  return (
    <MallMapExplorer
      places={places}
      detailExtra={(p) => {
        const slot = p.unitId ? bySlot.get(p.unitId) : undefined;
        const open = slot ? slotAccess(slot as never, viewerId).open : false;
        return (
          <div className="space-y-2">
            {slot && open && (
              <Button variant="primary" className="w-full justify-center" onClick={() => onOpen(slot)}>
                View Unit {slot.unit_id} and reserve
              </Button>
            )}
            {slot && !open && slot.status === "RESERVED" && (
              <Button variant="secondary" className="w-full justify-center" onClick={() => onOpen(slot)}>
                Why Unit {slot.unit_id} is pending
              </Button>
            )}
            {p.unit?.shop && p.unit.status === "OCCUPIED" && (
              <Link
                href={`/shop/${p.unit.shop.id}`}
                className="flex h-10 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-hover"
              >
                See {p.unit.shop.name}&apos;s products
              </Link>
            )}
          </div>
        );
      }}
    />
  );
}
