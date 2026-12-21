"use client";

import React, { useState, useEffect } from "react";
import { systemNow } from "@/lib/clock";
import Link from "next/link";
import { Button, Loader, Select, Table, cn } from "@cloudflare/kumo";
import { AdminDialog, AdminPage, EmptyNote, Pager, Panel, Person, SearchField, Stat, PageTabs } from "@/components/admin/page-kit";
import { toast } from "sonner";
import { DownloadSimple } from "@phosphor-icons/react";
import { FixUserRolesBanner } from "@/components/admin/fix-user-roles-banner";
import { ReviewsModeration } from "@/components/admin/reviews-moderation";
import { confirmAction } from "@/components/confirm-dialog";
import { useAuth } from "@/app/providers";
import { useTabParam } from "@/lib/use-tab-param";
import { useDebounced, usePageFor, useServerData } from "@/lib/use-server-page";

const TABS = [{ key: "users" }, { key: "feedback" }] as const;

const ROLE_FILTERS = [
  { value: "ALL", label: "All users" },
  { value: "CUSTOMER", label: "Customers" },
  { value: "TENANT", label: "Tenants" },
  { value: "ADMIN", label: "Staff" },
  { value: "BLACKLISTED", label: "Suspended" },
];
const ROLE_ITEMS: Record<string, string> = { CUSTOMER: "Customer", TENANT: "Tenant" };
const roleLabel = (role: string) =>
  ROLE_ITEMS[role] ?? (role === "ADMIN" ? "Staff" : role === "TENANT_STAFF" ? "Store staff" : role);

const fetchUsers = async (query: { page: number; search: string; filter: string }) => {
  const { getUsersPageAction } = await import("@/app/actions/auth");
  return getUsersPageAction(query);
};

export default function UserManagement() {
  const [activeTab, setActiveTab] = useState<"users" | "feedback">("users");
  useTabParam(TABS, setActiveTab);
  const [selectedUser, setSelectedUser] = useState<any | null>(null);
  const [blacklistTarget, setBlacklistTarget] = useState<any | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("ALL");
  const { user: currentUser } = useAuth();
  // Needs review + flagged, reported by <ReviewsModeration> for the tab badge.
  const [reviewAttention, setReviewAttention] = useState(0);
  const [isProcessing, setIsProcessing] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const search = useDebounced(searchQuery.trim());
  const [page, setPage] = usePageFor(search, roleFilter);
  const { data, setData, error, loading, reload } = useServerData({ page, search, filter: roleFilter }, fetchUsers, null, { live: true });
  const users = data?.rows ?? [];
  /** Shows the change at once, then asks the server for the page and counts again. */
  const patchUser = (id: string, change: { isBlacklisted?: boolean; role?: string }) => {
    setData((current) => current && { ...current, rows: current.rows.map((u) => (u.id === id ? { ...u, ...change } : u)) });
    void reload();
  };

  useEffect(() => {
    if (error) toast.error("Couldn't load users.");
  }, [error]);

  const handleToggleBlacklist = async (id: string, currentStatus: boolean) => {
    setIsProcessing(id);
    try {
      const { toggleUserBlacklistAction } = await import("@/app/actions/auth");
      const res = await toggleUserBlacklistAction(id, !currentStatus, currentUser?.id);
      if (res.success) {
        toast.success(!currentStatus ? "Account suspended" : "Access restored");
        patchUser(id, { isBlacklisted: !currentStatus });
        setSelectedUser((current: any) =>
          current?.id === id ? { ...current, isBlacklisted: !currentStatus } : current,
        );
      } else {
        toast.error((res as any).error || "Couldn't update the account.");
      }
    } catch {
      toast.error("Couldn't update the account.");
    } finally {
      setIsProcessing(null);
    }
  };

  const confirmBlacklistToggle = async () => {
    if (!blacklistTarget) return;
    const target = blacklistTarget;
    await handleToggleBlacklist(target.id, target.isBlacklisted);
    setBlacklistTarget(null);
  };


  const handleRoleChange = async (id: string, newRole: string, name: string) => {
    const ok = await confirmAction(
      newRole === "TENANT"
        ? {
            title: `Make ${name} a tenant?`,
            description:
              "Their account becomes a tenant account that isn't verified yet. They sign in as a tenant, fill in their business details and upload the required documents. You then verify them in Tenant Monitoring.",
            confirmLabel: "Make tenant",
            destructive: false,
          }
        : {
            title: `Change ${name} back to a customer?`,
            description: "They lose their tenant dashboard. If they have a shop, it closes and its unit becomes available to others.",
            confirmLabel: "Change to customer",
          },
    );
    if (!ok) return;
    setIsProcessing(id);
    const { updateUserRoleAction } = await import("@/app/actions/auth");
    const res = await updateUserRoleAction(id, newRole, currentUser?.id);
    if (res.success) {
      toast.success(newRole === "TENANT" ? "Now a tenant, not verified yet. They were told what to fill in." : `Role changed to ${roleLabel(newRole)}`);
      patchUser(id, { role: newRole });
      reload();
    } else {
      toast.error((res as any).error || "Couldn't change the role.");
    }
    setIsProcessing(null);
  };

  /** The list as it is filtered now, as a spreadsheet file. */
  const downloadList = async () => {
    setDownloading(true);
    try {
      const { exportUsersAction } = await import("@/app/actions/auth");
      const res = await exportUsersAction({ search, filter: roleFilter });
      if (!res.success) return void toast.error(res.error);
      const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
      const lines = [
        ["Name", "Email", "Account type", "Status", "Joined"],
        ...res.data.map((u) => [u.name || "", u.email, roleLabel(u.role), u.isBlacklisted ? "Suspended" : "Active", dateOf(u.createdAt)]),
      ].map((row) => row.map(cell).join(","));
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
      link.download = `SR-Mall-users-${systemNow().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" })}.csv`;
      link.click();
      URL.revokeObjectURL(link.href);
      toast.success(`${res.data.length} user${res.data.length === 1 ? "" : "s"} downloaded`);
    } catch {
      toast.error("Couldn't download the user list.");
    } finally {
      setDownloading(false);
    }
  };

  const countOf = (filter: string) => data?.counts[filter] ?? 0;
  const dateOf = (value?: string | Date | null) =>
    value ? new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "Not recorded";
  const nameOf = (u: any) => u?.name || u?.email || "No name";

  return (
    <AdminPage
      title="User Management"
      description="Manage registered users, update roles and permissions, and review customer feedback."
    >
      <FixUserRolesBanner onFixed={reload} />

      <PageTabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as "users" | "feedback")}
        tabs={[
          { value: "users", label: `Users (${countOf("ALL")})` },
          { value: "feedback", label: reviewAttention > 0 ? `Feedback & Reviews (${reviewAttention})` : "Feedback & Reviews" },
        ]}
      />

      {activeTab === "users" && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {ROLE_FILTERS.map((f) => (
              <Stat
                key={f.value}
                label={f.label}
                value={data ? countOf(f.value) : "-"}
                tone={f.value === "BLACKLISTED" && countOf(f.value) ? "danger" : "default"}
                active={roleFilter === f.value}
                onClick={() => setRoleFilter(f.value)}
              />
            ))}
          </div>

          <Panel
            flush
            title={ROLE_FILTERS.find((f) => f.value === roleFilter)?.label}
            description={data ? `${data.total} found` : "Loading..."}
            actions={
              <>
                <SearchField value={searchQuery} onChange={setSearchQuery} placeholder="Search name or email" />
                <Button variant="secondary" icon={<DownloadSimple />} loading={downloading} disabled={!data?.total} onClick={downloadList}>
                  Download list
                </Button>
              </>
            }
          >
            {!data && loading ? (
              <div className="flex justify-center py-20">
                <Loader />
              </div>
            ) : !data ? (
              <EmptyNote
                title="Couldn't load users"
                action={
                  <Button variant="primary" onClick={reload}>
                    Try again
                  </Button>
                }
              >
                {error}
              </EmptyNote>
            ) : users.length === 0 ? (
              <EmptyNote
                title="No users match"
                action={
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setSearchQuery("");
                      setRoleFilter("ALL");
                    }}
                  >
                    Clear search and filter
                  </Button>
                }
              >
                Try a different name, email or group.
              </EmptyNote>
            ) : (
              <div aria-busy={loading} className={cn("overflow-x-auto", loading && "pointer-events-none opacity-60")}>
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.Head>User</Table.Head>
                      <Table.Head>Role</Table.Head>
                      <Table.Head>Status</Table.Head>
                      <Table.Head>Joined</Table.Head>
                      <Table.Head className="text-right">Actions</Table.Head>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {users.map((item) => (
                      <Table.Row key={item.id}>
                        <Table.Cell>
                          <button type="button" onClick={() => setSelectedUser(item)} className="block cursor-pointer text-left">
                            <Person name={nameOf(item)} detail={item.email} image={item.avatarUrl} />
                          </button>
                        </Table.Cell>
                        <Table.Cell>
                          {item.role === "ADMIN" ? (
                            <p className="text-sm text-kumo-default">
                              Staff.{" "}
                              <Link href="/admindashboard/roles-staff" className="text-kumo-link hover:underline">
                                Manage in Roles &amp; Staff
                              </Link>
                            </p>
                          ) : item.role === "CUSTOMER" || item.role === "TENANT" ? (
                            <>
                            <Select
                              aria-label={`Role of ${nameOf(item)}`}
                              value={item.role}
                              items={ROLE_ITEMS}
                              disabled={isProcessing === item.id}
                              onValueChange={(v) => v && v !== item.role && handleRoleChange(item.id, v as string, nameOf(item))}
                              className="w-36"
                            >
                              {Object.entries(ROLE_ITEMS).map(([value, label]) => (
                                <Select.Option key={value} value={value}>
                                  {label}
                                </Select.Option>
                              ))}
                            </Select>
                            {item.role === "TENANT" && (!item.tenant || item.tenant.status === "PENDING") && (
                              <p className="mt-1 text-xs text-kumo-warning">Not verified yet</p>
                            )}
                            </>
                          ) : (
                            <p className="text-sm text-kumo-default">{roleLabel(item.role)}</p>
                          )}
                        </Table.Cell>
                        <Table.Cell>
                          <span className={cn("text-sm font-medium", item.isBlacklisted ? "text-kumo-danger" : "text-kumo-success")}>
                            {item.isBlacklisted ? "Suspended" : "Active"}
                          </span>
                        </Table.Cell>
                        <Table.Cell className="whitespace-nowrap text-sm text-kumo-subtle">{dateOf(item.createdAt)}</Table.Cell>
                        <Table.Cell>
                          <div className="flex justify-end gap-2">
                            <Button size="sm" variant="secondary" onClick={() => setSelectedUser(item)}>
                              Details
                            </Button>
                            {item.role !== "ADMIN" && (
                              <Button
                                size="sm"
                                variant={item.isBlacklisted ? "secondary" : "secondary-destructive"}
                                loading={isProcessing === item.id}
                                onClick={() => setBlacklistTarget(item)}
                              >
                                {item.isBlacklisted ? "Restore access" : "Suspend"}
                              </Button>
                            )}
                          </div>
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>
            )}
            {data && <Pager page={loading ? page : data.page} total={data.total} onChange={setPage} />}
          </Panel>
        </>
      )}

      {activeTab === "feedback" && (
        <ReviewsModeration adminId={currentUser?.id} onAttentionCount={setReviewAttention} />
      )}


      <AdminDialog
        open={!!blacklistTarget}
        onClose={() => !isProcessing && setBlacklistTarget(null)}
        size="sm"
        title={blacklistTarget?.isBlacklisted ? "Restore this account?" : "Suspend this account?"}
        footer={
          <>
            <Button variant="secondary" disabled={!!isProcessing} onClick={() => setBlacklistTarget(null)}>
              Cancel
            </Button>
            <Button
              variant={blacklistTarget?.isBlacklisted ? "primary" : "destructive"}
              loading={!!isProcessing}
              onClick={confirmBlacklistToggle}
            >
              {blacklistTarget?.isBlacklisted ? "Restore access" : "Suspend account"}
            </Button>
          </>
        }
      >
        {blacklistTarget && (
          <div className="space-y-3 text-sm text-kumo-default">
            <p>
              <strong>{nameOf(blacklistTarget)}</strong>{" "}
              {blacklistTarget.isBlacklisted
                ? "will be able to sign in, shop and send messages again."
                : "will be signed out and blocked from signing in, shopping and sending messages until restored."}
            </p>
            <p className="rounded-lg bg-kumo-recessed p-3 text-kumo-subtle">
              {blacklistTarget.isBlacklisted
                ? "Their listings and message history stay exactly as they are."
                : "Their existing listings and message history are kept; access is paused, not deleted."}
            </p>
          </div>
        )}
      </AdminDialog>

      <AdminDialog
        open={!!selectedUser}
        onClose={() => setSelectedUser(null)}
        title="User details"
        footer={
          <Button variant="secondary" onClick={() => setSelectedUser(null)}>
            Close
          </Button>
        }
      >
        {selectedUser && (
          <div className="space-y-5">
            <Person name={nameOf(selectedUser)} detail={selectedUser.email} image={selectedUser.avatarUrl} />
            <dl className="grid grid-cols-2 gap-4">
              {[
                ["Role", roleLabel(selectedUser.role)],
                ["Status", selectedUser.isBlacklisted ? "Suspended" : "Active"],
                ["Joined", dateOf(selectedUser.createdAt)],
                ["Last sign-in", dateOf(selectedUser.lastLogin)],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-kumo-subtle">{label}</dt>
                  <dd className="text-sm text-kumo-default">{value}</dd>
                </div>
              ))}
              <div className="col-span-2">
                <dt className="text-xs text-kumo-subtle">Account ID</dt>
                <dd className="break-all text-sm text-kumo-default">{selectedUser.id}</dd>
              </div>
            </dl>
          </div>
        )}
      </AdminDialog>
    </AdminPage>
  );
}
