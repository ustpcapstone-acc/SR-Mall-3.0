"use client";

import { TenantApplications } from "@/components/admin/tenant-applications";

/** Customers who filled in Become a Tenant, waiting to be accepted. */
export default function TenantApplicationsPage() {
  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6 sm:p-8">
      <TenantApplications />
    </div>
  );
}
