"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Banner, Button } from "@cloudflare/kumo";
import { ApprovedUnitPanel } from "@/components/approved-unit";
import { AdminPage, EmptyNote, Panel } from "@/components/admin/page-kit";
import { WithAccount, useAccountData } from "@/components/account/account-data";
import { MyOrders } from "@/components/account/my-orders";
import { BookingRows, ChatRows, MORE_LINK, PromoCards } from "@/components/account/rows";
import { StaffInvitations } from "@/components/account/staff-invitations";
import { useAuth } from "@/app/providers";

/** The customer's first page: what needs them now, then the latest of everything. */
export default function AccountOverviewPage() {
  const { login } = useAuth();
  const router = useRouter();
  const { openChat, reload } = useAccountData();

  return (
    <WithAccount>
      {(data) => {
        // Soonest first.
        const upcoming = data.bookings.filter((b) => b.upcoming).reverse();
        return (
          <AdminPage
            title={`Hello, ${data.name}`}
            description="Your orders, bookings and messages at SR Mall."
            actions={
              <Link href="/tenant-directory">
                <Button variant="primary">Browse shops</Button>
              </Link>
            }
          >
            <StaffInvitations
              invitations={data.invitations}
              onDeclined={reload}
              onAccepted={(joined) => {
                login(joined.user.id, joined.user.name, joined.user.email, joined.user.role, joined.user.avatarUrl);
                toast.success(`You joined ${joined.shopName}.`);
                router.replace(joined.redirectTo);
              }}
            />

            <ApprovedUnitPanel />

            {data.application && (
              <Banner
                description={
                  data.application.status === "PENDING" ? (
                    `Your tenant application for ${data.application.shopName} is waiting for review. Your account stays a customer account until it's approved.`
                  ) : (
                    <>
                      Your tenant application for {data.application.shopName} wasn&apos;t approved. The reason is in your
                      notifications.{" "}
                      <Link href="/become-a-tenant" className="font-medium underline">
                        Apply again
                      </Link>
                    </>
                  )
                }
              />
            )}

            <MyOrders limit={4} onChanged={reload} />

            <div className="grid items-start gap-6 xl:grid-cols-2">
              <Panel
                flush
                title="Upcoming bookings"
                actions={
                  <Link href="/account/bookings" className={MORE_LINK}>
                    All bookings
                  </Link>
                }
              >
                {upcoming.length ? (
                  <BookingRows bookings={upcoming.slice(0, 4)} />
                ) : (
                  <EmptyNote title="No upcoming bookings">
                    Planning an event?{" "}
                    <Link href="/#event-inquiry" className="text-kumo-link hover:underline">
                      Ask to book the venue
                    </Link>
                    .
                  </EmptyNote>
                )}
              </Panel>

              <Panel
                flush
                title="Messages"
                actions={
                  <Link href="/account/messages" className={MORE_LINK}>
                    All messages
                  </Link>
                }
              >
                {data.chats.length ? (
                  <ChatRows chats={data.chats.slice(0, 4)} onOpen={openChat} />
                ) : (
                  <EmptyNote title="No conversations yet">Ask a shop about a product, or message the mall office.</EmptyNote>
                )}
              </Panel>
            </div>

            {data.promos.length > 0 && (
              <Panel
                flush
                title="Promotions running now"
                actions={
                  <Link href="/tenant-directory" className={MORE_LINK}>
                    All shops
                  </Link>
                }
              >
                <PromoCards promos={data.promos.slice(0, 6)} />
              </Panel>
            )}
          </AdminPage>
        );
      }}
    </WithAccount>
  );
}
