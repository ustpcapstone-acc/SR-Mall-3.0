"use client";

import { useId } from "react";
import { Button, Checkbox, Loader } from "@cloudflare/kumo";
import { getRentRulesAction } from "@/app/actions/terms";
import { rentTerms } from "@/lib/terms";
import { useServerData } from "@/lib/use-server-page";

/** The Terms and Conditions to read, and the box that agrees to them. */
export function RentalTerms({ agreed, onAgreedChange }: { agreed: boolean; onAgreedChange: (agreed: boolean) => void }) {
  const { data, error, reload } = useServerData(null, getRentRulesAction);
  const heading = useId();

  return (
    <div className="space-y-2">
      <h3 id={heading} className="text-sm font-medium text-kumo-default">
        Terms and Conditions: paying rent on time
      </h3>
      <div
        role="region"
        aria-labelledby={heading}
        tabIndex={0}
        className="max-h-44 overflow-y-auto rounded-lg border border-kumo-line p-3 focus-visible:ring-2 focus-visible:ring-primary"
      >
        {data ? (
          <ol className="list-decimal space-y-2 pl-5 text-sm text-kumo-subtle">
            {rentTerms(data).map((term) => (
              <li key={term.title}>
                <strong className="text-kumo-default">{term.title}.</strong> {term.text}
              </li>
            ))}
          </ol>
        ) : error ? (
          <div role="alert" className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-kumo-danger">Couldn&apos;t load the terms.</p>
            <Button type="button" size="sm" variant="secondary" onClick={reload}>
              Try again
            </Button>
          </div>
        ) : (
          <div className="flex justify-center py-6">
            <Loader />
          </div>
        )}
      </div>
      {/* Nothing to agree to until the terms are on screen. */}
      <Checkbox
        label="I have read and agree to the Terms and Conditions."
        checked={agreed}
        disabled={!data}
        onCheckedChange={(v) => onAgreedChange(v === true)}
      />
    </div>
  );
}
