"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  Calendar,
  MessageSquare,
  ShieldAlert,
  Presentation,
  Palette,
  ClipboardList,
  UserCog,
  Store,
  FileText,
  FolderOpen,
  RefreshCw,
  Wallet,
  ScrollText,
  UserPlus,
  Map as MapIcon,
} from "lucide-react";
import clsx from "clsx";
import { useState, useEffect } from "react";
import { useAuth } from "@/app/providers";
import { useChatUnread } from "@/lib/chat-unread";
import { useComplaintUnread } from "@/lib/complaint-unread";
import { useAdminTodo } from "@/lib/use-admin-todo";
import { badgeCounts } from "@/lib/admin-todo";
import { forgetMyStaffAccess, loadMyStaffAccess } from "@/lib/use-staff-access";
import { canOpen, type StaffAccess } from "@/lib/permissions";

/** Grouped by what staff are doing, in the order of a normal day. */
const navGroups = [
  {
    title: "Today",
    items: [
      { href: "/admindashboard", label: "Dashboard", icon: LayoutDashboard },
      { href: "/admindashboard/payments", label: "Payments", icon: Wallet },
      { href: "/admindashboard/messenger-hub", label: "Messages", icon: MessageSquare },
      { href: "/admindashboard/complaints", label: "Complaints", icon: ClipboardList },
    ],
  },
  {
    title: "Leasing",
    items: [
      { href: "/admindashboard/rent-requests", label: "Rent Requests", icon: FileText },
      { href: "/admindashboard/bookings", label: "Bookings", icon: Calendar },
      { href: "/admindashboard/renewals", label: "Renewals", icon: RefreshCw },
    ],
  },
  {
    title: "Mall",
    items: [
      { href: "/admindashboard/space-manager", label: "Floor Spaces & Map", icon: Presentation },
      { href: "/admindashboard/mall-map", label: "Mall Map", icon: MapIcon },
      { href: "/admindashboard/tenant-monitoring", label: "Tenant Monitoring", icon: Users },
      { href: "/admindashboard/tenant-applications", label: "Tenant Applications", icon: UserPlus },
      { href: "/admindashboard/documents", label: "Documents", icon: FolderOpen },
    ],
  },
  {
    title: "Website",
    items: [
      { href: "/admindashboard/public-view-cms", label: "Website Content", icon: Palette },
      { href: "/admindashboard/ad-scheduler", label: "Ad Scheduler", icon: Presentation },
    ],
  },
  {
    title: "Accounts",
    items: [
      { href: "/admindashboard/user-management", label: "User Management", icon: ShieldAlert },
      { href: "/admindashboard/roles-staff", label: "Roles & Staff", icon: UserCog },
      // No role opens this one: only the superuser (lib/permissions).
      { href: "/admindashboard/audit-log", label: "Audit Log", icon: ScrollText },
    ],
  },
];

export const AdminSidebar = ({ isMobileOpen = false, onMobileClose }: { isMobileOpen?: boolean; onMobileClose?: () => void }) => {
  const pathname = usePathname();
  // Opening another page closes the menu on phones.
  useEffect(() => {
    onMobileClose?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);
  const { user } = useAuth();
  // Live unread chat count (same source as the bell's Messages tab).
  const unreadMessages = useChatUnread(user?.id).total;
  // Open complaints with tenant activity no admin has opened yet.
  const unreadComplaints = useComplaintUnread(user?.id);
  // Decisions waiting on each page: proofs, requests, bookings, renewals, promos.
  const todo = useAdminTodo(user?.id);
  const waiting = badgeCounts(todo ?? []);
  // Only the sections this account's role opens (the server enforces it too).
  const [access, setAccess] = useState<StaffAccess | null>(null);
  // Set when the menu could not be loaded, so the sidebar never sits blank.
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    loadMyStaffAccess(user?.id)
      .then((a) => {
        if (!alive) return;
        setAccess(a);
        setFailed(!a);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [user?.id, attempt]);
  // A group whose pages this role can't open is left out entirely.
  const visibleGroups = access
    ? navGroups
        .map((g) => ({ ...g, items: g.items.filter((item) => canOpen(access, item.href)) }))
        .filter((g) => g.items.length > 0)
    : [];

  return (
    <>
    {isMobileOpen && (
      <div
        aria-hidden
        onClick={onMobileClose}
        className="fixed inset-0 z-[45] bg-black/40 backdrop-blur-[2px] lg:hidden"
      />
    )}
    <aside
      aria-label="Admin menu"
      className={clsx(
        "w-72",
        "bg-white",
        "dark:bg-[#161b26]",
        "border-r",
        "border-slate-200",
        "dark:border-slate-800",
        "flex",
        "flex-col",
        "fixed",
        "left-0",
        // Phones: a drawer over the page, from below the top bar.
        "top-16 h-[calc(100dvh-4rem)] z-50 transition-transform duration-200",
        isMobileOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full",
        // Wide screens: always there.
        "sm:top-20 sm:h-[calc(100dvh-5rem)] lg:z-40 lg:translate-x-0 lg:shadow-none",
      )}
    >
      <div
        className={clsx(
          "flex-1",
          "overflow-y-auto",
          "py-4",
          "px-5",
          "space-y-1",
        )}
      >
        {failed && (
          <div role="alert" className="space-y-2 px-5 py-3 text-sm text-slate-500 dark:text-slate-400">
            <p>The menu could not load.</p>
            <button type="button" onClick={() => {
                forgetMyStaffAccess(user?.id);
                setFailed(false);
                setAttempt((n) => n + 1);
              }} className="cursor-pointer font-semibold text-primary hover:underline">
              Try again
            </button>
          </div>
        )}
        {visibleGroups.map((group) => (
          <div key={group.title} role="group" aria-label={group.title} className="space-y-1 pb-3">
            <p className="px-5 pt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">{group.title}</p>
            {group.items.map((item) => {
              const isActive = pathname === item.href;
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={clsx(
                    "flex items-center gap-4 px-5 py-2 rounded-2xl transition-all font-bold text-sm relative group",
                    isActive
                      ? "bg-primary/10 text-primary border border-primary/20 shadow-xs"
                      : "text-slate-500 hover:bg-slate-50 dark:hover:bg-white/5 dark:text-slate-400 dark:hover:text-white",
                  )}
                >
                  <div
                    className={clsx(
                      "p-2 rounded-xl transition-all",
                      isActive
                        ? "bg-primary text-white scale-110 shadow-lg shadow-primary/30"
                        : "bg-slate-50 dark:bg-zinc-900 text-slate-400 group-hover:text-charcoal dark:group-hover:text-white group-hover:scale-110 group-hover:rotate-6",
                    )}
                  >
                    <Icon size={18} />
                  </div>
                  <span className="tracking-tight text-xs flex-1">
                    {item.label}
                  </span>
                  {(() => {
                    const badge = item.icon === MessageSquare ? unreadMessages : item.icon === ClipboardList ? unreadComplaints : (waiting[item.href] ?? 0);
                    return badge > 0 ? (
                      <span
                        className="flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-xs font-semibold text-white mr-2 shadow-md"
                        aria-label={`${badge} waiting`}
                      >
                        {badge > 99 ? "99+" : badge}
                      </span>
                    ) : null;
                  })()}
                  {isActive && (
                    <div className="absolute right-4 w-1.5 h-1.5 bg-primary rounded-full animate-pulse" />
                  )}
                </Link>
              );
            })}
          </div>
        ))}
      </div>
    </aside>
    </>
  );
};
