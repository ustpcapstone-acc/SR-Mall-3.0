"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Navbar } from "@/components/navbar";
import { Footer } from "@/components/footer";
import { AccountSettings } from "@/components/account/account-settings";
import { useAuth } from "@/app/providers";
import { accountTypeOf } from "@/lib/session";

/** Customers have this in their dashboard; other accounts see it here on the public site. */
export default function ProfilePage() {
  const router = useRouter();
  const { user } = useAuth();
  const isCustomer = !!user?.role && accountTypeOf(user.role) === "CUSTOMER";

  useEffect(() => {
    if (!isCustomer) return;
    const { search } = window.location;
    router.replace(new URLSearchParams(search).get("tab") === "favorites" ? "/account/saved-shops" : `/account/settings${search}`);
  }, [isCustomer, router]);

  return (
    <div className="min-h-screen bg-kumo-recessed selection:bg-primary selection:text-white">
      <Navbar />
      <main className="pt-28 sm:pt-32 pb-20 px-4">
        <div className="max-w-6xl mx-auto">{!isCustomer && <AccountSettings />}</div>
      </main>
      <Footer />
    </div>
  );
}
