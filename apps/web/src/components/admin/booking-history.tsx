"use client";

import { useState } from "react";
import { Table, cn } from "@cloudflare/kumo";
import type { DecidedBooking } from "@/app/actions/booking-history";
import { EmptyNote, Pager, Panel, Person } from "@/components/admin/page-kit";
import { PAGE_SIZE } from "@/lib/paging";
import { formatPHDate } from "@/lib/ph-date";

const RESULT = {
  APPROVED: { label: "Approved", tone: "text-kumo-success" },
  REJECTED: { label: "Rejected", tone: "text-kumo-danger" },
  EXPIRED: { label: "Expired, no decision in time", tone: "text-kumo-subtle" },
} as const;

/** Reservations or event bookings already approved, or rejected and expired. `rows` is null when they couldn't be loaded. */
export function BookingHistory({
  of,
  kind,
  rows,
}: {
  of: "reservations" | "event bookings";
  kind: "APPROVED" | "REJECTED";
  rows: DecidedBooking[] | null;
}) {
  const [page, setPage] = useState(1);
  const approved = kind === "APPROVED";
  const list = rows ?? [];
  const current = Math.min(page, Math.max(1, Math.ceil(list.length / PAGE_SIZE)));

  return (
    <Panel
      title={`${approved ? "Approved" : "Rejected"} ${of}`}
      description={approved ? "Newest decision first." : "Newest first, with the ones that expired without a decision."}
      flush
    >
      {!rows ? (
        <EmptyNote title={`Couldn't load the past ${of}`}>Reload the page to try again.</EmptyNote>
      ) : list.length === 0 ? (
        <EmptyNote title={`No ${approved ? "approved" : "rejected"} ${of} yet`}>
          The {of} you {approved ? "approve" : "reject"} are kept here.
        </EmptyNote>
      ) : (
        <>
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.Head>{of === "reservations" ? "Space" : "Event"}</Table.Head>
                  <Table.Head>Customer</Table.Head>
                  <Table.Head>Decision</Table.Head>
                  <Table.Head>Comment</Table.Head>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {list.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map((r) => (
                  <Table.Row key={r.id}>
                    <Table.Cell>
                      <p className="min-w-32 max-w-xs break-words font-medium text-kumo-default">{r.title}</p>
                      <p className="whitespace-nowrap text-sm text-kumo-subtle">{r.detail}</p>
                    </Table.Cell>
                    <Table.Cell>
                      <Person name={r.customer.name} detail={r.customer.email} image={r.customer.avatarUrl ?? undefined} />
                    </Table.Cell>
                    <Table.Cell>
                      <p className={cn("text-sm font-semibold", RESULT[r.status].tone)}>{RESULT[r.status].label}</p>
                      {(r.decidedAt || r.decidedBy) && (
                        <p className="text-sm text-kumo-subtle">
                          {[r.decidedAt && formatPHDate(r.decidedAt), r.decidedBy && `by ${r.decidedBy}`].filter(Boolean).join(" ")}
                        </p>
                      )}
                    </Table.Cell>
                    <Table.Cell>
                      <p className="min-w-40 max-w-sm whitespace-pre-line break-words text-sm text-kumo-default">{r.comment || "-"}</p>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          </div>
          {list.length > PAGE_SIZE && <Pager page={current} total={list.length} onChange={setPage} />}
        </>
      )}
    </Panel>
  );
}
