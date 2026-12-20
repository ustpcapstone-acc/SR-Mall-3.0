"use client";

import Link from "next/link";
import { Button } from "@cloudflare/kumo";
import { AdminPage } from "@/components/admin/page-kit";
import { useAccountData } from "@/components/account/account-data";
import { MyOrders } from "@/components/account/my-orders";

export default function AccountOrdersPage() {
  const { reload } = useAccountData();
  return (
    <AdminPage
      title="Orders"
      description="What you reserved or bought from the shops, and where each order stands."
      actions={
        <Link href="/products">
          <Button variant="primary">Browse products</Button>
        </Link>
      }
    >
      <MyOrders onChanged={reload} />
    </AdminPage>
  );
}
