-- Staff invitations: a tenant invites an existing customer account to work in a
-- space, and the account only changes role when the customer accepts.
-- Additive only: no existing table or row is changed.
CREATE TABLE IF NOT EXISTS "StaffInvitation" (
  "id"        TEXT NOT NULL,
  "userId"    TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  -- No links to the tenant, lease or role: an ACCEPTED row must outlive them so
  -- the person can be turned back into a customer.
  "tenantId"  TEXT NOT NULL,
  "leaseId"   TEXT NOT NULL,
  "roleId"    TEXT NOT NULL,
  -- PENDING, ACCEPTED (working now), DECLINED, CANCELLED or ENDED
  "status"    TEXT NOT NULL DEFAULT 'PENDING',
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
  "decidedAt" TIMESTAMP(3),
  CONSTRAINT "StaffInvitation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "StaffInvitation_status_check"
    CHECK ("status" IN ('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED', 'ENDED'))
);

CREATE INDEX IF NOT EXISTS "StaffInvitation_userId_status_idx" ON "StaffInvitation" ("userId", "status");
CREATE INDEX IF NOT EXISTS "StaffInvitation_leaseId_status_idx" ON "StaffInvitation" ("leaseId", "status");
-- One waiting invitation per account and tenant, and one current job per account.
CREATE UNIQUE INDEX IF NOT EXISTS "StaffInvitation_one_waiting_key"
  ON "StaffInvitation" ("userId", "tenantId") WHERE "status" = 'PENDING';
CREATE UNIQUE INDEX IF NOT EXISTS "StaffInvitation_one_job_key"
  ON "StaffInvitation" ("userId") WHERE "status" = 'ACCEPTED';

-- Only the app's own database connection may touch it.
ALTER TABLE "StaffInvitation" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "StaffInvitation" FROM anon, authenticated;

-- One account per email, whatever its capitals. Skipped (with a notice) if two
-- existing accounts differ only by capitals, so nothing is changed or lost.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "User" GROUP BY lower("email") HAVING count(*) > 1) THEN
    RAISE NOTICE 'Emails that differ only by capitals exist: "User_email_lower_key" was not created.';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS "User_email_lower_key" ON "User" (lower("email"));
  END IF;
END $$;
