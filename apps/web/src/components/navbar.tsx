"use client";

import { optimizedImage } from "@/lib/media";
import React, { useState, useEffect, useLayoutEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Search,
  User,
  Menu,
  LogOut,
  Store,
  ChevronDown,
  X,
  Heart,
  ShoppingBag,
  LayoutDashboard,
} from "lucide-react";
import { loadStorefronts } from "@/lib/shared-request";
import { getPublicViewConfigAction } from "@/app/actions/cms";
import { applyThemeColor, PUBLIC_CONFIG_CACHE_KEY } from "@/lib/theme";
import { syncFavorites } from "@/lib/favorites";
import { DigitalStorefront } from "@/types/storefront";
import { useAuth } from "@/app/providers";
import { LoginModal } from "./login-modal";
import NotificationDropdown from "./notification-dropdown";
import { PublicThemeToggle } from "./theme-toggle";
import clsx from "clsx";

interface NavbarProps {
  config?: {
    logoUrl?: string | null;
    companyName?: string | null;
    [key: string]: any;
  } | null;
}

/** Home page section each nav link scrolls to ("events" falls back to the venue form). */
const SECTION_IDS: Record<string, string[]> = {
  directory: ["directory"],
  availability: ["availability"],
  events: ["events", "event-inquiry"],
  location: ["location"],
};

function findSection(navId: string) {
  for (const id of SECTION_IDS[navId] ?? []) {
    const el = document.getElementById(id);
    if (el) return el;
  }
  return null;
}

/** Glide to a home page section (instant for people who prefer less motion). */
function scrollToSection(el: HTMLElement) {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Sections carry scroll-margin-top for the fixed navbar, so this lands just below it.
  el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
}

/** Each account type's own dashboard (customers: /account). */
function dashboardHref(role?: string) {
  if (role === "ADMIN") return "/admindashboard";
  if (role === "TENANT" || role === "TENANT_STAFF") return "/tenantdashboard";
  return "/account";
}

export const Navbar = ({ config: propConfig }: NavbarProps = {}) => {
  const [config, setConfig] = useState<any>(propConfig || null);

  // Every public page gets the CMS logo, name and theme colour: from the
  // page's prop, else the session cache, else a fetch (then cached).
  useEffect(() => {
    if (propConfig) {
      setConfig(propConfig);
      return;
    }
    let cached: any = null;
    try {
      cached = JSON.parse(sessionStorage.getItem(PUBLIC_CONFIG_CACHE_KEY) || "null");
    } catch {
      cached = null;
    }
    if (cached) {
      setConfig(cached);
      return;
    }
    let cancelled = false;
    getPublicViewConfigAction()
      .then((data) => {
        if (cancelled || !data) return;
        setConfig(data);
        try {
          sessionStorage.setItem(PUBLIC_CONFIG_CACHE_KEY, JSON.stringify(data));
        } catch {
          /* storage unavailable */
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [propConfig]);

  useEffect(() => {
    applyThemeColor(config?.themeColor);
  }, [config?.themeColor]);
  const pathname = usePathname();
  const { isAuthenticated, user, logout } = useAuth();
  const [activeNav, setActiveNav] = useState<string>("");
  // Sliding underline under the active desktop link.
  const linkRefs = useRef<Record<string, HTMLAnchorElement | null>>({});
  // While a link click is gliding the page, the scroll highlight waits.
  // `target` is the section being glided to (null for the top of the page).
  const glideLock = useRef<{ target: HTMLElement | null; timer: number } | null>(null);
  const [underline, setUnderline] = useState<{ left: number; width: number } | null>(null);
  const [isLoginOpen, setIsLoginOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  // While the phone menu is open the page behind it stays put.
  useEffect(() => {
    if (!isMobileMenuOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [isMobileMenuOpen]);
  const [favoriteIds, setFavoriteIds] = useState<string[]>([]);
  const [allShops, setAllShops] = useState<DigitalStorefront[]>([]);

  // The full menu needs a wide screen, wider still beside the signed-in buttons.
  // Below that the menu button opens the same links.
  const wideMenuOnly = isAuthenticated;

  const navItems = [
    { id: "home", label: "Home", href: "/" },
    { id: "directory", label: "Mall Directory", href: "/#directory" },
    { id: "availability", label: "Available Spaces", href: "/#availability" },
    { id: "events", label: "What's On", href: "/#events" },
    { id: "location", label: "Location", href: "/#location" },
    { id: "products", label: "Products", href: "/products" },
  ];

  useEffect(() => {
    if (typeof window !== "undefined") {
      const hash = window.location.hash;
      if (hash === "#directory") setActiveNav("directory");
      else if (hash === "#availability") setActiveNav("availability");
      else if (hash === "#events" || hash === "#event-inquiry") setActiveNav("events");
      else if (hash === "#location") setActiveNav("location");
      else if (pathname === "/products") setActiveNav("products");
      else if (!hash) setActiveNav(pathname === "/" ? "home" : "");
    }
  }, [pathname]);

  // On the home page, section links glide to their section instead of jumping.
  /**
   * Hold the clicked link's highlight until the page arrives. The scroll
   * handler releases it once the target is reached; the user scrolling by
   * hand releases it at once; a 4s fallback covers a glide that never ends.
   */
  const lockHighlight = (target: HTMLElement | null) => {
    if (glideLock.current) window.clearTimeout(glideLock.current.timer);
    glideLock.current = { target, timer: window.setTimeout(() => (glideLock.current = null), 4000) };
  };

  const onSectionLink = (e: React.MouseEvent, id: string, afterClose?: boolean) => {
    if (pathname !== "/") return; // other pages: normal navigation
    if (id === "home") {
      // Already home: glide back to the top.
      e.preventDefault();
      setActiveNav("home");
      lockHighlight(null);
      window.history.pushState(null, "", "/");
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const toTop = () => window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
      if (afterClose) window.setTimeout(toTop, 250);
      else toTop();
      return;
    }
    if (!SECTION_IDS[id]) return;
    const el = findSection(id);
    if (!el) return;
    e.preventDefault();
    setActiveNav(id);
    lockHighlight(el);
    window.history.pushState(null, "", `#${el.id}`);
    // Let the mobile menu close first so the page can scroll.
    if (afterClose) window.setTimeout(() => scrollToSection(el), 250);
    else scrollToSection(el);
  };

  // While scrolling the home page, highlight the section under a line 40% down
  // the screen. Sections are looked up on every pass because some load late.
  useEffect(() => {
    if (pathname !== "/") return;
    let frame = 0;
    const pick = () => {
      frame = 0;
      // At the very bottom the last sections can't reach the line, so use the bottom of the screen.
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      const line = atBottom ? window.innerHeight - 1 : window.innerHeight * 0.4;
      let best: { navId: string; top: number } | null = null;
      for (const navId of Object.keys(SECTION_IDS)) {
        const el = findSection(navId);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (r.top <= line && r.bottom > 80 && (!best || r.top > best.top)) best = { navId, top: r.top };
      }
      if (best) setActiveNav(best.navId);
      else if (window.scrollY < window.innerHeight * 0.6) setActiveNav("home");
      // Between linked sections (e.g. reviews): highlight nothing rather than
      // leaving the last section's link lit.
      else setActiveNav("");
    };
    const release = () => {
      if (!glideLock.current) return;
      window.clearTimeout(glideLock.current.timer);
      glideLock.current = null;
    };
    // Has the glide reached its section (or the end of the page)?
    const arrived = (target: HTMLElement | null) => {
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      if (!target) return window.scrollY <= 2;
      return atBottom || Math.abs(target.getBoundingClientRect().top - 80) < 24;
    };
    const onScroll = () => {
      const lock = glideLock.current;
      if (lock) {
        // Still gliding to the clicked section: keep its link highlighted.
        if (!arrived(lock.target)) return;
        release();
      }
      pick(); // only five sections to measure, so no need to wait for a frame
    };
    // Scrolling by hand mid-glide hands control back to the highlight.
    const onManual = () => release();
    frame = requestAnimationFrame(pick);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    window.addEventListener("wheel", onManual, { passive: true });
    window.addEventListener("touchstart", onManual, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      window.removeEventListener("wheel", onManual);
      window.removeEventListener("touchstart", onManual);
    };
  }, [pathname]);

  // Move the underline to the active link (and keep it there on resize).
  useLayoutEffect(() => {
    const place = () => {
      const el = activeNav ? linkRefs.current[activeNav] : null;
      setUnderline(el && el.offsetWidth ? { left: el.offsetLeft + 10, width: el.offsetWidth - 20 } : null);
    };
    const frame = requestAnimationFrame(place);
    window.addEventListener("resize", place);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", place);
    };
  }, [activeNav]);

  // Signed in → pull the account's favourites (and merge this browser's).
  useEffect(() => {
    if (user?.id) void syncFavorites(user.id);
  }, [user?.id]);

  const loadFavorites = () => {
    if (typeof window !== "undefined") {
      const saved = JSON.parse(
        localStorage.getItem("sr_mall_favorites") || "[]",
      );
      setFavoriteIds(saved);
    }
  };

  useEffect(() => {
    loadFavorites();
    window.addEventListener("favorites-updated", loadFavorites);
    return () => window.removeEventListener("favorites-updated", loadFavorites);
  }, []);

  // The shop list is only needed to show favourites, so it is fetched only
  // when there are some (and shared with the page through loadStorefronts).
  const hasFavorites = favoriteIds.length > 0;
  useEffect(() => {
    if (!hasFavorites) return;
    let cancelled = false;
    void loadStorefronts().then((res) => {
      if (!cancelled && res.success && res.data) setAllShops(res.data);
    });
    return () => {
      cancelled = true;
    };
  }, [hasFavorites]);

  const favoriteShops = allShops.filter((s) => favoriteIds.includes(s.id));

  return (
    <>
      <nav
        className={clsx(
          "fixed",
          "top-0",
          "left-0",
          "right-0",
          "z-50",
          "glass",
          "bg-white/70",
          "dark:bg-black/70",
          "border-b",
          "border-kumo-line",
          "",
        )}
      >
        <div
          className={clsx(
            "w-full",
            "max-w-[1750px]",
            "mx-auto",
            "px-4",
            "sm:px-6",
            "lg:px-8",
            "h-20",
            "flex",
            "items-center",
            "justify-between",
            "gap-3",
            "xl:gap-6",
          )}
        >
          {/* Left: Logo */}
          <Link
            href="/"
            className="flex items-center gap-2 sm:gap-3 group shrink-0"
          >
            <div className="relative w-9 h-9 sm:w-11 sm:h-11 bg-white rounded-lg sm:rounded-xl overflow-hidden shadow-md border-2 border-primary/10 group-hover:border-primary/40 transition-all duration-500 flex items-center justify-center">
              <img
                src={optimizedImage(config?.logoUrl || "/images/srmall-logo/sr_logo2.jpg", 240)}
                alt={config?.companyName || "SR Logo"}
                className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-700"
              />
            </div>
            <div className="flex flex-col">
              <span className="font-display text-base sm:text-xl font-semibold tracking-tight text-kumo-default leading-none">
                {config?.companyName || "SR Mall"}
              </span>
            </div>
          </Link>

          {/* Center: Nav links - hidden on tablet/mobile */}
          <div
            className={clsx(
              "relative",
              "hidden",
              wideMenuOnly ? "xl:flex" : "lg:flex",
              "items-center",
              "justify-center",
              "gap-1",
              "xl:gap-3",
              "2xl:gap-6",
            )}
          >
            {navItems.map((item) => {
              const isActive = activeNav === item.id;
              return (
                <Link
                  key={item.id}
                  ref={(el) => {
                    linkRefs.current[item.id] = el;
                  }}
                  href={item.href}
                  onClick={(e) => {
                    setActiveNav(item.id);
                    onSectionLink(e, item.id);
                  }}
                  className={clsx(
                    "relative py-1.5 px-2.5 xl:px-3 text-sm font-medium transition-colors whitespace-nowrap rounded-lg",
                    isActive
                      ? "text-primary"
                      : "text-kumo-subtle hover:text-kumo-default",
                  )}
                >
                  {item.label}
                </Link>
              );
            })}
            {/* One underline that slides to the active link. */}
            <span
              aria-hidden
              className="pointer-events-none absolute -bottom-0.5 h-0.5 rounded-full bg-primary transition-[left,width,opacity] duration-300 ease-out"
              style={{ left: underline?.left ?? 0, width: underline?.width ?? 0, opacity: underline ? 1 : 0 }}
            />
          </div>

          {/* Right: Actions */}
          <div className={clsx("flex items-center gap-2 sm:gap-3 shrink-0")}>
            {/* Signed in, the account buttons need the room (the hours are in the footer). */}
            {!isAuthenticated && (
              <p className="hidden 2xl:block text-sm text-kumo-subtle whitespace-nowrap">
                Open daily, {config?.footerOpeningHours?.trim() || "10 AM to 9 PM"}
              </p>
            )}

            {isAuthenticated ? (
              <div
                className={clsx(
                  "flex",
                  "items-center",
                  "gap-2 sm:gap-3",
                  "relative",
                )}
              >
                <div className="flex items-center gap-2">
                  <PublicThemeToggle />
                </div>
                {user && dashboardHref(user.role) === "/account" && (
                  <Link
                    href="/become-a-tenant"
                    className="hidden 2xl:inline-flex items-center px-5 py-2.5 rounded-xl border border-primary/40 text-primary font-bold text-sm hover:bg-primary/10 transition-colors"
                  >
                    Become a Tenant
                  </Link>
                )}
                {user && (
                  <Link
                    href={dashboardHref(user.role)}
                    className={clsx(
                      "hidden",
                      "sm:flex",
                      "items-center",
                      "gap-2",
                      "px-4",
                      "py-1.5",
                      "bg-white",
                      "text-black",
                      "font-semibold",
                      "text-xs",
                      "rounded-full",
                      "hover:bg-kumo-tint",
                      "transition-colors",
                      "shadow-md",
                      "border",
                      "border-kumo-line",
                    )}
                  >
                    Dashboard
                  </Link>
                )}

                <div className="flex items-center gap-2 sm:gap-3">
                  <NotificationDropdown />

                  <div className="relative">
                    <button
                      suppressHydrationWarning
                      onClick={() => setIsProfileOpen(!isProfileOpen)}
                      className={clsx(
                        "flex",
                        "items-center",
                        "gap-2",
                        "p-1 sm:px-3 sm:py-1.5",
                        "bg-kumo-recessed",
                        "",
                        "rounded-full",
                        "border",
                        "border-kumo-line",
                        "",
                        "transition-all",
                        "hover:shadow-md",
                      )}
                    >
                      <div
                        className={clsx(
                          "w-7 h-7 sm:w-8 sm:h-8",
                          "rounded-full",
                          "bg-primary",
                          "text-white",
                          "flex",
                          "items-center",
                          "justify-center",
                          "font-bold",
                          "text-xs sm:text-sm",
                          "overflow-hidden",
                          "border border-kumo-line",
                        )}
                      >
                        {user?.avatarUrl ? (
                          <img src={optimizedImage(user.avatarUrl, 96)} alt="Avatar" className="w-full h-full object-cover" />
                        ) : (
                          user?.name ? user.name.charAt(0).toUpperCase() : "U"
                        )}
                      </div>
                      <div
                        className={clsx(
                          "hidden sm:flex",
                          "flex-col",
                          "items-start",
                          "leading-none",
                        )}
                      >
                        <span
                          className={clsx(
                            "max-w-24 truncate text-xs sm:text-xs",
                            "font-bold",
                            "text-kumo-default",
                            "",
                          )}
                        >
                          {user?.name?.split(" ")[0]}
                        </span>
                        <span
                          className={clsx(
                            "text-xs sm:text-xs",
                            "text-kumo-subtle",
                            "",
                            "font-medium",
                            "tracking-tight",
                          )}
                        >
                          {user?.role?.toLowerCase()}
                        </span>
                      </div>
                      <ChevronDown
                        size={14}
                        className={`text-kumo-subtle transition-transform ${isProfileOpen ? "rotate-180" : ""}`}
                      />
                    </button>

                    {isProfileOpen && (
                      <div
                        className={clsx(
                          "absolute",
                          "top-full",
                          "right-0",
                          "mt-3",
                          "w-64 sm:w-72",
                          "bg-kumo-base",
                          "",
                          "rounded-2xl sm:rounded-2xl",
                          "shadow-2xl",
                          "border",
                          "border-kumo-line",
                          "",
                          "animate-fade-in-up",
                          "overflow-hidden",
                          "z-60",
                        )}
                      >
                        <div
                          className={clsx(
                            "px-6",
                            "py-4",
                            "border-b",
                            "border-kumo-line",
                            "",
                            "bg-kumo-recessed",
                            "",
                          )}
                        >
                          <p
                            className={clsx(
                              "text-xs",
                              "font-semibold",
                              "text-kumo-subtle",
                            )}
                          >
                            Account Overview
                          </p>
                        </div>

                        <div className="py-2">
                          <Link
                            href="/profile"
                            onClick={() => setIsProfileOpen(false)}
                            className={clsx(
                              "w-full",
                              "flex",
                              "items-center",
                              "gap-3",
                              "px-6",
                              "py-3",
                              "text-xs",
                              "font-bold",
                              "text-kumo-default",
                              "",
                              "hover:bg-kumo-tint",
                              "",
                              "transition-colors",
                            )}
                          >
                            <User size={16} className="text-primary" /> My Profile
                          </Link>
                          {dashboardHref(user?.role) === "/account" && (
                            <Link
                              href="/account"
                              onClick={() => setIsProfileOpen(false)}
                              className="w-full flex items-center gap-3 px-6 py-3 text-xs font-bold text-kumo-default hover:bg-kumo-tint transition-colors"
                            >
                              <LayoutDashboard size={16} className="text-primary" /> My Dashboard
                            </Link>
                          )}
                          {dashboardHref(user?.role) === "/account" && (
                            <Link
                              href="/become-a-tenant"
                              onClick={() => setIsProfileOpen(false)}
                              className="w-full flex items-center gap-3 px-6 py-3 text-xs font-bold text-kumo-default hover:bg-kumo-tint transition-colors"
                            >
                              <Store size={16} className="text-primary" /> Become a Tenant
                            </Link>
                          )}

                        </div>

                        <div className="p-2 border-t border-kumo-line">
                          <button
                            suppressHydrationWarning
                            onClick={() => logout()}
                            className={clsx(
                              "w-full",
                              "flex",
                              "items-center",
                              "gap-3",
                              "px-4",
                              "py-3",
                              "text-xs",
                              "font-semibold",
                              "text-primary",
                              "hover:bg-primary/5",
                              "rounded-xl",
                              "transition-colors",
                            )}
                          >
                            <LogOut size={16} /> Sign Out
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2 sm:gap-4">
                <div className="flex items-center gap-2">
                  <PublicThemeToggle />
                </div>
                <Link
                  href="/become-a-tenant"
                  className="hidden xl:inline-flex items-center px-5 py-2.5 rounded-xl border border-primary/40 text-primary font-bold text-sm hover:bg-primary/10 transition-colors"
                >
                  Become a Tenant
                </Link>
                <button
                  suppressHydrationWarning
                  onClick={() => setIsLoginOpen(true)}
                  aria-label="Sign in"
                  className="flex items-center justify-center w-10 h-10 sm:w-auto sm:px-8 sm:py-2.5 rounded-xl bg-primary text-white font-bold text-sm hover:bg-primary-hover transition-all duration-300 shadow-xl shadow-primary/20 active:scale-95"
                >
                  <User size={18} className="sm:hidden" />
                  <span className="hidden sm:inline">Sign In</span>
                </button>
              </div>
            )}

            <button
              suppressHydrationWarning
              onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
              aria-label={isMobileMenuOpen ? "Close menu" : "Open menu"}
              aria-expanded={isMobileMenuOpen}
              className={clsx(wideMenuOnly ? "xl:hidden" : "lg:hidden", "p-2 text-kumo-default hover:bg-kumo-tint rounded-lg transition-colors")}
            >
              {isMobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
            </button>
          </div>
        </div>
      </nav>

      {/* Mobile Menu Overlay */}
      {isMobileMenuOpen && (
        <div className={clsx("fixed inset-0 top-20 z-[55] bg-kumo-base overflow-y-auto animate-fade-in", wideMenuOnly ? "xl:hidden" : "lg:hidden")}>
          {isAuthenticated && (
            <div className="px-6 py-6 border-b border-kumo-line bg-kumo-recessed">
              <div className="flex items-center gap-4">
                <div className="w-14 h-14 rounded-2xl bg-primary text-white flex items-center justify-center font-bold text-xl overflow-hidden border-2 border-white dark:border-zinc-800 shadow-lg">
                  {user?.avatarUrl ? (
                    <img src={optimizedImage(user.avatarUrl, 96)} alt="Avatar" className="w-full h-full object-cover" />
                  ) : (
                    user?.name ? user.name.charAt(0).toUpperCase() : "U"
                  )}
                </div>
                <div className="flex flex-col">
                  <span className="text-lg font-semibold text-kumo-default leading-tight">
                    {user?.name || user?.email?.split('@')[0]}
                  </span>
                  <span className="text-xs font-bold text-primary mt-0.5">
                    {user?.role} Account
                  </span>
                </div>
              </div>
            </div>
          )}
          <div className="flex flex-col px-4 py-4">
            {navItems.map((link) => {
              const isActive = activeNav === link.id;
              return (
                <Link
                  key={link.id}
                  href={link.href}
                  onClick={(e) => {
                    setActiveNav(link.id);
                    setIsMobileMenuOpen(false);
                    onSectionLink(e, link.id, true);
                  }}
                  className={clsx(
                    "flex items-center justify-between py-4 border-b border-kumo-line text-base transition-colors",
                    isActive
                      ? "text-primary font-semibold"
                      : "text-kumo-default font-bold hover:text-kumo-default",
                  )}
                >
                  <span className="flex items-center gap-2">
                    {isActive && (
                      <span className="w-1.5 h-1.5 rounded-full bg-primary shadow-[0_0_8px_rgba(190,30,45,0.6)]" />
                    )}
                    {link.label}
                  </span>
                  <ChevronDown
                    size={16}
                    className={clsx(
                      "-rotate-90 transition-transform",
                      isActive ? "text-primary" : "text-kumo-subtle",
                    )}
                  />
                </Link>
              );
            })}
            {isAuthenticated && (
              <>
                <Link
                  href="/profile"
                  onClick={() => setIsMobileMenuOpen(false)}
                  className="flex items-center justify-between py-4 border-b border-kumo-line text-base font-bold text-kumo-default hover:text-primary transition-colors"
                >
                  My Profile
                  <User size={16} className="text-primary/60" />
                </Link>

              </>
            )}

            {isAuthenticated && user && (
                <Link
                  href={dashboardHref(user.role)}
                  onClick={() => setIsMobileMenuOpen(false)}
                  className="flex items-center justify-between py-4 border-b border-kumo-line text-base font-bold text-primary"
                >
                  {dashboardHref(user.role) === "/account" ? "My Dashboard" : "Go to Dashboard"}
                  <ChevronDown
                    size={16}
                    className="-rotate-90 text-primary/40"
                  />
                </Link>
              )}

            {isAuthenticated && (
              <button
                onClick={() => {
                  logout();
                  setIsMobileMenuOpen(false);
                }}
                className="flex items-center justify-between w-full py-4 text-base font-bold text-red-500 mt-2"
              >
                Sign Out
                <LogOut size={16} className="text-red-400" />
              </button>
            )}

            {(!isAuthenticated || dashboardHref(user?.role) === "/account") && (
              <Link
                href="/become-a-tenant"
                onClick={() => setIsMobileMenuOpen(false)}
                className="flex items-center justify-between py-4 border-b border-kumo-line text-base font-bold text-primary"
              >
                Become a Tenant
                <ChevronDown size={16} className="-rotate-90 text-primary/40" />
              </Link>
            )}

            {!isAuthenticated && (
              <button
                onClick={() => {
                  setIsLoginOpen(true);
                  setIsMobileMenuOpen(false);
                }}
                className="mt-4 w-full py-4 bg-primary text-white font-semibold text-sm rounded-2xl active:scale-95 shadow-xl shadow-primary/30 transition-all"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      )}

      <LoginModal isOpen={isLoginOpen} onClose={() => setIsLoginOpen(false)} />
    </>
  );
};
