"use client";

/**
 * The customer dashboard: its own top bar and side menu around every /account
 * page, in the same design as the tenant and admin dashboards.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Button, cn } from "@cloudflare/kumo";
import {
  CalendarBlank,
  CaretDown,
  ChatCircle,
  GearSix,
  Heart,
  House,
  List,
  Receipt,
  ShoppingBag,
  SignOut,
  SquaresFour,
  Star,
  User,
  X,
} from "@phosphor-icons/react";
import { useAuth } from "@/app/providers";
import NotificationDropdown from "@/components/notification-dropdown";
import { ResetPublicTheme } from "@/components/reset-public-theme";
import { DashboardThemeToggle } from "@/components/theme-toggle";
import { useChatUnread } from "@/lib/chat-unread";
import { accountTypeOf } from "@/lib/session";
import { AccountDataProvider, Waiting, useAccountData } from "./account-data";

const ITEMS = [
  { href: "/account", label: "Overview", icon: SquaresFour },
  { href: "/account/orders", label: "Orders", icon: ShoppingBag },
  { href: "/account/receipts", label: "Receipts", icon: Receipt },
  { href: "/account/bookings", label: "Bookings", icon: CalendarBlank },
  { href: "/account/messages", label: "Messages", icon: ChatCircle },
  { href: "/account/saved-shops", label: "Saved shops", icon: Heart },
  { href: "/account/activity", label: "Reviews and reports", icon: Star },
  { href: "/account/settings", label: "Account settings", icon: GearSix },
];

function Menu({ onPick }: { onPick?: () => void }) {
  const pathname = usePathname();
  const { user } = useAuth();
  const { data } = useAccountData();
  const unread = useChatUnread(user?.id).total;
  const counts: Record<string, { n: number; what: string }> = {
    "/account/orders": { n: data?.ordersToPay ?? 0, what: "to pay" },
    "/account/messages": { n: unread, what: "new" },
  };
  return (
    <ul className="space-y-2">
      {ITEMS.map(({ href, label, icon: Icon }) => {
        const on = pathname === href;
        const count = counts[href];
        return (
          <li key={href}>
            <Link
              href={href}
              onClick={onPick}
              aria-current={on ? "page" : undefined}
              className={cn(
                "group relative flex min-h-[56px] items-center gap-3 rounded-[1.25rem] border px-4 py-4 text-sm font-bold transition-all lg:gap-4 lg:px-5",
                on
                  ? "border-primary/20 bg-primary/10 text-primary shadow-xs"
                  : "border-transparent text-slate-500 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-white",
              )}
            >
              <span
                className={cn(
                  "shrink-0 rounded-xl p-2.5 transition-all",
                  on
                    ? "scale-110 bg-primary text-white shadow-lg shadow-primary/30"
                    : "bg-slate-50 text-slate-400 group-hover:scale-110 group-hover:text-charcoal dark:bg-white/5 dark:group-hover:text-white",
                )}
              >
                <Icon size={20} aria-hidden />
              </span>
              <span className="flex-1 text-xs tracking-tight">{label}</span>
              {count && count.n > 0 && (
                <span
                  aria-label={`${count.n} ${count.what}`}
                  className="mr-4 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-xs font-semibold text-white shadow-md lg:mr-5"
                >
                  {count.n > 9 ? "9+" : count.n}
                </span>
              )}
              {on && <span aria-hidden className="absolute right-3 h-2 w-2 animate-pulse rounded-full bg-primary lg:right-4" />}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

const PROFILE_ITEM =
  "flex w-full items-center gap-3 px-4 py-2.5 text-sm font-medium text-charcoal transition-colors hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-white/5";

export function AccountShell({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, user, logout } = useAuth();
  const router = useRouter();
  const [menu, setMenu] = useState(false);
  const [profile, setProfile] = useState(false);

  useEffect(() => {
    if (!menu && !profile) return;
    const close = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setMenu(false);
      setProfile(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [menu, profile]);

  // The proxy already sent visitors without a customer session to sign in. This
  // shows while the browser restores its copy, or while someone who just joined
  // a store's staff is on their way to the store dashboard.
  if (!isAuthenticated || !user || (user.role && accountTypeOf(user.role) !== "CUSTOMER")) {
    return (
      <div className="flex min-h-svh flex-col items-center justify-center gap-3 bg-slate-50 text-sm text-slate-500 dark:bg-[#0f1117]">
        <Waiting />
        <Link href="/login" className="text-primary hover:underline">
          Sign in again
        </Link>
      </div>
    );
  }

  const signOut = () => {
    logout();
    router.push("/");
  };
  const sideTitle = (
    <div className="mb-4 min-w-0 px-3 lg:mb-6 lg:px-5">
      <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">My account</p>
      <p className="mt-2 truncate text-sm font-semibold text-slate-700 dark:text-slate-200">{user.name || user.email}</p>
    </div>
  );

  return (
    <AccountDataProvider>
      <div className="flex min-h-screen bg-slate-50 font-sans selection:bg-primary selection:text-white dark:bg-[#0f1117]">
        <ResetPublicTheme />
        <header className="glass fixed inset-x-0 top-0 z-40 border-b border-slate-100 bg-white/80 backdrop-blur-md dark:border-slate-800 dark:bg-[#161b26]/90">
          <div className="flex h-16 items-center justify-between px-4 sm:h-20 sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMenu(true)}
                aria-label="Open menu"
                aria-expanded={menu}
                className="-ml-2 cursor-pointer p-2 text-slate-500 transition-colors hover:text-charcoal lg:hidden dark:text-slate-400 dark:hover:text-white"
              >
                <List size={24} />
              </button>
              <Link href="/account" aria-label="SR Mall, my account" className="flex items-center gap-2 sm:gap-3">
                <span
                  aria-hidden
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-lg font-semibold text-white sm:h-10 sm:w-10 sm:text-xl"
                >
                  S
                </span>
                <span className="hidden flex-col whitespace-nowrap sm:flex">
                  <span className="my-0.5 text-base font-semibold leading-none tracking-tight text-charcoal lg:text-lg dark:text-white">SR MALL</span>
                  <span className="text-xs font-semibold leading-none text-primary">Customer Portal</span>
                </span>
              </Link>
            </div>

            <div className="flex items-center gap-1 sm:gap-3">
              <DashboardThemeToggle />
              <NotificationDropdown />
              <div className="mx-1 hidden h-5 w-px bg-slate-200 sm:block dark:bg-white/10" />
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setProfile(!profile)}
                  aria-label="Your account"
                  aria-expanded={profile}
                  className="flex cursor-pointer items-center gap-2 rounded-full border border-slate-100 bg-slate-50 px-2 py-1.5 transition-all hover:shadow-lg sm:px-3 dark:border-slate-800 dark:bg-white/5"
                >
                  <span className="flex h-7 w-7 items-center justify-center overflow-hidden rounded-full border border-slate-100 bg-primary text-xs font-bold text-white shadow-inner sm:h-8 sm:w-8 sm:text-sm dark:border-white/5">
                    {user.avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={user.avatarUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      (user.name || "C").charAt(0).toUpperCase()
                    )}
                  </span>
                  <span className="hidden flex-col items-start leading-none md:flex">
                    <span className="max-w-32 truncate text-xs font-bold text-charcoal dark:text-white">{user.name?.split(" ")[0] || "Customer"}</span>
                    <span className="text-xs font-medium tracking-tight text-slate-500 dark:text-slate-400">Customer</span>
                  </span>
                  <CaretDown size={14} aria-hidden className={cn("hidden text-slate-400 transition-transform sm:block", profile && "rotate-180")} />
                </button>
                {profile && (
                  <>
                    {/* A click anywhere else closes the menu. */}
                    <div aria-hidden onClick={() => setProfile(false)} className="fixed inset-0 h-screen" />
                    <div className="absolute right-0 top-full mt-3 w-52 animate-fade-in-up rounded-2xl border border-slate-100 bg-white py-2 shadow-2xl dark:border-slate-800 dark:bg-[#161b26]">
                      <div className="mb-1 border-b border-slate-50 px-4 py-2 dark:border-slate-800">
                        <p className="text-xs font-bold text-slate-500 dark:text-slate-400">Menu</p>
                      </div>
                      <Link href="/account/settings" onClick={() => setProfile(false)} className={PROFILE_ITEM}>
                        <User size={16} aria-hidden /> Profile
                      </Link>
                      <Link href="/" className={PROFILE_ITEM}>
                        <House size={16} aria-hidden /> Homepages
                      </Link>
                      <button
                        type="button"
                        onClick={signOut}
                        className="mt-1 flex w-full cursor-pointer items-center gap-3 border-t border-slate-50 px-4 py-2.5 text-sm font-bold text-primary transition-colors hover:bg-primary/5 dark:border-white/5"
                      >
                        <SignOut size={16} aria-hidden /> Sign Out
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </header>

        <aside className="fixed left-0 top-20 z-30 hidden h-[calc(100vh-5rem)] w-72 overflow-y-auto border-r border-slate-200 bg-white px-5 py-8 lg:block dark:border-slate-800 dark:bg-[#161b26]">
          {sideTitle}
          <nav aria-label="My account">
            <Menu />
          </nav>
        </aside>

        {menu && (
          <div role="dialog" aria-modal="true" aria-label="Menu" className="fixed inset-0 z-50 lg:hidden">
            <button type="button" aria-label="Close menu" onClick={() => setMenu(false)} className="absolute inset-0 bg-black/50" />
            <div className="absolute inset-y-0 left-0 w-72 max-w-[85vw] overflow-y-auto border-r border-slate-200 bg-white px-4 py-6 dark:border-slate-800 dark:bg-[#161b26]">
              <div className="flex items-start justify-between">
                {sideTitle}
                <Button autoFocus variant="ghost" shape="square" icon={<X size={20} />} aria-label="Close menu" onClick={() => setMenu(false)} />
              </div>
              <nav aria-label="My account">
                <Menu onPick={() => setMenu(false)} />
              </nav>
            </div>
          </div>
        )}

        <main className="min-h-screen min-w-0 flex-1 overflow-x-hidden pt-16 sm:pt-20 lg:ml-72">{children}</main>
      </div>
    </AccountDataProvider>
  );
}
