"use client";

import Link from "next/link";
import { AdminPage, EmptyNote, Panel } from "@/components/admin/page-kit";
import { WithAccount } from "@/components/account/account-data";
import { MORE_LINK } from "@/components/account/rows";
import { formatPHDate } from "@/lib/ph-date";

export default function AccountActivityPage() {
  return (
    <AdminPage title="Reviews and reports" description="Reviews you wrote, and lost and found items you reported.">
      <WithAccount>
        {({ reviews, reports }) => (
          <>
            <Panel flush title="Your reviews">
              {reviews.length === 0 ? (
                <EmptyNote title="No reviews yet">You can rate a shop from its page.</EmptyNote>
              ) : (
                <ul className="divide-y divide-kumo-line">
                  {reviews.map((r) => (
                    <li key={r.id} className="px-4 py-3 sm:px-5">
                      <div className="flex flex-wrap items-center justify-between gap-x-3">
                        <p className="text-sm text-kumo-default">
                          {r.shopId ? (
                            <Link href={`/shop/${r.shopId}`} className="font-medium hover:underline">
                              {r.shopName}
                            </Link>
                          ) : (
                            <span className="font-medium">{r.shopName}</span>
                          )}
                          , {r.rating} out of 5
                        </p>
                        <span className="text-sm text-kumo-subtle">{r.status}</span>
                      </div>
                      {r.comment && <p className="mt-1 text-sm text-kumo-subtle wrap-anywhere">{r.comment}</p>}
                      <p className="mt-1 text-xs text-kumo-subtle">{formatPHDate(r.date)}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel
              flush
              title="Your lost and found reports"
              actions={
                <Link href="/lost-and-found" className={MORE_LINK}>
                  Open Lost and found
                </Link>
              }
            >
              {reports.length === 0 ? (
                <EmptyNote title="No reports yet">Lost or found something in the mall? Report it on the Lost and found page.</EmptyNote>
              ) : (
                <ul className="divide-y divide-kumo-line">
                  {reports.map((r) => (
                    <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-kumo-default wrap-anywhere">{r.title}</p>
                        <p className="text-sm text-kumo-subtle">
                          {r.type === "LOST" ? "Lost" : "Found"} item, {formatPHDate(r.date)}
                        </p>
                      </div>
                      <span className="shrink-0 text-sm text-kumo-subtle">{r.status.charAt(0) + r.status.slice(1).toLowerCase()}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </>
        )}
      </WithAccount>
    </AdminPage>
  );
}
