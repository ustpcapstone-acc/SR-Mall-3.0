"use client";

/**
 * How many are left, as one control: minus, a number to type in, plus. Typing is
 * for big changes (a delivery of 200); the buttons are for one at a time. A typed
 * number is kept when the box is left or Enter is pressed. Left empty, nothing changes.
 */
import { useRef, useState } from "react";
import { Button } from "@cloudflare/kumo";
import { Minus, Plus } from "@phosphor-icons/react";
import { MAX_STOCK } from "@/lib/products";

export function StockEditor({
  value,
  name,
  onSet,
  onStep,
}: {
  /** Units on hand; null when the shop doesn't count this product. */
  value: number | null;
  /** The product's name, for screen readers. */
  name: string;
  /** Keep this number. */
  onSet: (count: number) => void;
  /** One more (1) or one less (-1), worked out from the latest list. */
  onStep: (by: 1 | -1) => void;
}) {
  /** What is being typed; null while the box just shows the saved number. */
  const [draft, setDraft] = useState<string | null>(null);
  /** Escape was pressed: leaving the box must not keep what was typed. */
  const cancelled = useRef(false);
  const counted = value !== null;

  const keep = () => {
    if (cancelled.current) {
      cancelled.current = false;
    } else if (draft !== null && draft !== "") {
      onSet(Math.min(MAX_STOCK, parseInt(draft, 10)));
    }
    setDraft(null);
  };

  return (
    <div className="flex items-center gap-1.5">
      {counted && (
        <Button
          size="sm"
          variant="secondary"
          shape="square"
          icon={<Minus />}
          aria-label={`One less ${name}`}
          disabled={value === 0}
          onClick={() => onStep(-1)}
        />
      )}
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        aria-label={`Stock of ${name}`}
        title={counted ? "Type a number, then press Enter" : "Type a number to start counting this product"}
        placeholder={counted ? "" : "Count"}
        maxLength={7}
        value={draft ?? (counted ? String(value) : "")}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value.replace(/\D/g, ""))}
        onBlur={keep}
        onKeyDown={(e) => {
          // Leaving the box keeps the number, so Enter only has to leave it.
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          } else if (e.key === "Escape") {
            cancelled.current = true;
            e.currentTarget.blur();
          }
        }}
        className="h-8 w-16 rounded-lg border border-kumo-line bg-kumo-base px-1 text-center text-sm font-semibold tabular-nums text-kumo-default placeholder:font-normal placeholder:text-kumo-subtle focus:border-kumo-brand focus:outline-none focus:ring-2 focus:ring-kumo-brand"
      />
      {counted && (
        <Button
          size="sm"
          variant="secondary"
          shape="square"
          icon={<Plus />}
          aria-label={`One more ${name}`}
          disabled={value >= MAX_STOCK}
          onClick={() => onStep(1)}
        />
      )}
    </div>
  );
}
