import { SealCheck } from "@phosphor-icons/react/dist/ssr";
import { cn } from "@cloudflare/kumo";

/** The check mark that says the mall office verified this tenant account. */
export function VerifiedBadge({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <span title="Verified by SR Mall" className={cn("inline-flex shrink-0 items-center text-sky-500", className)}>
      <SealCheck size={size} weight="fill" aria-hidden />
      <span className="sr-only">Verified by SR Mall</span>
    </span>
  );
}
