"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Heart, Loader2, Store, X } from "lucide-react";
import { loadStorefronts } from "@/lib/shared-request";
import { SettingsCard } from "@/components/settings/settings-ui";
import { FAVORITES_EVENT, readLocalFavorites, setFavorite, syncFavorites } from "@/lib/favorites";

type Shop = { id: string; shop_name: string; unit_id: string; logo_url: string | null; category?: string };

/** The signed-in person's favourite shops. */
export function FavoritesCard({ userId }: { userId: string }) {
  const [shops, setShops] = useState<Shop[] | null>(null);
  const [ids, setIds] = useState<string[]>(() => readLocalFavorites());

  useEffect(() => {
    let cancelled = false;
    Promise.all([syncFavorites(userId), loadStorefronts()]).then(([favIds, res]) => {
      if (cancelled) return;
      setIds(favIds);
      setShops(res.success && res.data ? (res.data as Shop[]) : []);
    });
    const refresh = () => setIds(readLocalFavorites());
    window.addEventListener(FAVORITES_EVENT, refresh);
    return () => {
      cancelled = true;
      window.removeEventListener(FAVORITES_EVENT, refresh);
    };
  }, [userId]);

  const favorites = (shops || []).filter((s) => ids.includes(s.id));

  return (
    <SettingsCard title="Favourite shops" subtitle="Saved to your account, so they follow you on every device." icon={Heart}>
      {!shops ? (
        <div className="py-10 flex justify-center">
          <Loader2 className="animate-spin text-primary" size={24} />
        </div>
      ) : favorites.length === 0 ? (
        <div className="py-10 text-center space-y-3">
          <Heart className="mx-auto text-kumo-subtle" size={32} />
          <p className="text-sm text-kumo-subtle">No favourites yet. Tap the heart on any shop to save it here.</p>
          <Link href="/tenant-directory" className="inline-flex text-xs font-semibold text-primary hover:underline">
            Browse the mall directory →
          </Link>
        </div>
      ) : (
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {favorites.map((s) => (
            <li key={s.id} className="flex items-center gap-3 p-3 rounded-2xl border border-kumo-line">
              <Link href={`/shop/${s.id}`} className="flex items-center gap-3 flex-1 min-w-0 group">
                <span className="w-12 h-12 rounded-xl bg-primary/10 text-primary overflow-hidden flex items-center justify-center font-semibold shrink-0">
                  {s.logo_url ? <img src={s.logo_url} alt="" className="w-full h-full object-cover" /> : <Store size={18} />}
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-bold text-kumo-default truncate group-hover:text-primary">{s.shop_name}</span>
                  <span className="block text-xs text-kumo-subtle truncate">
                    {s.category || "Shop"} · {s.unit_id}
                  </span>
                </span>
              </Link>
              <button
                type="button"
                onClick={async () => {
                  if (!(await setFavorite(s.id, false, userId))) toast.error("Couldn't remove the favourite");
                }}
                aria-label={`Remove ${s.shop_name} from favourites`}
                className="p-2 rounded-lg text-kumo-subtle hover:text-red-600 hover:bg-red-500/10"
              >
                <X size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </SettingsCard>
  );
}
