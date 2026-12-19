"use client";

/**
 * The mall map at a glance (home page Location section). Linked units show
 * whether they are free; clicking a place names it underneath.
 */
import { useEffect, useMemo, useState } from "react";
import { cn } from "@cloudflare/kumo";
import { MapPin } from "@phosphor-icons/react";
import dynamic from "next/dynamic";
import { getMallMapAction } from "@/app/actions/mall-map";
import { buildPlaces, CATEGORY, FLOOR, unitState, type MapPlace } from "@/lib/mall-map";
import { DEFAULT_FLOOR, type MapFloorId } from "@/lib/mall-map-data";

const MallMapCanvas = dynamic(() => import("./mall-map-canvas").then((m) => m.MallMapCanvas), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse rounded-xl bg-kumo-recessed" />,
});

const LEGEND = [
  { label: "Available to rent", color: "#6ee7b7" },
  { label: "Pending", color: "#fdba74" },
  { label: "Other places", color: "#8e9bb3" },
];

export function MallMapGlance({ className, mapClassName }: { className?: string; mapClassName?: string }) {
  const [places, setPlaces] = useState<MapPlace[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [floor, setFloor] = useState<MapFloorId>(DEFAULT_FLOOR);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getMallMapAction()
      .then((res) => {
        if (!alive) return;
        if (res.success) setPlaces(buildPlaces(res.data.edits, res.data.units).filter((p) => !p.hidden));
        else setError(res.error);
      })
      .catch(() => alive && setError("Couldn't load the mall map."));
    return () => {
      alive = false;
    };
  }, []);

  const selected = useMemo(() => places?.find((p) => p.id === selectedId) ?? null, [places, selectedId]);

  const card = cn(
    "flex flex-col overflow-hidden rounded-2xl border border-kumo-line bg-kumo-base shadow-[0_18px_40px_-32px_rgba(33,25,27,0.4)]",
    className,
  );
  if (error) {
    return (
      <div className={cn(card, "items-center justify-center p-6")}>
        <p className="text-sm text-kumo-subtle">{error}</p>
      </div>
    );
  }
  if (!places) return <div className={cn(card, "animate-pulse")}><div className={cn("bg-kumo-recessed", mapClassName)} /></div>;

  return (
    <div className={card}>
      <MallMapCanvas
        bare
        places={places}
        floor={floor}
        onFloorChange={(f) => {
          setFloor(f);
          setSelectedId(null);
        }}
        selectedId={selectedId}
        onSelect={setSelectedId}
        className={mapClassName}
      />
      <div className="space-y-2.5 border-t border-kumo-line px-4 py-3">
      <p className="flex min-h-5 items-start gap-2 text-sm text-kumo-default" role="status">
        <MapPin size={16} weight="fill" className="mt-0.5 shrink-0 text-primary" aria-hidden />
        <span>
        {selected ? (
          <>
            <b>{selected.name}</b>
            <span className="text-kumo-subtle">
              {", "}
              {[
                CATEGORY[selected.cat].name,
                FLOOR[selected.floor].name,
                selected.unitId ? `Unit ${selected.unitId}` : null,
                unitState(selected.unit)?.word,
              ]
                .filter(Boolean)
                .join(", ")}
            </span>
          </>
        ) : (
          <span className="text-kumo-subtle">Tap a shop or space on the map to see what it is.</span>
        )}
        </span>
      </p>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-kumo-subtle">
        {LEGEND.map((l) => (
          <span key={l.label} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-full" style={{ backgroundColor: l.color }} /> {l.label}
          </span>
        ))}
      </div>
      </div>
    </div>
  );
}
