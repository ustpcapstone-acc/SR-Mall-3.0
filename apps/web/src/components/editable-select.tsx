"use client";

import { useEffect, useRef, useState } from "react";
import { Autocomplete, cn } from "@cloudflare/kumo";
import { CaretUpDown } from "@phosphor-icons/react";
import { CATEGORY_MAX } from "@/lib/shop-categories";

type Option = string | { value: string; label: string };

/**
 * A list you can also type in: pick a choice, or write your own in the same
 * field. The saved value is the picked choice, or the typed text as it is.
 */
export function EditableSelect({
  value,
  onChange,
  options,
  label,
  ariaLabel,
  description,
  error,
  placeholder = "Choose or type your own",
  className,
  inputClassName,
}: {
  value: string;
  onChange: (value: string) => void;
  options: readonly Option[];
  /** Shown above the field. Leave out when the page has its own heading, and give `ariaLabel`. */
  label?: string;
  ariaLabel?: string;
  description?: React.ReactNode;
  error?: string;
  placeholder?: string;
  className?: string;
  /** For pages with their own input style. */
  inputClassName?: string;
}) {
  const list = options.map((o) => (typeof o === "string" ? { value: o, label: o } : o));
  const labelOf = (v: string) => list.find((o) => o.value === v)?.label ?? v;
  const valueOf = (text: string) => list.find((o) => o.label.toLowerCase() === text.trim().toLowerCase())?.value ?? text;

  // Shown as typed, even when it spells a listed choice in other capitals.
  const [typed, setTyped] = useState("");
  const text = valueOf(typed) === value ? typed : labelOf(value);
  // Typing narrows the list; only opening it shows every choice.
  const [search, setSearch] = useState("");
  const shown = list.map((o) => o.label).filter((l) => l.toLowerCase().includes(search));

  const box = useRef<HTMLDivElement>(null);
  // The input takes no extra attributes, so the name is set on it here.
  useEffect(() => {
    if (ariaLabel) box.current?.querySelector("input")?.setAttribute("aria-label", ariaLabel);
  }, [ariaLabel]);
  /** Marks the whole text, so the next key typed replaces a picked choice. */
  const markAll = () => requestAnimationFrame(() => box.current?.querySelector("input")?.select());

  const markPicked = (target: EventTarget) => {
    if (target instanceof HTMLInputElement && list.some((o) => o.value === value)) markAll();
  };

  return (
    <div
      ref={box}
      className={cn("min-w-0", className)}
      // Both: a click puts the cursor back after focus has marked the text.
      onFocus={(e) => markPicked(e.target)}
      onClick={(e) => markPicked(e.target)}
    >
      <Autocomplete
        label={label}
        description={description}
        error={error}
        items={shown}
        // The list is already narrowed above.
        filter={null}
        openOnInputClick
        value={text}
        onValueChange={(next: string, details: { reason: string }) => {
          const clean = next.slice(0, CATEGORY_MAX);
          const picked = details.reason === "item-press";
          setTyped(clean);
          setSearch(picked ? "" : clean.trim().toLowerCase());
          onChange(valueOf(clean));
          if (picked) markAll();
        }}
        onOpenChange={(open: boolean) => {
          if (!open) setSearch("");
        }}
      >
        <div className="relative w-full">
          <Autocomplete.InputGroup placeholder={placeholder} className={cn("w-full pr-9", inputClassName)} />
          <CaretUpDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-kumo-subtle" />
        </div>
        <Autocomplete.Content>
          <Autocomplete.List>
            {(item: string) => (
              <Autocomplete.Item key={item} value={item}>
                {item}
              </Autocomplete.Item>
            )}
          </Autocomplete.List>
        </Autocomplete.Content>
      </Autocomplete>
    </div>
  );
}
