"use client";

import { AdminPage } from "@/components/admin/page-kit";
import { FavoritesCard } from "@/components/account/favorites-card";
import { useAuth } from "@/app/providers";

export default function AccountSavedShopsPage() {
  const { user } = useAuth();
  return (
    <AdminPage title="Saved shops" description="Shops you tapped the heart on, kept on every device you sign in to.">
      {user && <FavoritesCard userId={user.id} />}
    </AdminPage>
  );
}
