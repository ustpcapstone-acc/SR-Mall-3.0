"use client";

import { useState } from "react";
import { AdminNavbar } from "@/components/admin/navbar";
import { AdminSidebar } from "@/components/admin/sidebar";

/** The staff portal frame: top bar, menu and page. On phones the menu slides in from a button. */
export function AdminShell({ children }: { children: React.ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <>
      <AdminNavbar onMenuClick={() => setMenuOpen(true)} />
      <AdminSidebar isMobileOpen={menuOpen} onMobileClose={() => setMenuOpen(false)} />
      <main className="flex min-h-screen min-w-0 flex-1 flex-col pt-16 sm:pt-20 lg:ml-72 lg:w-[calc(100%-18rem)]">
        <div className="flex-1 overflow-x-clip">{children}</div>
      </main>
    </>
  );
}
