"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Store,
  Presentation,
  MessageSquare,
  Receipt,
  ScrollText,
  Star,
  ClipboardList,
  ShoppingBag,
  Building2,
  Users,
  FileText,
  X,
  Plus,
  Lock,
} from "lucide-react";
import { useState, useEffect, useRef } from "react";
import { Select } from "@cloudflare/kumo";
import { toast } from "sonner";
import { setWorkspaceAction, type WorkspaceSpace } from "@/app/actions/workspace";
import { forgetWorkspaces, loadWorkspaces } from "@/lib/use-workspaces";
import { staffCanOpen } from "@/lib/tenant-permissions";
import { useAuth } from "@/app/providers";
import { useChatUnread } from "@/lib/chat-unread";
import { useComplaintUnread } from "@/lib/complaint-unread";
import clsx from "clsx";
import { VerifiedBadge } from "@/components/verified-badge";

/** One workspace per shop: "FS8: Shop name", or what's missing. */
const spaceLabel = (sp: { unitId: string; shopName: string }) => `${sp.unitId}: ${sp.shopName || "New shop"}`;

type NavItem = { href: string; label: string; icon: typeof LayoutDashboard; mobileLabel: string };

/** Home workspace: the tenant account. */
const homeItems: NavItem[] = [
  { href: "/tenantdashboard/home", label: "Home", icon: LayoutDashboard, mobileLabel: "Home" },
  { href: "/tenantdashboard/rent-a-space", label: "Rent a Space", icon: Building2, mobileLabel: "Rent a Space" },
  { href: "/tenantdashboard/documents", label: "Documents", icon: FileText, mobileLabel: "Documents" },
  { href: "/tenantdashboard/customer-messenger?inbox=mall", label: "Messages", icon: MessageSquare, mobileLabel: "Messages" },
];

/** A space workspace: one rented space. */
const spaceItems: NavItem[] = [
  { href: "/tenantdashboard", label: "Overview", icon: LayoutDashboard, mobileLabel: "Overview" },
  { href: "/tenantdashboard/digital-storefront", label: "Storefront", icon: Store, mobileLabel: "Storefront" },
  { href: "/tenantdashboard/ad-promo-manager", label: "Ads & Promo", icon: Presentation, mobileLabel: "Ads & Promo" },
  { href: "/tenantdashboard/customer-messenger", label: "Messages", icon: MessageSquare, mobileLabel: "Messages" },
  { href: "/tenantdashboard/orders", label: "Orders", icon: ShoppingBag, mobileLabel: "Orders" },
  { href: "/tenantdashboard/payments", label: "Payments", icon: Receipt, mobileLabel: "Payments" },
  { href: "/tenantdashboard/feedback-reviews", label: "Reviews", icon: Star, mobileLabel: "Reviews" },
  { href: "/tenantdashboard/complaints", label: "Complaints", icon: ClipboardList, mobileLabel: "Complaints" },
  { href: "/tenantdashboard/staff", label: "Staff", icon: Users, mobileLabel: "Staff" },
  { href: "/tenantdashboard/activity-log", label: "Activity Log", icon: ScrollText, mobileLabel: "Activity Log" },
];

/** Open before the mall office verifies the account; the rest is locked. Rent a Space is view only until then. */
const OPEN_UNVERIFIED = ["/tenantdashboard/home", "/tenantdashboard/rent-a-space", "/tenantdashboard/documents"];
const LOCKED_NOTE = "Available once your account is verified";
/** Also reachable before verification, from the top bar (account settings, notices). */
const ALSO_OPEN = ["/tenantdashboard/profile-settings", "/tenantdashboard/notifications"];

interface TenantSidebarProps {
  isMobileOpen?: boolean;
  onMobileClose?: () => void;
}

export const TenantSidebar = ({
  isMobileOpen,
  onMobileClose,
}: TenantSidebarProps = {}) => {
  const { user } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [isMobile, setIsMobile] = useState(false);

  // Workspaces: Home, plus one per rented space.
  const [ws, setWs] = useState<{
    current: string;
    spaces: WorkspaceSpace[];
    staffPermissions: string[] | null;
    staffRole: string | null;
    shopName: string;
    verified: boolean;
    ended: boolean;
  } | null>(null);
  // The workspace this tab's screens were loaded for.
  const loadedFor = useRef<string | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      loadWorkspaces(user?.id).then((res) => {
        if (!alive || !res.success) return;
        const key = `${user?.id}:${res.data.current}:${res.data.spaces.find((s) => s.id === res.data.current)?.shopId ?? ""}`;
        // Changed in another tab: reload so nothing from the old shop stays on screen.
        if (loadedFor.current?.startsWith(`${user?.id}:`) && loadedFor.current !== key) return window.location.reload();
        loadedFor.current = key;
        setWs(res.data);
      });
    load();
    // Back to this tab: ask fresh, to catch a switch made in another tab.
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      forgetWorkspaces(user?.id);
      void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [user?.id, pathname]);
  const switchTo = async (id: string) => {
    if (!ws || id === ws.current) return;
    const res = await setWorkspaceAction(id);
    if (!res.success) return toast.error(res.error);
    onMobileClose?.();
    // A full page load drops everything held for the previous shop and unit.
    window.location.assign(res.redirectTo);
  };
  const staffPerms = ws?.staffPermissions ?? null;
  const navItems = staffPerms
    ? spaceItems.filter((item) => staffCanOpen(staffPerms, item.href.split("?")[0]))
    : (ws ? ws.current === "home" : pathname.startsWith("/tenantdashboard/home") || pathname.startsWith("/tenantdashboard/rent-a-space"))
      ? homeItems
      : spaceItems;
  // Unknown while loading: shown open, so a verified tenant never sees a flash of locks.
  const unverified = ws ? !ws.verified : false;
  const lockedNote = ws?.ended ? "Your shop is closed. Contact the mall office" : LOCKED_NOTE;
  const isLocked = (item: NavItem) => unverified && !OPEN_UNVERIFIED.includes(item.href.split("?")[0]);
  // A locked page opened by its address goes back to Home.
  useEffect(() => {
    if (unverified && ![...OPEN_UNVERIFIED, ...ALSO_OPEN].some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
      router.replace("/tenantdashboard/home");
    }
  }, [unverified, pathname, router]);
  const wsItems: Record<string, string> = {
    home: "Home",
    ...Object.fromEntries((ws?.spaces ?? []).map((sp) => [sp.id, spaceLabel(sp)])),
  };

  // Live unread chat count (same source as the bell's Messages tab).
  const unreadMessages = useChatUnread(user?.id).total;
  // Complaints with an admin reply / status change the tenant hasn't opened.
  const unreadComplaints = useComplaintUnread(user?.id);

  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth < 1024);
    };
    checkMobile();
    window.addEventListener("resize", checkMobile);
    return () => window.removeEventListener("resize", checkMobile);
  }, []);

  const handleLinkClick = () => {
    if (isMobile && onMobileClose) {
      onMobileClose();
    }
  };

  return (
    <>
      {/* Mobile Overlay */}
      {isMobileOpen && (
        <div
          className={clsx(
            "fixed",
            "inset-0",
            "bg-black/50",
            "z-40",
            "lg:hidden",
          )}
          onClick={onMobileClose}
        />
      )}
      {/* Sidebar */}
      <aside
        className={clsx(
          "bg-white dark:bg-[#161b26] border-r border-slate-200 dark:border-slate-800 flex flex-col transition-transform duration-300 ease-in-out",
          "lg:fixed lg:top-20 lg:left-0 lg:h-[calc(100vh-5rem)] lg:w-72 lg:z-30",
          "fixed inset-y-0 left-0 w-72 z-50",
          isMobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0",
        )}
      >

        <div
          className={clsx(
            "flex-1",
            "overflow-y-auto",
            "py-6",
            "lg:py-8",
            "px-4",
            "lg:px-5",
            "space-y-2",
          )}
        >
          <div className={clsx("px-3", "lg:px-5", "mb-4", "lg:mb-6")}>
            <p
              className={clsx(
                "text-xs",
                "font-semibold",
                "text-slate-500",
                "dark:text-slate-400",
                "font-sans",
              )}
            >
              Workspace
            </p>
            {ws && !staffPerms && ws.shopName && (
              <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-slate-700 dark:text-slate-200">
                <span className="truncate">{ws.shopName}</span>
                {ws.verified && <VerifiedBadge size={16} />}
              </p>
            )}
            {ws && staffPerms && (
              <p className="mt-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
                {ws.spaces[0] ? `Unit ${ws.spaces[0].unitId}` : "Your space"}
                {ws.staffRole && <span className="block text-xs font-normal text-slate-500">{ws.staffRole}</span>}
              </p>
            )}
            {ws && !staffPerms && (
              <Select
                aria-label="Workspace"
                value={ws.current}
                items={wsItems}
                onValueChange={(v) => switchTo((v as string) || "home")}
                className="mt-2 w-full"
              >
                <Select.Option value="home">Home</Select.Option>
                {ws.spaces.map((sp) => (
                  <Select.Option key={sp.id} value={sp.id}>
                    {spaceLabel(sp)}
                  </Select.Option>
                ))}
              </Select>
            )}
            {ws && !staffPerms && !unverified && (
              <Link
                href="/tenantdashboard/rent-a-space"
                onClick={() => onMobileClose?.()}
                className="mt-2 flex items-center gap-1.5 rounded-lg px-1 py-1 text-xs font-medium text-slate-500 transition-colors hover:text-primary dark:text-slate-400"
              >
                <Plus size={14} aria-hidden />
                Rent another space
              </Link>
            )}
          </div>
          {navItems.map((item) => {
            const isActive = pathname === item.href.split("?")[0];
            const Icon = item.icon;
            const linkContent = (
              <>
                <div
                  className={clsx(
                    "p-2.5 rounded-xl transition-all shrink-0",
                    isActive
                      ? "bg-primary text-white scale-110 shadow-lg shadow-primary/30"
                      : "bg-slate-50 dark:bg-white/5 text-slate-400 group-hover:text-charcoal dark:group-hover:text-white group-hover:scale-110",
                  )}
                >
                  <Icon size={20} />
                </div>
                <span
                  className={clsx(
                    "tracking-tight",
                    "text-xs",
                    "lg:text-xs",
                    "flex-1"
                  )}
                >
                  {isMobile ? item.mobileLabel : item.label}
                </span>
                {(() => {
                  const badge = item.icon === MessageSquare ? unreadMessages : item.icon === ClipboardList ? unreadComplaints : 0;
                  return badge > 0 ? (
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-xs font-semibold text-white mr-4 lg:mr-5 shadow-md">
                      {badge > 9 ? "9+" : badge}
                    </span>
                  ) : null;
                })()}
                {isActive && (
                  <div
                    className={clsx(
                      "absolute",
                      "right-3",
                      "lg:right-4",
                      "w-2",
                      "h-2",
                      "bg-primary",
                      "rounded-full",
                      "animate-pulse",
                    )}
                  />
                )}
              </>
            );
            if (isLocked(item)) {
              return (
                <div
                  key={item.href}
                  aria-disabled="true"
                  title={lockedNote}
                  className="flex min-h-[56px] cursor-not-allowed items-center gap-3 rounded-[1.25rem] px-4 py-4 text-sm font-bold text-slate-400 opacity-60 lg:gap-4 lg:px-5 dark:text-slate-500"
                >
                  <div className="shrink-0 rounded-xl bg-slate-50 p-2.5 dark:bg-white/5">
                    <Icon size={20} />
                  </div>
                  <span className="flex-1 text-xs tracking-tight">
                    {isMobile ? item.mobileLabel : item.label}
                    <span className="block text-xs font-normal">{lockedNote}</span>
                  </span>
                  <Lock size={16} aria-hidden className="mr-1 shrink-0" />
                </div>
              );
            }
            return (
              <div key={item.href} onClick={handleLinkClick}>
                {isActive ? (
                  <div
                    className={clsx(
                      "flex",
                      "items-center",
                      "gap-3",
                      "lg:gap-4",
                      "px-4",
                      "lg:px-5",
                      "py-4",
                      "rounded-[1.25rem]",
                      "transition-all",
                      "font-bold",
                      "text-sm",
                      "relative",
                      "group",
                      "min-h-[56px]",
                      "bg-primary/10",
                      "text-primary",
                      "border",
                      "border-primary/20",
                      "shadow-xs",
                    )}
                  >
                    {linkContent}
                  </div>
                ) : (
                  <Link href={item.href}>
                    <div
                      className={clsx(
                        "flex",
                        "items-center",
                        "gap-3",
                        "lg:gap-4",
                        "px-4",
                        "lg:px-5",
                        "py-4",
                        "rounded-[1.25rem]",
                        "transition-all",
                        "font-bold",
                        "text-sm",
                        "relative",
                        "group",
                        "min-h-[56px]",
                        "text-slate-500",
                        "hover:bg-slate-50",
                        "dark:hover:bg-white/5",
                        "dark:text-slate-400",
                        "dark:hover:text-white",
                        "cursor-pointer",
                      )}
                    >
                      {linkContent}
                    </div>
                  </Link>
                )}
              </div>
            );
          })}
        </div>
      </aside>
    </>
  );
};
