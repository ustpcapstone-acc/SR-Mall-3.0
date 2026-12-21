import "server-only";
import { Prisma, prisma } from "@srmall/database";

/** Incoming tenants: they have a tenant account but the mall office has not verified it yet. */
export const INCOMING_TENANT = { status: "PENDING", user: { role: "TENANT" } } satisfies Prisma.TenantWhereInput;

/**
 * Gives every incoming tenant (or just one) each document on the admin's list
 * (Admin > Documents) they don't have yet. Called wherever the list is read, so
 * it works however the account was made. Verified tenants are never asked.
 */
export async function askIncomingTenants(tenantId?: string) {
  await prisma.$executeRaw`
    INSERT INTO "RequiredDocumentTenant" ("id", "documentId", "tenantId")
    SELECT gen_random_uuid()::text, d."id", t."id"
      FROM "RequiredDocument" d
     CROSS JOIN "Tenant" t
      JOIN "User" u ON u."id" = t."userId"
     WHERE t."status" = 'PENDING' AND u."role" = 'TENANT'
       AND (${tenantId ?? null}::text IS NULL OR t."id" = ${tenantId ?? null}::text)
       AND NOT EXISTS (
         SELECT 1 FROM "RequiredDocumentTenant" r WHERE r."documentId" = d."id" AND r."tenantId" = t."id"
       )
    ON CONFLICT DO NOTHING`;
}
