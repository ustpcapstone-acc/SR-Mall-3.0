"use client";

import { forwardRef } from "react";

export const AGREE_ERROR = "Please agree to the Terms of Use and Privacy Policy to continue.";

/** "I agree to the Terms of Use and Privacy Policy", required to sign in or sign up. */
export const AgreeToTerms = forwardRef<HTMLInputElement, { checked: boolean; onChange: (v: boolean) => void; invalid?: boolean }>(
  function AgreeToTerms({ checked, onChange, invalid }, ref) {
    const link = "font-semibold text-primary underline underline-offset-2";
    return (
      <label className="flex cursor-pointer items-start gap-2.5 text-sm leading-snug text-kumo-default">
        <input
          ref={ref}
          type="checkbox"
          required
          checked={checked}
          aria-invalid={invalid || undefined}
          onChange={(e) => onChange(e.target.checked)}
          className="mt-0.5 size-4 shrink-0 cursor-pointer accent-[var(--color-primary)]"
        />
        <span>
          I have read and agree to the{" "}
          <a href="/terms" target="_blank" rel="noopener" className={link}>
            Terms of Use
          </a>{" "}
          and{" "}
          <a href="/privacy" target="_blank" rel="noopener" className={link}>
            Privacy Policy
          </a>
          , including how my data is used and kept.
        </span>
      </label>
    );
  },
);
