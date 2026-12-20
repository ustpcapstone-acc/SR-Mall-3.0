"use client";

import { useEffect, useState } from "react";
import { useTabParam } from "@/lib/use-tab-param";
import { useRouter } from "next/navigation";
import { AlertTriangle, Bell, Heart, Loader2, Lock, LogOut, Trash2, User } from "lucide-react";
import { useAuth } from "@/app/providers";
import {
  SaveBar,
  SecondaryButton,
  SettingsCard,
  SettingsShell,
  type SettingsTab,
} from "@/components/settings/settings-ui";
import { DeleteAccountCard, NotificationsCard, PasswordCard } from "@/components/settings/settings-cards";
import { FavoritesCard } from "@/components/account/favorites-card";
import { ProfileCard } from "@/components/settings/profile-card";
import { useMyAccount } from "@/components/settings/use-my-account";

type Tab = "profile" | "password" | "notifications" | "favorites" | "account";

const TABS: SettingsTab<Tab>[] = [
  { key: "profile", label: "Profile", icon: User },
  { key: "password", label: "Password", icon: Lock },
  { key: "notifications", label: "Notifications", icon: Bell },
  { key: "favorites", label: "Favourites", icon: Heart },
  { key: "account", label: "Account", icon: Trash2 },
];

/**
 * Profile, password, notifications and account. Inside the customer dashboard
 * the favourite shops have their own page, so that tab is left out.
 */
export function AccountSettings({ inDashboard = false }: { inDashboard?: boolean }) {
  const tabs = inDashboard ? TABS.filter((t) => t.key !== "favorites") : TABS;
  const router = useRouter();
  const { isAuthenticated, logout } = useAuth();
  const me = useMyAccount();
  const [tab, setTab] = useState<Tab>("profile");
  useTabParam(tabs, setTab);

  useEffect(() => {
    if (!isAuthenticated) router.push("/");
  }, [isAuthenticated, router]);

  if (!isAuthenticated) return null;

  return me.error ? (
    <div className="py-20 text-center space-y-3">
      <AlertTriangle className="mx-auto text-primary" size={28} />
      <p className="font-bold text-kumo-default">{me.error}</p>
      <SecondaryButton onClick={() => me.reload()}>Try again</SecondaryButton>
    </div>
  ) : !me.account || !me.form ? (
    <div className="py-24 flex justify-center">
      <Loader2 className="animate-spin text-primary" size={28} />
    </div>
  ) : (
    <SettingsShell
      eyebrow="My account"
      title={inDashboard ? "Account" : "My"}
      accent={inDashboard ? "settings" : "Profile."}
      subtitle={inDashboard ? "Your details, password and notifications." : "Your details, password, notifications and favourite shops."}
      tabs={tabs}
      active={tab}
      onTab={setTab}
    >
      {tab === "profile" && (
        <>
          <ProfileCard me={me} />
          <SaveBar dirty={me.dirty} saving={me.saving} blocked={me.problem} onSave={me.save} onDiscard={me.discard} />
        </>
      )}

      {tab === "password" && <PasswordCard userId={me.account.id} email={me.account.email} hasPassword={me.account.hasPassword} />}

      {tab === "notifications" && <NotificationsCard userId={me.account.id} role="CUSTOMER" />}

      {tab === "favorites" && <FavoritesCard userId={me.account.id} />}

      {tab === "account" && (
        <>
          <SettingsCard title="Sign out" subtitle="End your session on this device." icon={LogOut}>
            <SecondaryButton
              type="button"
              onClick={() => {
                logout();
                router.push("/");
              }}
            >
              <LogOut size={14} /> Sign out
            </SecondaryButton>
          </SettingsCard>
          <DeleteAccountCard
            userId={me.account.id}
            hasPassword={me.account.hasPassword}
            onDeleted={() => {
              logout();
              router.push("/");
            }}
          />
        </>
      )}
    </SettingsShell>
  );
}
