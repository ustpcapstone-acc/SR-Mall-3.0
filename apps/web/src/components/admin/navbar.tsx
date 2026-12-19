"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useAuth } from "@/app/providers";
import { useRouter } from "next/navigation";
import { DashboardThemeToggle } from "../theme-toggle";
import { AdvanceSimulatorButton } from "./advance-simulator";
import { SystemTimeButton } from "@/components/system-clock";
import NotificationDropdown from "../notification-dropdown";
import { ChevronDown, LogOut, Menu, Search, User } from "lucide-react";
import { useMyStaffAccess } from "@/lib/use-staff-access";

export const AdminNavbar = ({ onMenuClick }: { onMenuClick?: () => void }) => {
  const { logout, user } = useAuth();
  const access = useMyStaffAccess();
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const router = useRouter();

  const handleLogout = () => {
    logout();
    router.push("/staff-portal");
  };

  return (
    <nav className="fixed top-0 left-0 right-0 z-50 glass border-b border-slate-100 dark:border-slate-800 bg-white/80 dark:bg-[#161b26]/90 backdrop-blur-md">
      <div className="px-3 sm:px-8 h-16 sm:h-20 flex items-center justify-between gap-2">
        {/* Left: menu button (phones) and brand */}
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-8">
          {onMenuClick && (
            <button
              type="button"
              onClick={onMenuClick}
              aria-label="Open menu"
              className="lg:hidden -ml-1 rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-charcoal dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-white"
            >
              <Menu size={22} />
            </button>
          )}
          <div className="flex min-w-0 items-center gap-2">
            <div className="w-9 h-9 sm:w-10 sm:h-10 shrink-0 bg-primary rounded-lg flex items-center justify-center">
              <span className="text-white font-bold text-xl">S</span>
            </div>
            <div className="hidden min-[400px]:block">
              <h1 className="text-charcoal dark:text-white font-semibold text-lg tracking-tight leading-none">
                SR-MANAGE
              </h1>
              <span className="text-xs text-primary font-bold">
                Admin Control
              </span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-4">
          <SystemTimeButton />
          <AdvanceSimulatorButton />
          <DashboardThemeToggle />
          <NotificationDropdown />

          <div className="hidden sm:block h-6 w-px bg-white/10 mx-2"></div>

          <div className="relative">
            <button
              onClick={() => setIsProfileOpen(!isProfileOpen)}
              aria-label="Your account"
              aria-expanded={isProfileOpen}
              className="flex items-center gap-3 px-3 py-1.5 bg-slate-50 dark:bg-zinc-800 rounded-full border border-slate-100 dark:border-white/5 transition-all hover:shadow-lg"
            >
              <div className="w-8 h-8 rounded-full bg-primary text-white flex items-center justify-center font-bold text-sm shadow-inner overflow-hidden border border-slate-100 dark:border-white/5">
                {user?.avatarUrl ? (
                  <img src={user.avatarUrl} alt="Avatar" className="w-full h-full object-cover" />
                ) : (
                  user?.name ? user.name.substring(0, 2).toUpperCase() : "AD"
                )}
              </div>
              <div className="flex flex-col items-start leading-none hidden md:flex">
                <span className="text-xs font-bold text-charcoal dark:text-white">
                  {user?.name || "Admin Module"}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-medium tracking-tight">
                  {access?.isSuperuser ? "Super Administrator" : "Mall staff"}
                </span>
              </div>
              <ChevronDown
                size={14}
                className={`text-slate-400 transition-transform ${isProfileOpen ? "rotate-180" : ""}`}
              />
            </button>

            {isProfileOpen && (
              <div className="absolute top-full right-0 mt-4 w-56 bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl border border-slate-100 dark:border-white/5 py-3 animate-fade-in-up">
                <div className="px-5 py-2 border-b border-slate-50 dark:border-white/5 mb-2">
                  <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                    Account Overview
                  </p>
                </div>
                <Link
                  href="/admindashboard/profile-settings"
                  onClick={() => setIsProfileOpen(false)}
                  className="w-full flex items-center gap-3 px-5 py-3 text-sm font-medium hover:bg-slate-50 dark:hover:bg-white/5 transition-colors text-charcoal dark:text-slate-300"
                >
                  <User size={16} /> Profile Settings
                </Link>
                <Link
                  href="/"
                  className="w-full flex items-center gap-3 px-5 py-3 text-sm font-medium hover:bg-slate-50 dark:hover:bg-white/5 transition-colors text-charcoal dark:text-slate-300"
                >
                  <Search size={16} /> Public View
                </Link>
                <button
                  onClick={handleLogout}
                  className="w-full flex items-center gap-3 px-5 py-3 text-sm font-bold text-primary hover:bg-primary/5 transition-colors mt-2"
                >
                  <LogOut size={16} /> Sign Out
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </nav>
  );
};
