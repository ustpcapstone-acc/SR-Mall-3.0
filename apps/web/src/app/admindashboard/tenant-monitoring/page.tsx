"use client";

import { PaymentLedgerDialog } from "@/components/payments/payment-ledger-dialog";
import React, { useState, useEffect, useRef } from "react";
import { Banner, Button, Input, InputArea, Loader, Select, Table, cn } from "@cloudflare/kumo";
import {
  CalendarBlank,
  CaretLeft,
  CaretRight,
  CaretUpDown,
  ChatCircle,
  DownloadSimple,
  EnvelopeSimple,
  FileText,
  ListDashes,
  Phone,
  Receipt,
  SquaresFour,
  Trash,
  UserPlus,
} from "@phosphor-icons/react";
import { AdminDialog, AdminPage, EmptyNote, Panel, Person, SearchField, Stat, PageTabs } from "@/components/admin/page-kit";
import { useAuth } from "@/app/providers";
import { CheckCircle, Edit, RefreshCw, X, AlertTriangle } from "lucide-react";
import { formatPHDate } from "@/lib/ph-date";
import { paidInPeriod, sumAmounts } from "@/lib/collections";
import { rentOf, type RentLease } from "@/lib/tenant-rent";
import { ContractButton } from "@/components/leasing/contract-dialog";
import { nameToType, sameShopName } from "@/lib/shop-name";
import { getAccountEmailAction } from "@/app/actions/office-visits";
import { RegisterTenantModal } from "@/components/admin/register-tenant-modal";
import { RecordCashPaymentModal } from "@/components/admin/record-cash-payment-modal";
import { RecordPaymentGuide } from "@/components/admin/record-payment-guide";
import { PaymentHistory } from "@/components/admin/payment-history";
import { TenantHistory } from "@/components/admin/tenant-history";
import { EndLeaseDialog, type EndTarget } from "@/components/leasing/end-lease-dialog";
import { ContractsList } from "@/components/leasing/contracts-list";
import { PeriodReportPanel } from "@/components/admin/period-report";
import { TermsAgreedList } from "@/components/admin/terms-agreed";
import { useTabParam } from "@/lib/use-tab-param";
import { useDraft } from "@/lib/drafts/use-draft";
import { DraftNote } from "@/components/drafts/draft-note";
import clsx from "clsx";
import {
  getAllTenantsAction,
  deleteTenantAction,
  approveTenantAction,
  rejectTenantApplicationAction,
  getTenantReportDataAction,
  adminUpdateTenantAction,
} from "@/app/actions/tenant";
import { getOrCreateAdminConversationForTenantAction } from "@/app/actions/chat-queries";
import {
  generateVoucherPDF,
  generateTenantReceiptPDF,
  generateTenantPDF,
  generatePaymentHistoryPDF,
} from "@/utils/report-generator";
import { addDays, isOverdueBill, reportStatus } from "@/lib/leasing";
import { rentLateWithoutBill } from "@/lib/rent-bills";
import { MONTH_NAMES, type ReportFilter } from "@/lib/tenant-report";
// Dynamic import used in handler to prevent SSR issues
import { getAreaSlots } from "@/app/actions/space-slot";
import {
  getAllInvoices,
  generateInvoice,
  getPaymentLogAction,
} from "@/app/actions/finance";
import { BillReasonDialog } from "@/components/admin/bill-controls";
import { TenantDocuments } from "@/components/admin/tenant-documents";
import type { AssignedDocumentFile } from "@/components/admin/assigned-document-row";
import { VerifiedBadge } from "@/components/verified-badge";
import { documentCheck, permitText } from "@/lib/tenant-onboarding";
import { toPHDateInput } from "@/lib/ph-date";
import { ProofDialog } from "@/components/admin/proof-viewer";
import { QrPaymentsButton } from "@/components/admin/qr-payments-dialog";
import { TenantBills, type BillTaskMode } from "@/components/admin/tenant-bills";
import { useMyStaffAccess } from "@/lib/use-staff-access";
import type { PaymentLogEntry } from "@/lib/payments";
import type { StaffAccess } from "@/lib/permissions";
import { systemNow, systemTime } from "@/lib/clock";

interface Tenant {
  id: string;
  shopName: string;
  unitId: string;
  description?: string;
  logoUrl?: string;
  isOpen: boolean;
  status: "ACTIVE" | "INACTIVE" | "SUSPENDED" | "PENDING" | "REJECTED" | "PAST";
  metrics?: {
    rating: number;
    inquiries: number;
  };
  user?: {
    id: string;
    email: string;
    name: string;
    phone?: string | null;
  };
  /** Business phone, registered name and address from the application. */
  phone?: string | null;
  companyName?: string | null;
  businessAddress?: string | null;
  /** The application is on a customer account, which changes role only on approval. */
  customerAccount?: boolean;
  /** Unit held for this applicant by an approved reservation. */
  approvedUnit?: string | null;
  category?: string;
  /** Active leases, oldest first, and what they add up to (see lib/tenant-rent). */
  leases: RentLease[];
  units: string[];
  sqm: number;
  rentSource: "lease" | "listed" | "none";
  contractStart?: string;
  contractEnd?: string;
  /** The first lease whose contract ends within LEASE_SOON_DAYS (or already ended). */
  leaseEnding?: { unitId: string; lastDay: string; days: number } | null;
  /** Business documents on file (no links; those are made when opened). */
  documents?: { type: string; name: string; uploadedAt: string | null; expiresOn: string | null; returned?: { reason: string; at: string } | null }[];
  /** What the admin requires from this tenant (Admin > Documents). */
  assignedDocuments?: AssignedDocumentFile[];
  /** Missing required documents and the business permit's state. */
  docCheck?: ReturnType<typeof documentCheck>;
  rentCost?: number;
  paymentStatus?: string;
  /** A deposit slip is waiting to be checked, even if another bill is overdue. */
  hasSlipToVerify?: boolean;
  violations?: number;
  avgRating?: number;
  reviewCount?: number;
  nextDueDate?: string;
  nextDueAt?: string | null;
}

const STATUS_TEXT: Record<string, { label: string; className: string }> = {
  ACTIVE: { label: "Verified", className: "text-kumo-success" },
  PENDING: { label: "Not verified yet", className: "text-kumo-warning" },
  INACTIVE: { label: "Inactive", className: "text-kumo-subtle" },
  SUSPENDED: { label: "Suspended", className: "text-kumo-danger" },
  REJECTED: { label: "Rejected", className: "text-kumo-danger" },
  PAST: { label: "Past tenant", className: "text-kumo-subtle" },
};

// These exact strings are how a tenant's payment state is stored on this page.
const CLEARED = "🟢 Cleared";
const VERIFYING = "🟡 Pending Verification";
const OVERDUE = "🔴 Overdue";
const PAYMENT_TEXT: Record<string, { label: string; className: string }> = {
  [CLEARED]: { label: "Cleared", className: "text-kumo-success" },
  [VERIFYING]: { label: "Verifying", className: "text-kumo-warning" },
  [OVERDUE]: { label: "Overdue", className: "text-kumo-danger" },
  PENDING: { label: "Bill pending", className: "text-kumo-default" },
};
const paymentOf = (status?: string) => PAYMENT_TEXT[status ?? CLEARED] ?? PAYMENT_TEXT[CLEARED];

const STATUS_FILTERS: Record<string, string> = {
  all: "All current",
  ACTIVE: "Active",
  PENDING: "Pending",
  INACTIVE: "Inactive",
  SUSPENDED: "Suspended",
  REJECTED: "Rejected",
  PAST: "Past tenants",
};
const PAYMENT_FILTERS: Record<string, string> = {
  all: "All payments",
  [CLEARED]: "Cleared",
  [VERIFYING]: "Verifying",
  [OVERDUE]: "Overdue",
  PENDING: "Bill pending",
};
const PERIODS: Record<string, string> = { daily: "Today", weekly: "Last 7 days", monthly: "This month", yearly: "This year" };
const PAGE_SIZES: Record<string, string> = { "8": "8", "12": "12", "24": "24", "48": "48" };
const YEARS: Record<string, string> = Object.fromEntries([2024, 2025, 2026, 2027, 2028].map((y) => [String(y), String(y)]));

const UNASSIGNED_UNIT = "PENDING_ASSIGNMENT";

/** A contract ending within this many days counts as ending soon. */
const LEASE_SOON_DAYS = 30;

/** The lease whose contract runs out first, if that is within LEASE_SOON_DAYS. */
function leaseEndingOf(leases: { unitId: string; contracts?: { endDate: string | Date }[] }[]) {
  const today = new Date(toPHDay(systemNow()));
  const ends = leases
    .map((l) => {
      // A contract's endDate is the day after its last day; the newest one counts.
      const last = (l.contracts ?? []).reduce<Date | null>((max, c) => {
        const end = addDays(c.endDate, -1);
        return !max || end > max ? end : max;
      }, null);
      if (!last) return null;
      const days = Math.round((new Date(toPHDay(last)).getTime() - today.getTime()) / 86400000);
      return { unitId: l.unitId, lastDay: last.toISOString(), days };
    })
    .filter((e): e is { unitId: string; lastDay: string; days: number } => !!e && e.days <= LEASE_SOON_DAYS)
    .sort((a, b) => a.days - b.days);
  return ends[0] ?? null;
}

/** A moment's calendar day in the Philippines, as YYYY-MM-DD. */
const toPHDay = (d: Date) => new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10);

/** Files to check, missing documents or a business permit running out, for tenants still at the mall. */
function docsNeedAction(t: Tenant) {
  return !!t.docCheck?.needsAction && t.status !== "PAST" && t.status !== "REJECTED";
}

/** One short line about what's wrong with a tenant's documents, or nothing. */
function DocsNote({ tenant, inline }: { tenant: Tenant; inline?: boolean }) {
  if (!docsNeedAction(tenant)) return null;
  const c = tenant.docCheck!;
  const parts = [
    c.toCheck.length ? `${c.toCheck.length} document${c.toCheck.length === 1 ? "" : "s"} to check` : null,
    c.missing.length ? `Missing ${c.missing.length === 1 ? c.missing[0] : `${c.missing.length} documents`}` : null,
    c.returned.length ? `Sent back: ${c.returned.join(", ")}` : null,
    permitText(c.permitState, c.permitDays, c.expiresOn, (d) => formatPHDate(`${d}T00:00:00+08:00`)),
  ].filter(Boolean);
  const danger = c.missing.length > 0 || c.returned.length > 0 || c.permitState === "EXPIRED";
  const Tag = inline ? "span" : "p";
  return <Tag className={cn("text-sm font-medium", danger ? "text-kumo-danger" : "text-kumo-warning")}>{parts.join(". ")}.</Tag>;
}

function endingText(e: { days: number; lastDay: string }) {
  if (e.days < 0) return `Contract ended ${formatPHDate(e.lastDay)}`;
  if (e.days === 0) return "Contract ends today";
  return `Contract ends in ${e.days} day${e.days === 1 ? "" : "s"}, ${formatPHDate(e.lastDay)}`;
}

type Timeframe = "daily" | "weekly" | "monthly" | "yearly";

const getTimeframeMultiplier = (tf: Timeframe) => {
  switch (tf) {
    case "daily":
      return 1 / 30;
    case "weekly":
      return 7 / 30;
    case "monthly":
      return 1;
    case "yearly":
      return 12;
  }
};

const getTimeframeDetails = (tf: Timeframe) => {
  switch (tf) {
    case "daily":
      return {
        label: "Daily (Today)",
        shortLabel: "Daily",
        periodBadge: "Today",
        rentColumnTitle: "Daily Rent (Est.)",
        revHeaderLabel: "Daily Est.",
        unitSuffix: "/day",
      };
    case "weekly":
      return {
        label: "Weekly (7 Days)",
        shortLabel: "Weekly",
        periodBadge: "This Week",
        rentColumnTitle: "Weekly Rent (Est.)",
        revHeaderLabel: "Weekly Est.",
        unitSuffix: "/wk",
      };
    case "monthly":
      return {
        label: "Monthly",
        shortLabel: "Monthly",
        periodBadge: "This Month",
        rentColumnTitle: "Monthly Rent",
        revHeaderLabel: "Monthly Est.",
        unitSuffix: "/mo",
      };
    case "yearly":
      return {
        label: "Yearly (Annual)",
        shortLabel: "Yearly",
        periodBadge: "This Year",
        rentColumnTitle: "Annual Rent (Est.)",
        revHeaderLabel: "Annual Est.",
        unitSuffix: "/yr",
      };
  }
};

const VIEWS = [{ key: "tenants" }, { key: "history" }, { key: "contracts" }, { key: "past" }] as const;

export default function TenantMonitoring() {
  const [view, setView] = useState<(typeof VIEWS)[number]["key"]>("tenants");
  useTabParam(VIEWS, setView);
  const { user: adminUser } = useAuth();
  const [ledgerOpen, setLedgerOpen] = useState(false);
  // null opens the month view; a tenant id opens that tenant's schedule.
  const [scheduleTenantId, setScheduleTenantId] = useState<string | null>(null);
  const openSchedule = (tenantId: string | null = null) => {
    setScheduleTenantId(tenantId);
    setLedgerOpen(true);
  };
  const [timeframe, setTimeframe] = useState<Timeframe>("monthly");
  const [tenants, setTenants] = useState<Tenant[]>([]);
  // `loading` = first load only (full-page spinner). Background refreshes are
  // silent, and modal buttons use `saving`, so a refresh never blanks the list
  // or disables Save / Post Bill.
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const loadInFlightRef = useRef(false);
  const [selectedTenant, setSelectedTenant] = useState<Tenant | null>(null);
  // Which tab of the tenant window is open. A tenant with a payment proof
  // waiting opens on Payments, where the proof is checked.
  const [tabChoice, setTabChoice] = useState<{ id: string; tab: "details" | "payments" } | null>(null);
  const detailTab =
    tabChoice && tabChoice.id === selectedTenant?.id
      ? tabChoice.tab
      : selectedTenant?.hasSlipToVerify
        ? "payments"
        : "details";
  const [endTarget, setEndTarget] = useState<EndTarget | null>(null);
  const [isRegisterOpen, setIsRegisterOpen] = useState(false);
  const [toast, setToast] = useState<{
    msg: string;
    type: "success" | "error";
  } | null>(null);
  // Bookings > Office visits links here to make one customer a tenant (?addAccount=id).
  const [customerEmail, setCustomerEmail] = useState("");
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("addAccount");
    if (!id) return;
    // Used once: a reload must not open the window again.
    window.history.replaceState(null, "", window.location.pathname);
    getAccountEmailAction(id)
      .catch(() => ({ success: false as const, error: "Couldn't find the customer." }))
      .then((res) => {
        if (!res.success) return setToast({ msg: res.error, type: "error" });
        setCustomerEmail(res.email);
        setIsRegisterOpen(true);
      });
  }, []);
  const [isApproving, setIsApproving] = useState<string | null>(null);
  const [allInvoices, setAllInvoices] = useState<any[]>([]);
  const [availableSlots, setAvailableSlots] = useState<any[]>([]);
  const [selectedUnitForApproval, setSelectedUnitForApproval] =
    useState<string>("");
  /** Why an application is refused, for the tenant it was typed for. */
  const [refusal, setRefusal] = useState({ id: "", reason: "" });
  const [isRejecting, setIsRejecting] = useState(false);
  // Floor Spaces and Map links here to one tenant (?tenant=id).
  const wantedTenant = useRef<string | null>(null);
  useEffect(() => {
    wantedTenant.current = new URLSearchParams(window.location.search).get("tenant");
  }, []);
  useEffect(() => {
    const found = wantedTenant.current && tenants.find((t) => t.id === wantedTenant.current);
    if (!found) return;
    wantedTenant.current = null;
    setSelectedTenant(found);
  }, [tenants]);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [paymentFilter, setPaymentFilter] = useState<string>("all");
  /** Only tenants with a lease ending soon. */
  const [endingOnly, setEndingOnly] = useState(false);
  // Only tenants with files to check, missing documents or a business permit running out.
  const [docsOnly, setDocsOnly] = useState(false);
  // The dashboard's "Deposit slips to verify" shortcut opens the filtered list.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("payment") === "verifying") {
      setPaymentFilter("🟡 Pending Verification");
    }
  }, []);
  const [sortBy, setSortBy] = useState<"name" | "status" | "rent">("name");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");
  const [viewMode, setViewMode] = useState<"table" | "grid">("table");
  // Client-side pagination for the tenant directory.
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(8);
  const [stats, setStats] = useState({
    total: 0,
    active: 0,
    pending: 0,
    overdue: 0,
    paidTenants: 0,
    totalRevenue: 0,
    pendingRevenue: 0,
  });
  const [isExporting, setIsExporting] = useState(false);
  const [reportMonth, setReportMonth] = useState(systemNow().getMonth());
  const [reportYear, setReportYear] = useState(systemNow().getFullYear());
  const [reportYearFilter, setReportYearFilter] = useState(systemNow().getFullYear());
  const [isReportOpen, setIsReportOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingTenant, setEditingTenant] = useState<Tenant | null>(null);
  const [editFormData, setEditFormData] = useState({
    shopName: "",
    unitId: "",
    status: "",
    rentCost: 0,
    description: "",
  });
  const [isBillModalOpen, setIsBillModalOpen] = useState(false);
  const [billFormData, setBillFormData] = useState({
    amount: 0,
    month: "",
    dueDate: "",
    description: "Other charges (utilities and fees)",
  });
  /** What the edit and billing windows opened with. */
  const [editStart, setEditStart] = useState(editFormData);
  const [billStart, setBillStart] = useState(billFormData);
  const editDraft = useDraft({
    form: "admin.tenant-details",
    scope: [editingTenant?.id],
    enabled: isEditModalOpen && Boolean(editingTenant),
    editing: true,
    value: editFormData,
    initial: editStart,
    onRestore: setEditFormData,
  });
  const billDraft = useDraft({
    form: "admin.monthly-bill",
    scope: [selectedTenant?.id],
    enabled: isBillModalOpen && Boolean(selectedTenant),
    value: billFormData,
    initial: billStart,
    onRestore: setBillFormData,
  });
  const [isDocumentsModalOpen, setIsDocumentsModalOpen] = useState(false);
  const [tenantToDelete, setTenantToDelete] = useState<Tenant | null>(null);
  const [deleteName, setDeleteName] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeletingTenant, setIsDeletingTenant] = useState(false);
  const [generatingDoc, setGeneratingDoc] = useState<string | null>(null);

  const loadTenants = async (silent = true) => {
    if (loadInFlightRef.current) return;
    loadInFlightRef.current = true;
    if (!silent) setLoading(true);
    try {
      const [result, invoicesResult, slotsResult] = await Promise.all([
        getAllTenantsAction(),
        getAllInvoices(),
        getAreaSlots(),
      ]);

      // Every unit (not just AVAILABLE ones): a tenant's own unit is OCCUPIED.
      const allSlots: any[] =
        slotsResult.success && slotsResult.data ? slotsResult.data : [];
      if (allSlots.length > 0) {
        setAvailableSlots(allSlots.filter((s: any) => s.status === "AVAILABLE"));
      }

      if (result.success && result.data) {

        const enhancedTenants: Tenant[] = result.data.map(
          (item: any) => {
            const tenantInvoices = invoicesResult.filter(
              (inv: any) => inv.tenantId === item.id && inv.status !== "VOID",
            );

            const hasSlipToVerify = tenantInvoices.some((inv: any) => inv.status === "REVIEWING");
            // Rent past its due date with no bill sent for it is overdue as well.
            const lateLease = (item.leases ?? []).find((l: any) => rentLateWithoutBill(l, tenantInvoices));
            let paymentStatus: any = "🟢 Cleared";
            if (lateLease) paymentStatus = OVERDUE;
            else if (tenantInvoices.length > 0) {
              const hasOverdue = tenantInvoices.some((inv: any) => isOverdueBill(inv.status, inv.dueDate));
              const hasReviewing = tenantInvoices.some(
                (inv: any) => inv.status === "REVIEWING",
              );
              if (hasOverdue) paymentStatus = "🔴 Overdue";
              else if (hasReviewing) paymentStatus = "🟡 Pending Verification";
              else if (
                tenantInvoices.some((inv: any) => inv.status === "PENDING")
              )
                paymentStatus = "PENDING";
            }

            const unpaid = tenantInvoices.filter(
              (inv: any) => inv.status !== "PAID",
            );
            const nextInv = unpaid.sort(
              (a: any, b: any) =>
                new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime(),
            )[0];
            const nextDue =
              lateLease && !(nextInv && new Date(nextInv.dueDate) < new Date(lateLease.endDate)) ? lateLease.endDate : nextInv?.dueDate;
            const nextDueDate = nextDue
              ? new Date(nextDue).toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
              })
              : "N/A";

            const rent = rentOf(item, allSlots);

            return {
              ...item,
              leases: rent.leases,
              units: rent.units,
              sqm: rent.sqm,
              rentSource: rent.source,
              contractStart: rent.startDate ? formatPHDate(rent.startDate) : undefined,
              contractEnd: rent.paidThrough ? formatPHDate(rent.paidThrough) : undefined,
              leaseEnding: leaseEndingOf(item.leases ?? []),
              docCheck: documentCheck((item.documents ?? []) as any, toPHDateInput(systemNow()), item.assignedDocuments),
              description: item.description || "No store description provided.",
              rentCost: rent.monthlyRent,
              paymentStatus,
              hasSlipToVerify,
              nextDueDate,
              nextDueAt: nextDue ? new Date(nextDue).toISOString() : null,
              metrics: {
                rating: item.avgRating || 0,
                inquiries: item.reviewCount || 0,
              },
            };
          },
        );

        setTenants(enhancedTenants);
        // The opened tenant shows the fresh details too.
        setSelectedTenant((t) => (t && enhancedTenants.find((x: Tenant) => x.id === t.id)) || t);
        setAllInvoices(invoicesResult);

        // Past tenants are in Tenant History; refused applications never were tenants.
        const current = enhancedTenants.filter((t: Tenant) => t.status !== "PAST" && t.status !== "REJECTED");
        setStats({
          total: current.length,
          active: enhancedTenants.filter(
            (tenant: Tenant) => tenant.status === "ACTIVE",
          ).length,
          pending: enhancedTenants.filter(
            (tenant: Tenant) => tenant.status === "PENDING",
          ).length,
          overdue: current.filter(
            (tenant: Tenant) => tenant.paymentStatus === "🔴 Overdue",
          ).length,
          // Same tenants the Cleared filter shows.
          paidTenants: current.filter((tenant: Tenant) => tenant.paymentStatus === CLEARED).length,
          totalRevenue: current.reduce(
            (sum: number, tenant: Tenant) => sum + (tenant.rentCost || 0),
            0,
          ),
          pendingRevenue: invoicesResult
            .filter(
              (inv: any) =>
                inv.status === "PENDING" || inv.status === "REVIEWING",
            )
            .reduce((sum: number, inv: any) => sum + inv.amount, 0),
        });
      } else {
        setToast({ msg: "Couldn't load the tenants. Try again.", type: "error" });
      }
    } catch (error) {
      console.error("Error loading tenants:", error);
      setToast({ msg: "Couldn't load the tenants. Check your connection.", type: "error" });
    } finally {
      loadInFlightRef.current = false;
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadTenants(false);

    // Quiet background refresh every 60s, skipped while the tab is hidden,
    // plus an immediate refresh when the admin comes back to the tab.
    const interval = setInterval(() => {
      if (!document.hidden) loadTenants();
    }, 60000);
    const onVisible = () => {
      if (!document.hidden) loadTenants();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const loadAvailableSlots = async () => {
    const result = await getAreaSlots();
    if (result.success && result.data) {
      setAvailableSlots(
        result.data.filter((s: any) => s.status === "AVAILABLE"),
      );
    }
  };

  const handleRegistrationSuccess = (shopName: string, slotId: string) => {
    setToast({ msg: `${shopName} was added`, type: "success" });
    loadTenants();
    setTimeout(() => setToast(null), 5000);
  };

  const handleApproveTenant = async (tenantId: string) => {
    try {
      setIsApproving(tenantId);
      // The unit is optional: a verified tenant can rent one from their dashboard.
      const result = await approveTenantAction(tenantId, selectedUnitForApproval || undefined);
      if (result.success) {
        setToast({
          msg: selectedUnitForApproval
            ? `Account verified. Unit ${selectedUnitForApproval} is held for them. Approve it in Rent Requests with the first payment to start the lease.`
            : "Account verified. The tenant can now use the whole dashboard.",
          type: "success",
        });
        setSelectedTenant(null);
        setSelectedUnitForApproval("");
        loadTenants();
      } else {
        setToast({ msg: result.error || "Couldn't verify the account.", type: "error" });
      }
    } catch (error) {
      setToast({ msg: "Couldn't verify the account. Check your connection.", type: "error" });
    } finally {
      setIsApproving(null);
    }
  };

  const handleRejectApplication = async (tenantId: string, reason: string) => {
    setIsRejecting(true);
    try {
      const result = await rejectTenantApplicationAction(tenantId, reason);
      if (result.success) {
        setToast({ msg: "Application rejected. The applicant was told why.", type: "success" });
        setSelectedTenant(null);
        setRefusal({ id: "", reason: "" });
        loadTenants();
      } else {
        setToast({ msg: result.error || "Couldn't reject the application", type: "error" });
      }
    } catch {
      setToast({ msg: "Couldn't reject the application", type: "error" });
    } finally {
      setIsRejecting(false);
    }
  };

  const handleEditTenant = () => {
    if (!selectedTenant) return;
    setEditingTenant(selectedTenant);
    const start = {
      shopName: selectedTenant.shopName || "",
      unitId: selectedTenant.unitId || "",
      status: selectedTenant.status || "",
      rentCost: selectedTenant.rentCost || 0,
      description: selectedTenant.description || "",
    };
    setEditStart(start);
    setEditFormData(start);
    setIsEditModalOpen(true);
  };

  const handleSaveEdit = async () => {
    if (!editingTenant) return;
    setSaving(true);
    try {
      const res = await editDraft.send(() => adminUpdateTenantAction(editingTenant.id, editFormData, adminUser?.id));
      if (!res) return;
      if (res.success) {
        editDraft.clear();
        setToast({ msg: "Tenant details saved", type: "success" });
        setIsEditModalOpen(false);
        setSelectedTenant(null);
        loadTenants();
      } else {
        setToast({ msg: res.error || "Couldn't save the changes.", type: "error" });
      }
    } catch (e: any) {
      setToast({ msg: "Error: " + e.message, type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const handleViewDocuments = () => {
    if (!selectedTenant) return;
    setIsDocumentsModalOpen(true);
  };

  const handleSendMessage = async () => {
    if (!selectedTenant) return;
    try {
      const res = await getOrCreateAdminConversationForTenantAction(selectedTenant.id);
      if (res.success && res.conversationId) {
        window.location.href = `/admindashboard/messenger-hub?conversationId=${res.conversationId}&tenantId=${selectedTenant.id}`;
      } else {
        window.location.href = `/admindashboard/messenger-hub?tenantId=${selectedTenant.id}`;
      }
    } catch {
      window.location.href = `/admindashboard/messenger-hub?tenantId=${selectedTenant.id}`;
    }
  };

  const openDelete = (tenant: Tenant) => {
    setDeleteName("");
    setDeleteError(null);
    setTenantToDelete(tenant);
  };

  const handleConfirmDelete = async () => {
    if (!tenantToDelete) return;
    setIsDeletingTenant(true);
    setDeleteError(null);
    try {
      const result = await deleteTenantAction(tenantToDelete.id, deleteName);
      if (result.success) {
        setToast({
          msg: `${tenantToDelete.shopName} was deleted`,
          type: "success",
        });
        setTenantToDelete(null);
        setSelectedTenant(null);
        loadTenants();
        loadAvailableSlots();
      } else {
        setDeleteError(result.error || "Couldn't delete the tenant.");
      }
    } catch {
      setDeleteError("Couldn't reach the server. Check your connection.");
    } finally {
      setIsDeletingTenant(false);
    }
  };

  const handleDownloadVoucher = async (tenant: Tenant, lease: RentLease) => {
    try {
      setGeneratingDoc(`voucher-${lease.unitId}`);
      await generateVoucherPDF({
        shopName: tenant.shopName,
        category: tenant.category || "Other",
        email: tenant.user?.email || "Not recorded",
        tempPass: "••••••••",
        slotId: lease.unitId,
        rentCost: lease.monthlyRent,
        startDate: formatPHDate(lease.startDate),
        endDate: formatPHDate(lease.endDate),
      });
      setToast({ msg: "Voucher downloaded", type: "success" });
    } catch (e: any) {
      console.error("Voucher download error:", e);
      setToast({ msg: "Couldn't create the voucher PDF.", type: "error" });
    } finally {
      setGeneratingDoc(null);
    }
  };

  const handleDownloadReceipt = async (inv: any, tenant: Tenant) => {
    try {
      setGeneratingDoc(`receipt-${inv.id}`);
      await generateTenantReceiptPDF(inv, tenant);
      setToast({ msg: "Official receipt downloaded", type: "success" });
    } catch (e: any) {
      console.error("Receipt download error:", e);
      setToast({ msg: "Couldn't create the receipt PDF.", type: "error" });
    } finally {
      setGeneratingDoc(null);
    }
  };

  const handleDownloadPaymentHistory = async (tenant: Tenant) => {
    try {
      setGeneratingDoc("history");
      await generatePaymentHistoryPDF(
        {
          shopName: tenant.shopName,
          units: tenant.units.filter((u) => u !== UNASSIGNED_UNIT && u !== "PENDING").join(", ") || "No unit yet",
          ownerName: tenant.user?.name || tenant.user?.email,
        },
        allInvoices
          .filter((i: any) => i.tenantId === tenant.id)
          .map((i: any) => ({
            invoiceNumber: i.invoiceNumber,
            description: i.description || `Rent, ${i.month}`,
            unitId: i.unitId,
            dueDate: i.dueDate,
            // Older paid invoices have no paidAt, so their last update stands in.
            paidOn: i.status === "PAID" ? i.paidAt || i.updatedAt : null,
            method: i.paymentMethod,
            referenceNo: i.referenceNo,
            amount: Number(i.amount) || 0,
            status: reportStatus(i.status, i.dueDate),
          })),
      );
      setToast({ msg: "Payment history downloaded", type: "success" });
    } catch (e: any) {
      console.error("Payment report error:", e);
      setToast({ msg: "Couldn't create the payment history report.", type: "error" });
    } finally {
      setGeneratingDoc(null);
    }
  };

  const handleDownloadTenantSummary = async (tenant: Tenant) => {
    try {
      setGeneratingDoc("summary");
      const result = await getTenantReportDataAction({ tenantId: tenant.id });
      if (!result.success) throw new Error(result.error);
      await generateTenantPDF(result.data);
      setToast({ msg: "Tenant report downloaded", type: "success" });
    } catch (e: any) {
      console.error("Report download error:", e);
      setToast({ msg: "Couldn't create the tenant report PDF.", type: "error" });
    } finally {
      setGeneratingDoc(null);
    }
  };

  const handlePostMonthlyBill = () => {
    if (!selectedTenant) return;
    const start = {
      amount: 0,
      month: systemNow().toLocaleString("default", { month: "short", year: "numeric" }),
      dueDate: new Date(systemTime() + 7 * 24 * 60 * 60 * 1000).toISOString().split("T")[0],
      description: "Other charges (utilities and fees)",
    };
    setBillStart(start);
    setBillFormData(start);
    setIsBillModalOpen(true);
  };

  // Record Cash Payment modal (components/admin/record-cash-payment-modal)
  /** The bill being paid, approved, rejected or voided, or whose proof is shown. */
  const [billTask, setBillTask] = useState<{ mode: BillTaskMode; invoice: any } | null>(null);

  const handleSubmitBill = async () => {
    if (!selectedTenant) return;

    if (billFormData.amount <= 0) {
      setToast({ msg: "Enter a valid amount.", type: "error" });
      return;
    }

    const dueDate = new Date(billFormData.dueDate);
    if (isNaN(dueDate.getTime())) {
      setToast({ msg: "Enter a valid due date.", type: "error" });
      return;
    }

    setSaving(true);
    setToast({ msg: "Posting the bill…", type: "success" });

    try {
      const res = await billDraft.send(() =>
        generateInvoice({
          tenantId: selectedTenant.id,
          month: billFormData.month,
          amount: billFormData.amount,
          dueDate: dueDate,
          description: billFormData.description,
        }),
      );
      if (!res) {
        setToast(null);
        return;
      }

      if (res.success) {
        billDraft.clear();
        setToast({ msg: "Bill posted. The tenant was notified.", type: "success" });
        setIsBillModalOpen(false);
        loadTenants();
      } else {
        setToast({ msg: res.error || "Couldn't post the bill.", type: "error" });
      }
    } catch (err: any) {
      setToast({ msg: "Error: " + err.message, type: "error" });
    } finally {
      setSaving(false);
    }
  };

  /** Build one of the tenant reports and download it as a PDF. */
  const exportReport = async (filter: ReportFilter, name: string) => {
    setIsExporting(true);
    try {
      const result = await getTenantReportDataAction(filter);
      if (result.success) {
        await generateTenantPDF(result.data);
        setToast({ msg: `${name} downloaded.`, type: "success" });
      } else {
        setToast({ msg: result.error, type: "error" });
      }
    } catch (error) {
      console.error("Export error:", error);
      setToast({ msg: `Couldn't create the ${name.toLowerCase()}.`, type: "error" });
    } finally {
      setIsExporting(false);
      setIsReportOpen(false);
    }
  };

  const filteredTenants = tenants
    .filter((t) => {
      const matchesSearch =
        t.shopName?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        [t.unitId, ...t.units].some((u) => u?.toLowerCase().includes(searchQuery.toLowerCase())) ||
        t.user?.email?.toLowerCase().includes(searchQuery.toLowerCase());
      // "all" excludes PAST tenants and REJECTED applicants, pick them
      // explicitly from the status filter to see them.
      const matchesStatus =
        statusFilter === "all"
          ? t.status !== "PAST" && t.status !== "REJECTED"
          : t.status === statusFilter;
      const matchesPayment =
        paymentFilter === "all" ||
        t.paymentStatus === paymentFilter ||
        (paymentFilter === "🟡 Pending Verification" && !!t.hasSlipToVerify);
      return matchesSearch && matchesStatus && matchesPayment && (!endingOnly || !!t.leaseEnding) && (!docsOnly || docsNeedAction(t));
    })
    .sort((a, b) => {
      // Soonest first when looking at leases ending soon.
      if (endingOnly) return (a.leaseEnding?.days ?? 0) - (b.leaseEnding?.days ?? 0);
      let comparison = 0;
      switch (sortBy) {
        case "name":
          comparison = (a.shopName || "").localeCompare(b.shopName || "");
          break;
        case "status":
          comparison = (a.status || "").localeCompare(b.status || "");
          break;
        case "rent":
          comparison = (a.rentCost || 0) - (b.rentCost || 0);
          break;
      }
      return sortOrder === "asc" ? comparison : -comparison;
    });

  // Keep the current page valid as filters/search change the result count.
  const totalPages = Math.max(1, Math.ceil(filteredTenants.length / pageSize));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const pageStart = (currentPage - 1) * pageSize;
  const paginatedTenants = filteredTenants.slice(pageStart, pageStart + pageSize);

  useEffect(() => {
    setPage(1);
  }, [searchQuery, statusFilter, paymentFilter, endingOnly, docsOnly, sortBy, sortOrder, pageSize, viewMode]);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const pageNumbers = (() => {
    const pages: (number | "ellipsis")[] = [];
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i += 1) pages.push(i);
      return pages;
    }
    const start = Math.max(2, currentPage - 1);
    const end = Math.min(totalPages - 1, currentPage + 1);
    pages.push(1);
    if (start > 2) pages.push("ellipsis");
    for (let i = start; i <= end; i += 1) pages.push(i);
    if (end < totalPages - 1) pages.push("ellipsis");
    pages.push(totalPages);
    return pages;
  })();

  const docsCount = tenants.filter(docsNeedAction).length;
  const endingCount = tenants.filter((t) => t.leaseEnding && t.status !== "PAST" && t.status !== "REJECTED").length;
  const multiplier = getTimeframeMultiplier(timeframe);
  const tfDetails = getTimeframeDetails(timeframe);
  // Money by payment date, Philippine time.
  const paidToday = paidInPeriod<any>(allInvoices, "daily");
  const paidThisPeriod = paidInPeriod<any>(allInvoices, timeframe);

  const toggleSort = (field: "name" | "status" | "rent") => {
    if (sortBy === field) {
      setSortOrder(sortOrder === "asc" ? "desc" : "asc");
    } else {
      setSortBy(field);
      setSortOrder("asc");
    }
  };

  const showOnly = (status: string, payment: string, ending = false) => {
    setStatusFilter(status);
    setPaymentFilter(payment);
    setEndingOnly(ending);
    setDocsOnly(false);
  };

  const sortHeader = (field: "name" | "status" | "rent", label: string) => (
    <button type="button" onClick={() => toggleSort(field)} className="flex cursor-pointer items-center gap-1 font-semibold">
      {label}
      <CaretUpDown size={14} aria-hidden className={sortBy === field ? "text-kumo-brand" : "text-kumo-subtle"} />
    </button>
  );

  const tenantBills = selectedTenant ? allInvoices.filter((i: any) => i.tenantId === selectedTenant.id) : [];
  const monthItems = Object.fromEntries(MONTH_NAMES.map((m, i) => [String(i), m]));
  const subDialogOpen =
    isBillModalOpen || isDocumentsModalOpen || !!tenantToDelete || !!endTarget || !!billTask || isEditModalOpen || ledgerOpen;

  // Payment history of the open tenant's bills; reloaded when the bills change.
  const [paymentLog, setPaymentLog] = useState<PaymentLogEntry[]>([]);
  const [logError, setLogError] = useState<string | null>(null);
  const openTenantId = selectedTenant?.id ?? null;
  useEffect(() => {
    setPaymentLog([]);
    setLogError(null);
  }, [openTenantId]);
  useEffect(() => {
    if (!openTenantId) return;
    let alive = true;
    getPaymentLogAction(openTenantId).then((res) => {
      if (!alive) return;
      if (res.success) setPaymentLog(res.data);
      setLogError(res.success ? null : res.error);
    });
    return () => {
      alive = false;
    };
  }, [openTenantId, allInvoices]);

  const BILL_DONE = {
    record: "Payment recorded",
    approve: "Payment proof approved",
    reject: "Payment proof rejected",
    void: "Payment voided",
    cancel: "Bill cancelled",
  } as const;
  const finishBillTask = (note?: string) => {
    if (!billTask || billTask.mode === "view") return;
    setToast({ msg: note ? `${BILL_DONE[billTask.mode]}. ${note}` : BILL_DONE[billTask.mode], type: "success" });
    setBillTask(null);
    loadTenants();
  };

  // Staff with only the Payments permission see tenant details but can't change them.
  const access: StaffAccess | null = useMyStaffAccess() ?? null;
  const holdsAny = (...keys: string[]) => !!access && (access.isSuperuser || access.permissions.some((p) => keys.includes(p)));
  const canManage = holdsAny("tenant_monitoring");
  const canLease = holdsAny("leasing");
  /** A shop that is still a tenant: staff type its name before it is deleted. */
  const deletingCurrent = !!tenantToDelete && tenantToDelete.status !== "REJECTED";
  const deleteLocked = deletingCurrent && !sameShopName(deleteName, tenantToDelete.shopName);
  const canMessage = holdsAny("tenant_monitoring", "messages");

  return (
    <>
      {toast && (
        <div
          role="status"
          className="fixed right-4 top-24 z-300 flex max-w-sm items-start gap-3 rounded-lg border border-kumo-line bg-kumo-base p-4 shadow-lg"
        >
          <p className={cn("text-sm font-medium", toast.type === "success" ? "text-kumo-success" : "text-kumo-danger")}>
            {toast.msg}
          </p>
          <Button size="sm" variant="ghost" onClick={() => setToast(null)}>
            Close
          </Button>
        </div>
      )}

      <RegisterTenantModal
        key={customerEmail}
        customerEmail={customerEmail}
        isOpen={isRegisterOpen}
        onClose={() => {
          setIsRegisterOpen(false);
          setCustomerEmail("");
        }}
        onSuccess={handleRegistrationSuccess}
      />

      {/* Edit Tenant Modal */}
      {isEditModalOpen && editingTenant && (
        <div
          className={clsx(
            "fixed",
            "inset-0",
            "z-250",
            "flex",
            "items-center",
            "justify-center",
            "p-4",
          )}
        >
          <div
            className={clsx(
              "absolute",
              "inset-0",
              "bg-black/60",
              "backdrop-blur-xs",
            )}
            onClick={() => setIsEditModalOpen(false)}
          />
          <div
            className={clsx(
              "relative",
              "w-full",
              "max-w-lg",
              "bg-white",
              "dark:bg-zinc-950",
              "rounded-2xl",
              "shadow-2xl",
              "overflow-hidden",
              "animate-fade-in-up",
            )}
          >
            <div
              className={clsx("bg-primary", "p-8", "text-white", "relative")}
            >
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 bg-white/20 rounded-2xl flex items-center justify-center backdrop-blur-md">
                  <Edit size={24} />
                </div>
                <div>
                  <h2 className="text-xl font-semibold tracking-tight">
                    Edit Tenant
                  </h2>
                  <p className="text-xs text-white/70 font-bold">
                    Admin Authorization Required
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsEditModalOpen(false)}
                className="absolute top-8 right-8 text-white/60 hover:text-white transition-colors"
              >
                <X size={20} />
              </button>
            </div>

            <div className="p-5 sm:p-8 space-y-5">
              <div>
                <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 block mb-2">
                  Shop Name
                </label>
                <input
                  type="text"
                  value={editFormData.shopName}
                  onChange={(e) =>
                    setEditFormData({
                      ...editFormData,
                      shopName: e.target.value,
                    })
                  }
                  className="w-full px-4 py-3 bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-white/5 rounded-xl text-sm font-bold focus:border-primary focus:outline-hidden transition-all"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 block mb-2">
                    Unit ID
                  </label>
                  <select
                    value={editFormData.unitId}
                    onChange={(e) =>
                      setEditFormData({
                        ...editFormData,
                        unitId: e.target.value,
                      })
                    }
                    className="w-full px-4 py-3 bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-white/5 rounded-xl text-sm font-bold focus:border-primary focus:outline-hidden transition-all"
                  >
                    <option value={editingTenant.unitId}>
                      {editingTenant.unitId} (Current)
                    </option>
                    {availableSlots.map((s) => (
                      <option key={s.unit_id} value={s.unit_id}>
                        {s.unit_id}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 block mb-2">
                    Status
                  </label>
                  <select
                    value={editFormData.status}
                    onChange={(e) =>
                      setEditFormData({
                        ...editFormData,
                        status: e.target.value,
                      })
                    }
                    className="w-full px-4 py-3 bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-white/5 rounded-xl text-sm font-bold focus:border-primary focus:outline-hidden transition-all"
                  >
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="PENDING">PENDING</option>
                    <option value="INACTIVE">INACTIVE</option>
                    <option value="SUSPENDED">SUSPENDED</option>
                    <option value="PAST">PAST</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 block mb-2">
                  Monthly Rent (₱)
                </label>
                <input
                  type="number"
                  value={editFormData.rentCost}
                  onChange={(e) =>
                    setEditFormData({
                      ...editFormData,
                      rentCost: Number(e.target.value),
                    })
                  }
                  className="w-full px-4 py-3 bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-white/5 rounded-xl text-sm font-semibold text-emerald-500 focus:border-primary focus:outline-hidden transition-all"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 block mb-2">
                  Description / Store Type
                </label>
                <textarea
                  value={editFormData.description}
                  onChange={(e) =>
                    setEditFormData({
                      ...editFormData,
                      description: e.target.value,
                    })
                  }
                  rows={3}
                  className="w-full px-4 py-3 bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-white/5 rounded-xl text-sm font-medium focus:border-primary focus:outline-hidden transition-all resize-none"
                  placeholder="e.g. Shoes and sandals"
                />
              </div>

              <DraftNote draft={editDraft} />

              <div className="flex gap-3 pt-4">
                <button
                  onClick={() => setIsEditModalOpen(false)}
                  className="flex-1 py-3.5 bg-slate-100 dark:bg-zinc-900 text-slate-600 dark:text-slate-400 font-bold text-xs rounded-xl hover:bg-slate-200 transition-all"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveEdit}
                  disabled={saving}
                  className="flex-2 py-3.5 bg-primary text-white font-semibold text-xs rounded-xl shadow-xl shadow-primary/20 hover:scale-[1.02] active:scale-95 transition-all flex items-center justify-center gap-2"
                >
                  {saving ? (
                    <RefreshCw size={16} className="animate-spin" />
                  ) : (
                    <>
                      <CheckCircle size={16} /> Save Changes
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Record Cash Payment Modal */}
      {billTask && (billTask.mode === "record" || billTask.mode === "approve") && (
        <RecordCashPaymentModal
          invoice={billTask.invoice}
          mode={billTask.mode}
          tenantName={selectedTenant?.shopName}
          onClose={() => setBillTask(null)}
          onRecorded={finishBillTask}
          onReject={() => setBillTask({ mode: "reject", invoice: billTask.invoice })}
        />
      )}

      <AdminPage
        title="Tenant Monitoring"
        description="Monitor tenant performance, store occupancy, lease payments, and store operations."
        actions={
          <>
            <RecordPaymentGuide
              onShowTenants={(onlyVerifying) => {
                setView("tenants");
                setSearchQuery("");
                setStatusFilter("all");
                setPaymentFilter(onlyVerifying ? VERIFYING : "all");
              }}
            />
            {holdsAny("payments") && <QrPaymentsButton />}
            <Button variant="secondary" icon={<CalendarBlank />} onClick={() => openSchedule()}>
              Payment schedule
            </Button>
            <Button variant="secondary" icon={<DownloadSimple />} loading={isExporting} onClick={() => setIsReportOpen(true)}>
              Download Report
            </Button>
            {canManage && (
              <Button variant="primary" icon={<UserPlus />} onClick={() => setIsRegisterOpen(true)}>
                Add Account
              </Button>
            )}
          </>
        }
      >
        <PaymentLedgerDialog
          open={ledgerOpen}
          onOpenChange={setLedgerOpen}
          adminId={adminUser?.id}
          initialTenantId={scheduleTenantId}
        />

        <PageTabs
          value={view}
          onValueChange={(v) => setView(v as (typeof VIEWS)[number]["key"])}
          tabs={[
            { value: "tenants", label: "Tenants" },
            { value: "history", label: "Payment history" },
            { value: "contracts", label: "Contracts" },
            { value: "past", label: "Tenant History" },
          ]}
        />

        {view === "history" && <PaymentHistory />}

        {view === "contracts" && <ContractsList />}

        {view === "past" && <TenantHistory canLease={canLease} canDelete={canManage} onChanged={loadTenants} />}

        {view === "tenants" && (
          <>
        {/* Nine cards: three rows of three on wide screens, so none sits alone. */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          <Stat label="Total tenants" value={stats.total} onClick={() => showOnly("all", "all")} />
          <Stat label="Active" value={stats.active} onClick={() => showOnly("ACTIVE", "all")} active={statusFilter === "ACTIVE"} />
          <Stat
            label="Waiting for approval"
            value={stats.pending}
            tone={stats.pending ? "warning" : "default"}
            onClick={() => showOnly("PENDING", "all")}
            active={statusFilter === "PENDING"}
          />
          <Stat
            label="Overdue"
            value={stats.overdue}
            tone={stats.overdue ? "danger" : "default"}
            onClick={() => showOnly("all", OVERDUE)}
            active={paymentFilter === OVERDUE}
          />
          <Stat
            label={`Estimated revenue, ${tfDetails.periodBadge.toLowerCase()}`}
            value={money(Math.round((stats.totalRevenue || 0) * multiplier))}
            hint="View payments"
            onClick={() => openSchedule()}
          />
          <Stat
            label="Collected today"
            value={money(sumAmounts(paidToday))}
            hint={paidToday.length ? `${paidToday.length} payment${paidToday.length === 1 ? "" : "s"}` : "No payments yet"}
            tone="success"
          />
          <Stat
            label={`Collected, ${timeframe === "weekly" ? "last 7 days" : tfDetails.periodBadge.toLowerCase()}`}
            value={money(sumAmounts(paidThisPeriod))}
            hint={`Pending ${money(stats.pendingRevenue)}`}
            tone="success"
          />
          <Stat
            label="Paid up"
            value={stats.paidTenants}
            hint="Tenants with nothing owed"
            tone="success"
            onClick={() => showOnly("all", CLEARED)}
            active={paymentFilter === CLEARED && !endingOnly}
          />
          <Stat
            label="Lease ending soon"
            value={endingCount}
            hint={`Contracts ending within ${LEASE_SOON_DAYS} days`}
            tone={endingCount ? "warning" : "default"}
            onClick={() => showOnly("all", "all", !endingOnly)}
            active={endingOnly}
          />
        </div>

        <Panel flush>
          <div className="space-y-3 border-b border-kumo-line p-4 sm:px-5">
            <div className="flex flex-wrap items-center gap-2">
              <SearchField
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder="Search shop name, unit or email"
                className="sm:w-80"
              />
              <Choice label="Status" value={statusFilter} items={STATUS_FILTERS} onChange={setStatusFilter} className="w-40" />
              <Choice label="Payment" value={paymentFilter} items={PAYMENT_FILTERS} onChange={setPaymentFilter} className="w-44" />
              <Choice label="Period" value={timeframe} items={PERIODS} onChange={(v) => setTimeframe(v as Timeframe)} className="w-40" />
              <div role="group" aria-label="View mode" className="ml-auto hidden gap-1 lg:flex">
                <Button
                  variant={viewMode === "table" ? "primary" : "secondary"}
                  shape="square"
                  icon={<ListDashes />}
                  aria-label="Table view"
                  aria-pressed={viewMode === "table"}
                  onClick={() => setViewMode("table")}
                />
                <Button
                  variant={viewMode === "grid" ? "primary" : "secondary"}
                  shape="square"
                  icon={<SquaresFour />}
                  aria-label="Card view"
                  aria-pressed={viewMode === "grid"}
                  onClick={() => setViewMode("grid")}
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-kumo-subtle">
                Showing {filteredTenants.length === 0 ? 0 : pageStart + 1} to{" "}
                {Math.min(pageStart + pageSize, filteredTenants.length)} of {filteredTenants.length} tenant
                {filteredTenants.length === 1 ? "" : "s"}
                {filteredTenants.length !== tenants.length && ` (${tenants.length} total)`}
              </p>
              {endingOnly && (
                <p className="text-sm font-medium text-kumo-warning">Showing leases ending within {LEASE_SOON_DAYS} days, soonest first</p>
              )}
              {docsOnly ? (
                <p className="text-sm font-medium text-kumo-warning">Showing tenants with files to check, missing documents or a business permit running out</p>
              ) : (
                docsCount > 0 && (
                  <Button size="sm" variant="secondary" icon={<FileText />} onClick={() => { showOnly("all", "all"); setDocsOnly(true); }}>
                    Documents to check ({docsCount})
                  </Button>
                )
              )}
              {(searchQuery || statusFilter !== "all" || paymentFilter !== "all" || endingOnly || docsOnly) && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setSearchQuery("");
                    showOnly("all", "all");
                  }}
                >
                  Clear filters
                </Button>
              )}
            </div>
          </div>

          {loading ? (
            <div className="flex justify-center py-24">
              <Loader />
            </div>
          ) : filteredTenants.length === 0 ? (
            <EmptyNote title="No tenants match">Try a different search or filter.</EmptyNote>
          ) : (
            <>
              {viewMode === "table" && (
                <div className="hidden overflow-x-auto lg:block">
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.Head>{sortHeader("name", "Tenant")}</Table.Head>
                        <Table.Head>Unit</Table.Head>
                        <Table.Head>{sortHeader("status", "Status")}</Table.Head>
                        <Table.Head>Payment</Table.Head>
                        <Table.Head>{sortHeader("rent", tfDetails.rentColumnTitle)}</Table.Head>
                        <Table.Head className="text-right">Actions</Table.Head>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {paginatedTenants.map((tenant) => {
                        const pay = paymentOf(tenant.paymentStatus);
                        const rating = tenant.metrics?.rating || 0;
                        return (
                          <Table.Row key={tenant.id} className="cursor-pointer" onClick={() => setSelectedTenant(tenant)}>
                            <Table.Cell className="max-w-72">
                              <Person
                                square
                                name={tenant.shopName}
                                image={tenant.logoUrl}
                                detail={`${tenant.user?.email ?? ""}${rating > 0 ? `, ${rating.toFixed(1)} stars` : ""}`}
                              />
                            </Table.Cell>
                            <Table.Cell className="whitespace-nowrap text-sm text-kumo-default">
                              {unitsText(tenant)}
                              {tenant.leaseEnding && (
                                <p className={cn("text-sm font-medium", tenant.leaseEnding.days < 0 ? "text-kumo-danger" : "text-kumo-warning")}>
                                  {endingText(tenant.leaseEnding)}
                                  {tenant.units.length > 1 ? `, Unit ${tenant.leaseEnding.unitId}` : ""}
                                </p>
                              )}
                              <DocsNote tenant={tenant} />
                            </Table.Cell>
                            <Table.Cell>
                              <TenantStatus status={tenant.status} />
                            </Table.Cell>
                            <Table.Cell className="whitespace-nowrap">
                              <p className={cn("text-sm font-medium", pay.className)}>{pay.label}</p>
                              {tenant.nextDueDate !== "N/A" && <p className="text-sm text-kumo-subtle">Due {tenant.nextDueDate}</p>}
                            </Table.Cell>
                            <Table.Cell className="whitespace-nowrap">
                              <p className="text-sm font-medium tabular-nums text-kumo-default">
                                {rentText(tenant, multiplier)}
                              </p>
                              {tenant.rentSource === "listed" && <p className="text-sm text-kumo-subtle">Listed rent, no lease</p>}
                              {timeframe !== "monthly" && tenant.rentSource !== "none" && (
                                <p className="text-sm text-kumo-subtle">Base {money(tenant.rentCost || 0)} a month</p>
                              )}
                            </Table.Cell>
                            <Table.Cell className="text-right">
                              <Button
                                size="sm"
                                variant={tenant.hasSlipToVerify || tenant.status === "PENDING" ? "primary" : "secondary"}
                                aria-label={`Open ${tenant.shopName}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedTenant(tenant);
                                }}
                              >
                                {tenant.hasSlipToVerify ? "Check slip" : tenant.status === "PENDING" ? "Review" : "Open"}
                              </Button>
                            </Table.Cell>
                          </Table.Row>
                        );
                      })}
                    </Table.Body>
                  </Table>
                </div>
              )}

              {/* Cards: the chosen view, and always below the lg breakpoint. */}
              <ul
                className={cn(
                  "grid gap-3 p-4 sm:grid-cols-2 sm:px-5 lg:grid-cols-3 xl:grid-cols-4",
                  viewMode === "table" && "lg:hidden",
                )}
              >
                {paginatedTenants.map((tenant) => {
                  const pay = paymentOf(tenant.paymentStatus);
                  return (
                    <li key={tenant.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedTenant(tenant)}
                        className="block h-full w-full cursor-pointer space-y-3 rounded-lg border border-kumo-line p-4 text-left hover:bg-kumo-tint"
                      >
                        <Person square name={tenant.shopName} image={tenant.logoUrl} detail={unitsText(tenant)} />
                        {tenant.leaseEnding && (
                          <span className={cn("block text-sm font-medium", tenant.leaseEnding.days < 0 ? "text-kumo-danger" : "text-kumo-warning")}>
                            {endingText(tenant.leaseEnding)}
                          </span>
                        )}
                        <DocsNote tenant={tenant} />
                        <span className="flex items-center justify-between gap-2">
                          <TenantStatus status={tenant.status} />
                          <span className={cn("text-sm font-medium", pay.className)}>{pay.label}</span>
                        </span>
                        <span className="flex items-center justify-between gap-2 text-sm">
                          <span className="font-medium tabular-nums text-kumo-default">
                            {rentText(tenant, multiplier)}
                            {tenant.rentSource !== "none" && (
                              <span className="font-normal text-kumo-subtle">{tfDetails.unitSuffix}</span>
                            )}
                          </span>
                          <span className="text-kumo-subtle">{(tenant.metrics?.rating || 0).toFixed(1)} stars</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-kumo-line p-4 sm:px-5">
                <div className="flex items-center gap-2">
                  <span className="text-sm text-kumo-subtle">Rows</span>
                  <Choice
                    label="Tenants per page"
                    value={String(pageSize)}
                    items={PAGE_SIZES}
                    onChange={(v) => setPageSize(Number(v))}
                    className="w-20"
                  />
                </div>
                <nav aria-label="Pages" className="flex flex-wrap items-center gap-1">
                  <Button
                    size="sm"
                    variant="secondary"
                    shape="square"
                    icon={<CaretLeft />}
                    aria-label="Previous page"
                    disabled={currentPage <= 1}
                    onClick={() => setPage(Math.max(1, currentPage - 1))}
                  />
                  {pageNumbers.map((entry, index) =>
                    entry === "ellipsis" ? (
                      <span key={`ellipsis-${index}`} className="px-1 text-sm text-kumo-subtle">
                        …
                      </span>
                    ) : (
                      <Button
                        key={entry}
                        size="sm"
                        variant={entry === currentPage ? "primary" : "secondary"}
                        aria-label={`Page ${entry}`}
                        aria-current={entry === currentPage ? "page" : undefined}
                        onClick={() => setPage(entry)}
                      >
                        {entry}
                      </Button>
                    ),
                  )}
                  <Button
                    size="sm"
                    variant="secondary"
                    shape="square"
                    icon={<CaretRight />}
                    aria-label="Next page"
                    disabled={currentPage >= totalPages}
                    onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
                  />
                </nav>
                <p className="text-sm text-kumo-subtle">
                  Page {currentPage} of {totalPages}
                </p>
              </div>
            </>
          )}
        </Panel>

        <PeriodReportPanel version={allInvoices} />
          </>
        )}
      </AdminPage>

      {/* Report downloads */}
      <AdminDialog
        open={isReportOpen}
        onClose={() => setIsReportOpen(false)}
        title="Download tenant reports"
        description="Choose a month, a year, or all records. Each downloads as a PDF."
      >
        <div className="space-y-5">
          <section className="space-y-3 rounded-lg border border-kumo-line p-4">
            <h3 className="text-sm font-semibold text-kumo-default">Monthly report</h3>
            <div className="grid grid-cols-2 gap-2">
              <Choice label="Month" value={String(reportMonth)} items={monthItems} onChange={(v) => setReportMonth(Number(v))} className="w-full" />
              <Choice label="Year" value={String(reportYear)} items={YEARS} onChange={(v) => setReportYear(Number(v))} className="w-full" />
            </div>
            <Button variant="primary" icon={<DownloadSimple />} loading={isExporting} onClick={() => exportReport({ month: reportMonth, year: reportYear }, "Monthly report")}>
              Download {MONTH_NAMES[reportMonth]} {reportYear}
            </Button>
          </section>
          <section className="space-y-3 rounded-lg border border-kumo-line p-4">
            <h3 className="text-sm font-semibold text-kumo-default">Yearly report</h3>
            <Choice
              label="Report year"
              value={String(reportYearFilter)}
              items={YEARS}
              onChange={(v) => setReportYearFilter(Number(v))}
              className="w-full"
            />
            <Button variant="primary" icon={<DownloadSimple />} loading={isExporting} onClick={() => exportReport({ year: reportYearFilter }, "Yearly report")}>
              Download {reportYearFilter}
            </Button>
          </section>
          <Button variant="secondary" icon={<FileText />} disabled={isExporting} onClick={() => exportReport({}, "All-time report")}>
            Download all-time report
          </Button>
        </div>
      </AdminDialog>

      {/* One tenant: hidden while a bill, document, payment or delete window is open above it. */}
      <AdminDialog
        open={!!selectedTenant && !subDialogOpen}
        onClose={() => setSelectedTenant(null)}
        size="lg"
        title={selectedTenant?.shopName ?? ""}
        description={selectedTenant ? unitsText(selectedTenant) : undefined}
      >
        {selectedTenant && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Person
                square
                name={selectedTenant.user?.name || selectedTenant.user?.email || "No owner on file"}
                detail={selectedTenant.user?.email}
                image={selectedTenant.logoUrl}
              />
              <TenantStatus status={selectedTenant.status} />
            </div>
            {selectedTenant.description && <p className="text-sm text-kumo-subtle">{selectedTenant.description}</p>}

            <ContactCard tenant={selectedTenant} />

            <div className="flex flex-wrap gap-2">
              <Button variant="primary" icon={<Receipt />} onClick={handlePostMonthlyBill}>
                Post Monthly Bill
              </Button>
              {canMessage && (
                <Button variant="secondary" icon={<ChatCircle />} onClick={handleSendMessage}>
                  Message
                </Button>
              )}
              <Button variant="secondary" icon={<FileText />} onClick={handleViewDocuments}>
                Documents
              </Button>
              {canLease && !["PENDING", "REJECTED", "PAST"].includes(selectedTenant.status) && (
                <Button
                  variant="secondary-destructive"
                  className="ml-auto"
                  onClick={() => setEndTarget({ tenantId: selectedTenant.id, shopName: selectedTenant.shopName, leases: selectedTenant.leases })}
                >
                  {selectedTenant.leases.length ? "End lease" : "Move to history"}
                </Button>
              )}
              {/* Deleting a current shop ends its lease too, so it needs both permissions. */}
              {canManage && (selectedTenant.status === "REJECTED" || (canLease && !["PENDING", "PAST"].includes(selectedTenant.status))) && (
                <Button
                  variant="secondary-destructive"
                  icon={<Trash />}
                  className={selectedTenant.status === "REJECTED" ? "ml-auto" : undefined}
                  onClick={() => openDelete(selectedTenant)}
                >
                  Delete
                </Button>
              )}
            </div>

            {canManage && selectedTenant.status === "PENDING" && (
              <section className="space-y-3 rounded-lg border border-kumo-line bg-kumo-recessed p-4">
                <div>
                  <h3 className="text-sm font-semibold text-kumo-default">Verify account</h3>
                  <p className="text-sm text-kumo-subtle">
                    {selectedTenant.customerAccount
                      ? "Applied with a customer account. Accept it on Tenant Applications first: it becomes a tenant account and uploads its documents. Rejecting keeps it a customer account."
                      : "Check the documents, then verify the account. Rejecting turns the new account into a customer account."}
                  </p>
                  <p className={cn("mt-1 text-sm font-medium", selectedTenant.docCheck?.ready ? "text-kumo-default" : "text-kumo-warning")}>
                    {selectedTenant.docCheck?.ready
                      ? "All required documents are in."
                      : !selectedTenant.docCheck?.requiredCount
                        ? "No required documents yet. Add them on the Documents page first."
                        : `${selectedTenant.docCheck.requiredDone} of ${selectedTenant.docCheck.requiredCount} required documents ready. You can verify once they are all in.`}{" "}
                    <button type="button" onClick={handleViewDocuments} className="cursor-pointer font-normal text-kumo-link hover:underline">
                      See documents
                    </button>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {selectedTenant.approvedUnit ? (
                    <p className="w-full text-sm text-kumo-default">
                      Unit {selectedTenant.approvedUnit} is assigned when you verify. It comes from their approved reservation.
                    </p>
                  ) : (
                  <Choice
                    label="Unit to assign (optional)"
                    value={selectedUnitForApproval || "none"}
                    items={{
                      none: "No unit yet",
                      ...Object.fromEntries(availableSlots.map((slot) => [slot.unit_id, `${slot.unit_id}, ${slot.sqm_size} sqm`])),
                    }}
                    onChange={(v) => setSelectedUnitForApproval(v === "none" ? "" : v)}
                    className="w-60"
                  />
                  )}
                  <Button
                    variant="primary"
                    loading={isApproving === selectedTenant.id}
                    disabled={!selectedTenant.docCheck?.ready}
                    onClick={() => handleApproveTenant(selectedTenant.id)}
                  >
                    Verify account
                  </Button>
                </div>
                <div className="space-y-2 border-t border-kumo-line pt-3">
                  <InputArea
                    label="Reason for rejecting"
                    description="The applicant sees this."
                    rows={2}
                    maxLength={1000}
                    value={refusal.id === selectedTenant.id ? refusal.reason : ""}
                    onValueChange={(v) => setRefusal({ id: selectedTenant.id, reason: v })}
                    className="w-full"
                  />
                  <Button
                    variant="secondary-destructive"
                    loading={isRejecting}
                    disabled={refusal.id !== selectedTenant.id || !refusal.reason.trim()}
                    onClick={() => handleRejectApplication(selectedTenant.id, refusal.reason)}
                  >
                    Reject application
                  </Button>
                </div>
              </section>
            )}

            <PageTabs
              value={detailTab}
              onValueChange={(v) => setTabChoice({ id: selectedTenant.id, tab: v as "details" | "payments" })}
              tabs={[
                { value: "details", label: "Details" },
                { value: "payments", label: selectedTenant.hasSlipToVerify ? "Payments (slip to check)" : "Payments" },
              ]}
            />

            {detailTab === "details" ? (
              <div className="space-y-3">
                <LeaseList tenant={selectedTenant} />
                {selectedTenant.leaseEnding && (
                  <p className={cn("text-sm font-medium", selectedTenant.leaseEnding.days < 0 ? "text-kumo-danger" : "text-kumo-warning")}>
                    {endingText(selectedTenant.leaseEnding)}, Unit {selectedTenant.leaseEnding.unitId}. It renews when its rent bill is paid.
                  </p>
                )}
                {docsNeedAction(selectedTenant) && (
                  <p className="text-sm font-medium text-kumo-warning">
                    <DocsNote tenant={selectedTenant} inline />{" "}
                    <button type="button" onClick={handleViewDocuments} className="cursor-pointer text-kumo-link hover:underline">
                      See documents
                    </button>
                  </p>
                )}
                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <Fact label={tfDetails.rentColumnTitle}>{rentText(selectedTenant, multiplier)}</Fact>
                  <Fact label="Rating">{(selectedTenant.metrics?.rating || 0).toFixed(1)} out of 5</Fact>
                  <Fact label="Reviews">{selectedTenant.metrics?.inquiries || 0}</Fact>
                  {!!selectedTenant.violations && <Fact label="Violations">{selectedTenant.violations}</Fact>}
                </dl>
                {selectedTenant.user?.id && <TermsAgreedList key={selectedTenant.user.id} userId={selectedTenant.user.id} />}
              </div>
            ) : (
              <div className="space-y-3">
                <dl className="grid grid-cols-2 gap-3">
                  <Fact label="Total paid">{money(sumOf(tenantBills, true))}</Fact>
                  <Fact label="Outstanding">{money(sumOf(tenantBills, false))}</Fact>
                </dl>
                {/* The schedule covers approved tenants, not applications. */}
                {!["PENDING", "REJECTED"].includes(selectedTenant.status) && (
                  <Button
                    variant="secondary"
                    icon={<CalendarBlank />}
                    className="w-full justify-center"
                    onClick={() => openSchedule(selectedTenant.id)}
                  >
                    View payment schedule
                  </Button>
                )}
                {tenantBills.length > 0 && (
                  <Button
                    variant="secondary"
                    icon={<DownloadSimple />}
                    className="w-full justify-center"
                    loading={generatingDoc === "history"}
                    onClick={() => handleDownloadPaymentHistory(selectedTenant)}
                  >
                    Payment History Report
                  </Button>
                )}
                {logError && (
                  <p role="alert" className="text-sm text-kumo-danger">
                    {logError}
                  </p>
                )}
                {tenantBills.length === 0 ? (
                  <p className="rounded-lg border border-kumo-line p-4 text-center text-sm text-kumo-subtle">No bills yet.</p>
                ) : (
                  <TenantBills
                    key={selectedTenant.id}
                    bills={tenantBills}
                    log={paymentLog}
                    onTask={(mode, invoice) => setBillTask({ mode, invoice })}
                  />
                )}
              </div>
            )}
          </div>
        )}
      </AdminDialog>

      {billTask?.mode === "view" && billTask.invoice.depositSlipUrl && (
        <ProofDialog
          url={billTask.invoice.depositSlipUrl}
          description={`${billTask.invoice.invoiceNumber}, ${billTask.invoice.month}`}
          onClose={() => setBillTask(null)}
        />
      )}

      {billTask && (billTask.mode === "reject" || billTask.mode === "void" || billTask.mode === "cancel") && (
        <BillReasonDialog
          invoice={billTask.invoice}
          mode={billTask.mode}
          tenantName={selectedTenant?.shopName}
          onClose={() => setBillTask(null)}
          onDone={() => finishBillTask()}
        />
      )}

      {/* Post a bill */}
      <AdminDialog
        open={isBillModalOpen && !!selectedTenant}
        onClose={() => setIsBillModalOpen(false)}
        title="Post Monthly Bill"
        description={selectedTenant?.shopName}
        footer={
          <>
            <Button variant="secondary" onClick={() => setIsBillModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={saving} onClick={handleSubmitBill}>
              Post Bill
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Input
            label="Amount to bill (PHP)"
            description="For utilities and fees. Monthly rent is billed from Bills to review on the Payments page."
            type="number"
            value={billFormData.amount}
            onChange={(e) => setBillFormData({ ...billFormData, amount: Number(e.target.value) })}
            className="w-full"
          />
          <div className="grid grid-cols-2 gap-4">
            <Input
              label="Billing month"
              placeholder="e.g. Nov 2026"
              value={billFormData.month}
              onChange={(e) => setBillFormData({ ...billFormData, month: e.target.value })}
            />
            <Input
              label="Due date"
              type="date"
              value={billFormData.dueDate}
              onChange={(e) => setBillFormData({ ...billFormData, dueDate: e.target.value })}
            />
          </div>
          <InputArea
            label="Description"
            rows={2}
            value={billFormData.description}
            onValueChange={(v) => setBillFormData({ ...billFormData, description: v })}
            className="w-full"
          />
          <DraftNote draft={billDraft} />
        </div>
      </AdminDialog>

      {/* Documents and receipts */}
      <AdminDialog
        open={isDocumentsModalOpen && !!selectedTenant}
        onClose={() => setIsDocumentsModalOpen(false)}
        size="lg"
        title="Tenant documents and records"
        description={selectedTenant ? `${selectedTenant.shopName}, ${unitsText(selectedTenant)}` : undefined}
        footer={
          <Button variant="secondary" onClick={() => setIsDocumentsModalOpen(false)}>
            Close
          </Button>
        }
      >
        {selectedTenant && (
          <div className="space-y-6">
            <TenantDocuments
              tenantId={selectedTenant.id}
              documents={selectedTenant.documents ?? []}
              assigned={selectedTenant.assignedDocuments ?? []}
              check={selectedTenant.docCheck}
              canReturn={canManage}
              onChanged={async () => {
                // A load that began before the change would show the old status.
                while (loadInFlightRef.current) await new Promise((r) => setTimeout(r, 100));
                await loadTenants();
              }}
              onReturned={(type, reason) => {
                // Show it at once; the list reloads behind it.
                setSelectedTenant((t) => {
                  if (!t) return t;
                  const documents = (t.documents ?? []).map((d) => (d.type === type ? { ...d, returned: { reason, at: systemNow().toISOString() } } : d));
                  return { ...t, documents, docCheck: documentCheck(documents as any, toPHDateInput(systemNow()), t.assignedDocuments) };
                });
                loadTenants();
              }}
            />

            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-kumo-default">Contract and voucher</h3>
              <LeaseList
                tenant={selectedTenant}
                action={(lease) => (
                  <div className="flex flex-wrap gap-2">
                    <ContractButton leaseId={lease.id} />
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<DownloadSimple />}
                      loading={generatingDoc === `voucher-${lease.unitId}`}
                      onClick={() => handleDownloadVoucher(selectedTenant, lease)}
                    >
                      Download voucher
                    </Button>
                  </div>
                )}
              />
            </section>

            <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-kumo-line p-4">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-kumo-default">Payment History Report</h3>
                <p className="text-sm text-kumo-subtle">
                  {tenantBills.length === 0 ? "Nothing to report yet." : "Totals and every invoice of this shop in one PDF."}
                </p>
              </div>
              <Button
                variant="secondary"
                icon={<DownloadSimple />}
                loading={generatingDoc === "history"}
                disabled={tenantBills.length === 0}
                onClick={() => handleDownloadPaymentHistory(selectedTenant)}
              >
                Download PDF
              </Button>
            </section>

            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-kumo-default">
                Receipts and invoices ({tenantBills.length})
              </h3>
              {tenantBills.length === 0 ? (
                <p className="rounded-lg border border-kumo-line p-4 text-center text-sm text-kumo-subtle">
                  Posted invoices and official payments will be listed here.
                </p>
              ) : (
                <ul className="max-h-72 divide-y divide-kumo-line overflow-y-auto rounded-lg border border-kumo-line">
                  {tenantBills.map((inv: any) => (
                    <li key={inv.id} className="space-y-2 p-3">
                      <BillLine invoice={inv} />
                      {(inv.depositSlipUrl || inv.status === "PAID") && (
                        <div className="flex flex-wrap justify-end gap-2">
                          {inv.depositSlipUrl && <SlipLink url={inv.depositSlipUrl} />}
                          {inv.status === "PAID" && (
                            <Button
                              size="sm"
                              variant="secondary"
                              icon={<DownloadSimple />}
                              loading={generatingDoc === `receipt-${inv.id}`}
                              onClick={() => handleDownloadReceipt(inv, selectedTenant)}
                            >
                              Official Receipt
                            </Button>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-kumo-line p-4">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-kumo-default">Tenant report</h3>
                <p className="text-sm text-kumo-subtle">Space, rent, balance and ratings in one PDF.</p>
              </div>
              <Button
                variant="secondary"
                icon={<DownloadSimple />}
                loading={generatingDoc === "summary"}
                onClick={() => handleDownloadTenantSummary(selectedTenant)}
              >
                Export Report
              </Button>
            </section>
          </div>
        )}
      </AdminDialog>

      <EndLeaseDialog
        target={endTarget}
        onClose={() => setEndTarget(null)}
        onDone={() => {
          setEndTarget(null);
          setSelectedTenant(null);
          loadTenants();
        }}
      />

      {/* Delete confirmation */}
      <AdminDialog
        open={!!tenantToDelete}
        onClose={() => !isDeletingTenant && setTenantToDelete(null)}
        size="sm"
        title={`Delete ${tenantToDelete ? nameToType(tenantToDelete.shopName) : "tenant"} for good?`}
        description="This can't be undone."
        footer={
          <>
            <Button variant="secondary" disabled={isDeletingTenant} onClick={() => setTenantToDelete(null)}>
              Cancel
            </Button>
            <Button variant="destructive" loading={isDeletingTenant} disabled={deleteLocked} onClick={handleConfirmDelete}>
              Delete permanently
            </Button>
          </>
        }
      >
        {tenantToDelete && (
          <div className="space-y-3 text-sm text-kumo-default">
            {deleteError && <Banner variant="error" description={deleteError} />}
            <ul className="list-disc space-y-1 pl-5 text-kumo-subtle">
              <li>The shop, its products, reviews, contracts and all its bills are permanently deleted.</li>
              <li>{unitsText(tenantToDelete) === "No unit yet" ? "Any unit this account holds" : unitsText(tenantToDelete)} becomes available again.</li>
              <li>The person keeps a customer account.</li>
              {deletingCurrent && <li>Only a short summary stays in Tenant History. It can&apos;t be recovered.</li>}
            </ul>
            {deletingCurrent && (
              <>
                <p>To keep the shop&apos;s records, choose End lease instead.</p>
                <Input
                  label={`Type ${nameToType(tenantToDelete.shopName)} to confirm`}
                  value={deleteName}
                  onChange={(e) => setDeleteName(e.target.value)}
                  autoComplete="off"
                  className="w-full"
                />
              </>
            )}
          </div>
        )}
      </AdminDialog>
    </>
  );
}

const money = (n: number) =>
  `₱${Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

const unitsText = (t: { units: string[] }) => {
  const units = t.units.filter((u) => u !== UNASSIGNED_UNIT && u !== "PENDING");
  return units.length ? `Unit ${units.join(", ")}` : "No unit yet";
};

/** Rent for the chosen period, or "Not set" when none is recorded. */
const rentText = (t: { rentCost?: number; rentSource: string }, multiplier: number) =>
  t.rentSource === "none" ? "Not set" : money(Math.round((t.rentCost || 0) * multiplier));

/** One row per leased unit: its rent and real dates. */
function LeaseList({ tenant, action }: { tenant: Tenant; action?: (lease: RentLease) => React.ReactNode }) {
  if (!tenant.leases.length) {
    return (
      <p className="rounded-lg border border-kumo-line p-4 text-sm text-kumo-subtle">
        No lease on record, so there are no lease dates.
        {tenant.rentSource === "listed" ? ` The unit's listed rent is ${money(tenant.rentCost || 0)} a month.` : ""}
      </p>
    );
  }
  return (
    <ul className="divide-y divide-kumo-line rounded-lg border border-kumo-line">
      {tenant.leases.map((lease) => (
        <li key={lease.unitId} className="flex flex-wrap items-center justify-between gap-3 p-3">
          <div>
            <p className="text-sm font-semibold text-kumo-default">
              Unit {lease.unitId}, {money(lease.monthlyRent)} a month
            </p>
            <p className="text-sm text-kumo-subtle">
              Started {formatPHDate(lease.startDate)}, paid through {formatPHDate(lease.endDate)}
            </p>
          </div>
          {action?.(lease)}
        </li>
      ))}
    </ul>
  );
}

const sumOf = (bills: any[], paid: boolean) =>
  bills.filter((i) => i.status !== "VOID" && (i.status === "PAID") === paid).reduce((sum, i) => sum + i.amount, 0);

/** A labelled Kumo dropdown. `items` maps each value to the text shown. */
function Choice({
  label,
  value,
  items,
  onChange,
  className,
}: {
  label: string;
  value: string;
  items: Record<string, string>;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <Select
      aria-label={label}
      value={value}
      items={items}
      onValueChange={(v) => v != null && onChange(v as string)}
      className={className}
    >
      {Object.entries(items).map(([key, text]) => (
        <Select.Option key={key} value={key}>
          {text}
        </Select.Option>
      ))}
    </Select>
  );
}

function TenantStatus({ status }: { status: string }) {
  const s = STATUS_TEXT[status] ?? STATUS_TEXT.INACTIVE;
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap text-sm font-medium", s.className)}>
      {status === "ACTIVE" && <VerifiedBadge size={16} />}
      {s.label}
    </span>
  );
}

/** Who to reach about this tenant, with tap-to-call and email links. */
function ContactCard({ tenant }: { tenant: Tenant }) {
  const ownerPhone = tenant.user?.phone?.trim();
  const shopPhone = tenant.phone?.trim();
  const email = tenant.user?.email;
  const rows: { label: string; value: string; href?: string; icon?: React.ReactNode }[] = [
    ...(tenant.companyName ? [{ label: "Registered business", value: tenant.companyName }] : []),
    ...(email ? [{ label: "Owner email", value: email, href: `mailto:${email}`, icon: <EnvelopeSimple aria-hidden /> }] : []),
    ...(ownerPhone ? [{ label: "Owner phone", value: ownerPhone, href: `tel:${ownerPhone.replace(/[^+\d]/g, "")}`, icon: <Phone aria-hidden /> }] : []),
    ...(shopPhone && shopPhone !== ownerPhone
      ? [{ label: "Shop phone", value: shopPhone, href: `tel:${shopPhone.replace(/[^+\d]/g, "")}`, icon: <Phone aria-hidden /> }]
      : []),
    ...(tenant.businessAddress ? [{ label: "Business address", value: tenant.businessAddress }] : []),
  ];
  if (!rows.length) return null;
  return (
    <section aria-label="Contact" className="rounded-lg border border-kumo-line">
      <h3 className="border-b border-kumo-line px-4 py-2 text-sm font-semibold text-kumo-default">Contact</h3>
      <dl className="divide-y divide-kumo-line">
        {rows.map((r) => (
          <div key={r.label} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5">
            <dt className="text-sm text-kumo-subtle">{r.label}</dt>
            <dd className="min-w-0 text-sm font-medium text-kumo-default wrap-anywhere">
              {r.href ? (
                <a href={r.href} className="inline-flex items-center gap-1.5 text-kumo-link hover:underline">
                  {r.icon}
                  {r.value}
                </a>
              ) : (
                r.value
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-kumo-line p-3">
      <dt className="text-xs text-kumo-subtle">{label}</dt>
      <dd className="mt-1 text-sm font-semibold text-kumo-default">{children === 0 ? 0 : children || "-"}</dd>
    </div>
  );
}

function BillLine({ invoice: inv }: { invoice: any }) {
  const status =
    inv.status === "REVIEWING" ? "Proof to check" : inv.status === "VOID" ? "Cancelled" : inv.status.charAt(0) + inv.status.slice(1).toLowerCase();
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-kumo-default">{inv.invoiceNumber}</p>
        <p className="text-sm text-kumo-subtle">
          {inv.month}, due {new Date(inv.dueDate).toLocaleDateString()}
        </p>
      </div>
      <div className="shrink-0 text-right">
        <p className="text-sm font-semibold tabular-nums text-kumo-default">{money(inv.amount)}</p>
        <p
          className={cn(
            "text-sm font-medium",
            inv.status === "PAID"
              ? "text-kumo-success"
              : inv.status === "OVERDUE"
                ? "text-kumo-danger"
                : inv.status === "VOID"
                  ? "text-kumo-subtle"
                  : "text-kumo-warning",
          )}
        >
          {status}
        </p>
      </div>
    </div>
  );
}

function SlipLink({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="self-center text-sm font-medium text-kumo-link hover:underline">
      View proof
    </a>
  );
}
