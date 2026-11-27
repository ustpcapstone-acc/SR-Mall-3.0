"use client";

import { Button, Loader } from "@cloudflare/kumo";
import { getTermsAgreedAction } from "@/app/actions/terms";
import { formatPHDateTime } from "@/lib/ph-date";
import type { TermsAgreed } from "@/lib/terms";
import { useServerData } from "@/lib/use-server-page";

const what = (a: TermsAgreed) =>
  a.context === "REGISTRATION" ? "When registering as a tenant" : `When reserving Unit ${a.unitId ?? ""}`;

/** When this account agreed to the Terms and Conditions, and the wording then. */
export function TermsAgreedList({ userId }: { userId: string }) {
  const { data, error, reload } = useServerData(userId, getTermsAgreedAction);

  return (
    <section className="rounded-lg border border-kumo-line p-3">
      <h3 className="text-xs text-kumo-subtle">Terms and Conditions</h3>
      {data ? (
        data.length === 0 ? (
          <p className="mt-1 text-sm text-kumo-default">No agreement saved for this account.</p>
        ) : (
          <ul className="mt-1 space-y-2">
            {data.map((a) => (
              <li key={a.id}>
                <p className="text-sm font-semibold text-kumo-default">Agreed {formatPHDateTime(a.acceptedAt)}</p>
                <p className="text-sm text-kumo-subtle">{what(a)}</p>
                <details className="mt-1">
                  <summary className="cursor-pointer text-sm text-kumo-link">Wording agreed to</summary>
                  <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm text-kumo-subtle">
                    {a.terms.map((term) => (
                      <li key={term.title}>
                        <strong className="text-kumo-default">{term.title}.</strong> {term.text}
                      </li>
                    ))}
                  </ol>
                </details>
              </li>
            ))}
          </ul>
        )
      ) : error ? (
        <div role="alert" className="mt-1 flex flex-wrap items-center gap-3">
          <p className="text-sm text-kumo-danger">Couldn&apos;t load this.</p>
          <Button size="sm" variant="secondary" onClick={reload}>
            Try again
          </Button>
        </div>
      ) : (
        <div className="py-2">
          <Loader />
        </div>
      )}
    </section>
  );
}
