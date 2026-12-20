"use client";

import Link from "next/link";
import { Button } from "@cloudflare/kumo";
import { AdminPage, EmptyNote, Panel } from "@/components/admin/page-kit";
import { WithAccount } from "@/components/account/account-data";
import { BookingRows } from "@/components/account/rows";

export default function AccountBookingsPage() {
  return (
    <AdminPage
      title="Bookings"
      description="Events you asked to hold at SR Mall, and the mall office's answer."
      actions={
        <Link href="/#event-inquiry">
          <Button variant="primary">Book an event</Button>
        </Link>
      }
    >
      <WithAccount>
        {({ bookings }) => {
          const upcoming = bookings.filter((b) => b.upcoming).reverse();
          const past = bookings.filter((b) => !b.upcoming);
          return (
            <>
              <Panel flush title="Upcoming">
                {upcoming.length ? <BookingRows bookings={upcoming} /> : <EmptyNote title="No upcoming bookings" />}
              </Panel>
              {past.length > 0 && (
                <Panel flush title="Past">
                  <BookingRows bookings={past} />
                </Panel>
              )}
            </>
          );
        }}
      </WithAccount>
    </AdminPage>
  );
}
