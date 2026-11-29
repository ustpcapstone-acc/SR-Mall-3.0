"use client";

/** Tenant Monitoring, Contracts: every contract, and rented spaces without one. */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Loader, Select, Table } from "@cloudflare/kumo";
import { getContractOverviewAction, type ContractOverviewRow } from "@/app/actions/contracts";
import { EmptyNote, Pager, Panel, SearchField } from "@/components/admin/page-kit";
import { ContractButton, ContractStatusText } from "@/components/leasing/contract-dialog";
import { CONTRACT_STATUS_LABEL, contractHref, periodText } from "@/lib/contracts";
import { peso } from "@/lib/leasing";
import { PAGE_SIZE } from "@/lib/paging";
import { useServerData } from "@/lib/use-server-page";

const NO_CONTRACT = "No contract yet";
const STATUS_ITEMS: Record<string, string> = { ALL: "All statuses", ...CONTRACT_STATUS_LABEL, NONE: NO_CONTRACT };

export function ContractsList() {
  const router = useRouter();
  const { data, error, loading, reload } = useServerData(null, getContractOverviewAction, null, { live: true });
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("ALL");
  const [page, setPage] = useState(1);

  const words = search.trim().toLowerCase();
  const found = (data ?? []).filter(
    (r) =>
      (status === "ALL" || r.status === status) &&
      (!words || [r.shopName, r.unitId, r.contractNumber ?? ""].some((v) => v.toLowerCase().includes(words))),
  );
  const current = Math.min(page, Math.max(1, Math.ceil(found.length / PAGE_SIZE)));
  const rows = found.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  const statusText = (r: ContractOverviewRow) =>
    r.status === "NONE" ? <span className="text-sm font-medium text-kumo-warning">{NO_CONTRACT}</span> : <ContractStatusText status={r.status} />;

  return (
    <Panel flush title="Contracts" description="Open a contract to see its payment schedule and history.">
      <div className="flex flex-wrap items-center gap-3 border-b border-kumo-line p-4 sm:px-5">
        <SearchField
          value={search}
          onChange={(v) => (setSearch(v), setPage(1))}
          placeholder="Search shop, unit or number"
        />
        <Select
          aria-label="Contract status"
          value={status}
          items={STATUS_ITEMS}
          onValueChange={(v) => (setStatus((v as string) || "ALL"), setPage(1))}
          className="min-w-52"
        >
          {Object.entries(STATUS_ITEMS).map(([key, text]) => (
            <Select.Option key={key} value={key}>
              {text}
            </Select.Option>
          ))}
        </Select>
      </div>

      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
          <p className="text-sm text-kumo-danger">{error}</p>
          <Button size="sm" variant="secondary" onClick={reload}>
            Try again
          </Button>
        </div>
      )}

      {!data ? (
        loading && (
          <div className="flex justify-center py-20">
            <Loader />
          </div>
        )
      ) : found.length === 0 ? (
        <EmptyNote title={data.length === 0 ? "No contracts yet" : "Nothing matches your filters"}>
          {data.length === 0 ? "Contracts appear here once a space is rented." : "Try another status or word."}
        </EmptyNote>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.Head>Shop</Table.Head>
                <Table.Head>Contract</Table.Head>
                <Table.Head className="text-right">Monthly rent</Table.Head>
                <Table.Head>Status</Table.Head>
                <Table.Head className="text-right">Action</Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {rows.map((r) => (
                <Table.Row key={r.key}>
                  <Table.Cell>
                    <p className="text-sm font-medium text-kumo-default wrap-anywhere">{r.shopName}</p>
                    <p className="text-sm text-kumo-subtle">Unit {r.unitId}</p>
                  </Table.Cell>
                  <Table.Cell className="min-w-52">
                    {r.startDate && r.endDate ? (
                      <>
                        <p className="text-sm text-kumo-default">{periodText(r.startDate, r.endDate)}</p>
                        <p className="text-sm text-kumo-subtle">{r.contractNumber}</p>
                      </>
                    ) : (
                      <p className="text-sm text-kumo-subtle">None for this rented space</p>
                    )}
                  </Table.Cell>
                  <Table.Cell className="whitespace-nowrap text-right text-sm text-kumo-default">{peso(r.monthlyRent)}</Table.Cell>
                  <Table.Cell>{statusText(r)}</Table.Cell>
                  <Table.Cell className="text-right">
                    <div className="flex justify-end">
                      {r.contractId ? (
                        <Button size="sm" variant="secondary" onClick={() => router.push(contractHref(r.contractId!, false))}>
                          Open
                        </Button>
                      ) : (
                        <ContractButton leaseId={r.leaseId} onChanged={reload} />
                      )}
                    </div>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </div>
      )}

      {data && <Pager page={current} total={found.length} onChange={setPage} />}
    </Panel>
  );
}
