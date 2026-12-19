"use client";

import Link from "next/link";
import { Footer } from "@/components/footer";
import { Navbar } from "@/components/navbar";
import { PublicHeader } from "@/components/public-header";
import { LEGAL_LINKS, LEGAL_UPDATED, type LegalBlock, type LegalDoc } from "@/lib/legal";
import { openCookieSettings } from "@/components/cookie-consent";

function Block({ b }: { b: LegalBlock }) {
  if (typeof b === "string") return <p>{b}</p>;
  if (Array.isArray(b)) {
    return (
      <ul className="list-disc space-y-1.5 pl-5">
        {b.map((li) => (
          <li key={li}>{li}</li>
        ))}
      </ul>
    );
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-kumo-line">
      <table className="w-full min-w-[520px] text-left text-sm">
        <thead className="bg-kumo-recessed text-kumo-default">
          <tr>
            {b.table.head.map((h) => (
              <th key={h} scope="col" className="px-3 py-2 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-kumo-line">
          {b.table.rows.map((row) => (
            <tr key={row.join("|")} className="align-top">
              {row.map((cell, i) => (
                <td key={i} className={i === 0 ? "px-3 py-2 font-medium text-kumo-default wrap-anywhere" : "px-3 py-2"}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function LegalView({ doc, config }: { doc: LegalDoc; config: Record<string, unknown> | null }) {
  return (
    <div className="min-h-screen bg-kumo-recessed font-sans">
      <Navbar config={config as never} />
      <PublicHeader title={doc.title} description={doc.summary} />
      <main className="mx-auto grid max-w-7xl gap-8 px-4 py-8 sm:px-6 sm:py-12 lg:grid-cols-[220px_1fr]">
        <nav aria-label="On this page" className="lg:sticky lg:top-24 lg:self-start">
          <p className="mb-2 text-xs font-semibold text-kumo-subtle">On this page</p>
          <ul className="space-y-1.5 text-sm">
            {doc.sections.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`} className="text-kumo-default hover:text-primary">
                  {s.title}
                </a>
              </li>
            ))}
          </ul>
          <p className="mb-2 mt-6 text-xs font-semibold text-kumo-subtle">Other documents</p>
          <ul className="space-y-1.5 text-sm">
            {LEGAL_LINKS.filter((l) => l.href !== `/${doc.slug}`).map((l) => (
              <li key={l.href}>
                <Link href={l.href} className="text-kumo-default hover:text-primary">
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <article className="min-w-0 space-y-10 rounded-2xl border border-kumo-line bg-kumo-base p-5 text-base leading-relaxed text-kumo-subtle sm:p-8">
          {doc.sections.map((s) => (
            <section key={s.id} id={s.id} className="scroll-mt-24 space-y-3">
              <h2 className="font-display text-xl font-semibold text-kumo-default sm:text-2xl">{s.title}</h2>
              {s.body.map((b, i) => (
                <Block key={i} b={b} />
              ))}
            </section>
          ))}
          {doc.slug === "cookies" && (
            <button
              type="button"
              onClick={openCookieSettings}
              className="inline-flex h-11 cursor-pointer items-center rounded-xl bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-hover"
            >
              Change cookie settings
            </button>
          )}
          <p className="border-t border-kumo-line pt-4 text-sm">Last updated {LEGAL_UPDATED}.</p>
        </article>
      </main>
      <Footer config={config as never} />
    </div>
  );
}
