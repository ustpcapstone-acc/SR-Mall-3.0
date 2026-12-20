"use client";

import { Button } from "@cloudflare/kumo";
import { AdminPage, EmptyNote, Panel } from "@/components/admin/page-kit";
import { WithAccount, useAccountData } from "@/components/account/account-data";
import { ChatRows } from "@/components/account/rows";

export default function AccountMessagesPage() {
  const { openChat } = useAccountData();
  return (
    <AdminPage
      title="Messages"
      description="Your conversations with the shops and the mall office."
      actions={
        <Button variant="primary" onClick={() => openChat("admin")}>
          Message the mall office
        </Button>
      }
    >
      <WithAccount>
        {({ chats }) => (
          <Panel flush>
            {chats.length ? (
              <ChatRows chats={chats} onOpen={openChat} />
            ) : (
              <EmptyNote title="No conversations yet">Ask a shop about a product from its page, or message the mall office.</EmptyNote>
            )}
          </Panel>
        )}
      </WithAccount>
    </AdminPage>
  );
}
