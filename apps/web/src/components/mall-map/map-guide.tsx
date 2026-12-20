import { cn } from "@cloudflare/kumo";
import { MAP_STATUSES } from "@/lib/mall-map";

/** The place picked on the map (STYLE.sel in mall-map-canvas). */
const SELECTED = { id: "selected", label: "Selected", fill: "#f2b51c", line: "#7a4c00" };

/** What the colors on the mall map mean. */
export function MapGuide({ className }: { className?: string }) {
  return (
    <ul aria-label="What the colors mean" className={cn("flex gap-x-4 gap-y-1 text-xs", className)}>
      {[...MAP_STATUSES, SELECTED].map((s) => (
        <li key={s.id} className="flex items-center gap-1.5">
          <span className="size-3 shrink-0 rounded-sm border" style={{ backgroundColor: s.fill, borderColor: s.line }} aria-hidden />
          {s.label}
        </li>
      ))}
    </ul>
  );
}
