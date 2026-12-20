"use client";

/** What the customer dashboard pages share: the account's data and the chat window. */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { Banner, Button, Loader } from "@cloudflare/kumo";
import { ChatBox } from "@/components/chat-box";
import { useAuth } from "@/app/providers";
import { getCustomerDashboardAction, type CustomerDashboard } from "@/app/actions/customer";
import { useServerData } from "@/lib/use-server-page";

type Shared = {
  data: CustomerDashboard | null;
  error: string | null;
  reload: () => void;
  /** Opens the chat: the mall office, one shop by name, or the list. */
  openChat: (recipient: "admin" | "shop" | null, shop?: string | null) => void;
};

const Ctx = createContext<Shared | null>(null);

export function useAccountData() {
  const value = useContext(Ctx);
  if (!value) throw new Error("useAccountData must be used inside the account pages");
  return value;
}

export function AccountDataProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuth();
  const { data, error, reload } = useServerData(null, getCustomerDashboardAction, null, { live: true });
  const [chat, setChat] = useState<{ recipient: "admin" | "shop" | null; shop: string | null; n: number } | null>(null);
  const openChat = useCallback<Shared["openChat"]>(
    (recipient, shop = null) => setChat((c) => ({ recipient, shop, n: (c?.n ?? 0) + 1 })),
    [],
  );
  const value = useMemo(() => ({ data, error, reload, openChat }), [data, error, reload, openChat]);

  return (
    <Ctx.Provider value={value}>
      {children}
      {chat && (
        <ChatBox
          key={chat.n}
          isOpen
          onClose={() => {
            setChat(null);
            reload();
          }}
          isAuthenticated={isAuthenticated}
          initialRecipient={chat.recipient}
          initialShopName={chat.shop}
        />
      )}
    </Ctx.Provider>
  );
}

/** Waits for the shared data, and says so when it can't be loaded. */
export function WithAccount({ children }: { children: (data: CustomerDashboard) => ReactNode }) {
  const { data, error, reload } = useAccountData();
  if (data) return <>{children(data)}</>;
  if (error) return <LoadError error={error} onRetry={reload} />;
  return <Waiting />;
}

export function Waiting() {
  return (
    <div className="flex justify-center py-24">
      <Loader />
    </div>
  );
}

export function LoadError({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div role="alert" className="space-y-3">
      <Banner variant="error" description={error} />
      <Button size="sm" variant="secondary" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
