"use client";

/** The customer dashboard: its own top bar and side menu around every /account page. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Button, cn } from "@cloudflare/kumo";
import {
  CalendarBlank,
  ChatCircle,
  GearSix,
  Heart,
  House,
  List,
  Receipt,
  ShoppingBag,
  SignOut,
  Star,
  Storefront,
  X,
} from "@phosphor-icons/react";
import { useAuth } from "@/app/providers";
import NotificationDropdown from "@/components/notification-dropdown";
import { PublicThemeToggle } from "@/components/theme-toggle";
import { useChatUnread } from "@/lib/chat-unread";
import { accountTypeOf } from "@/lib/session";
import { AccountDataProvider, Waiting, useAccountData } from "./account-data";

const ITEMS = [
  { href: "/account", label: "Overview", icon: House },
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
    <ul className="space-y-1">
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
                "flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors",
                on ? "bg-kumo-tint font-semibold text-kumo-default" : "text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-default",
              )}
            >
              <Icon size={20} weight={on ? "fill" : "regular"} className={cn("shrink-0", on && "text-primary")} aria-hidden />
              <span className="flex-1">{label}</span>
              {count && count.n > 0 && (
                <span className="text-xs font-semibold text-primary">
                  {count.n > 99 ? "99+" : count.n} {count.what}
                </span>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function AccountShell({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, user, logout } = useAuth();
  const router = useRouter();
  const [menu, setMenu] = useState(false);

  useEffect(() => {
    if (!menu) return;
    const close = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [menu]);

  // The proxy already sent visitors without a customer session to sign in. This
  // shows while the browser restores its copy, or while someone who just joined
  // a store's staff is on their way to the store dashboard.
  if (!isAuthenticated || !user || (user.role && accountTypeOf(user.role) !== "CUSTOMER")) {
    return (
      <div className="flex min-h-svh flex-col items-center justify-center gap-3 bg-kumo-recessed text-sm text-kumo-subtle">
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
  const foot = (
    <div className="space-y-1 border-t border-kumo-line pt-3">
      <Link href="/" className="flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-default">
        <Storefront size={20} aria-hidden /> Back to the mall
      </Link>
      <button
        type="button"
        onClick={signOut}
        className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-default"
      >
        <SignOut size={20} aria-hidden /> Sign out
      </button>
    </div>
  );

  return (
    <AccountDataProvider>
      <div className="min-h-svh bg-kumo-recessed">
        <header className="fixed inset-x-0 top-0 z-40 flex h-16 items-center justify-between gap-3 border-b border-kumo-line bg-kumo-base px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Button
              variant="ghost"
              shape="square"
              icon={<List size={22} />}
              aria-label="Open menu"
              aria-expanded={menu}
              onClick={() => setMenu(true)}
              className="lg:hidden"
            />
            <Link href="/account" className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-lg font-semibold text-white" aria-hidden>
                S
              </span>
              <span className="min-w-0 leading-tight">
                <span className="block truncate text-base font-semibold text-kumo-default">SR Mall</span>
                <span className="block text-xs text-kumo-subtle">My account</span>
              </span>
            </Link>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <PublicThemeToggle />
            <NotificationDropdown />
            <Link href="/account/settings" aria-label="Account settings" className="flex items-center gap-2">
              <span className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full bg-primary text-sm font-semibold text-white">
                {user.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={user.avatarUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  (user.name || "C").charAt(0).toUpperCase()
                )}
              </span>
              <span className="hidden max-w-32 truncate text-sm font-medium text-kumo-default md:block">{user.name?.split(" ")[0]}</span>
            </Link>
          </div>
        </header>

        <aside className="fixed bottom-0 left-0 top-16 z-30 hidden w-64 flex-col justify-between gap-6 overflow-y-auto border-r border-kumo-line bg-kumo-base p-4 lg:flex">
          <nav aria-label="My account">
            <Menu />
          </nav>
          {foot}
        </aside>

        {menu && (
          <div role="dialog" aria-modal="true" aria-label="Menu" className="fixed inset-0 z-50 lg:hidden">
            <button type="button" aria-label="Close menu" onClick={() => setMenu(false)} className="absolute inset-0 bg-black/50" />
            <div className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col justify-between gap-6 overflow-y-auto bg-kumo-base p-4">
              <nav aria-label="My account" className="space-y-3">
                <div className="flex items-center justify-between">
                  <p className="px-3 text-sm font-semibold text-kumo-default">My account</p>
                  <Button autoFocus variant="ghost" shape="square" icon={<X size={20} />} aria-label="Close menu" onClick={() => setMenu(false)} />
                </div>
                <Menu onPick={() => setMenu(false)} />
              </nav>
              {foot}
            </div>
          </div>
        )}

        <main className="min-w-0 pt-16 lg:pl-64">{children}</main>
      </div>
    </AccountDataProvider>
  );
}
