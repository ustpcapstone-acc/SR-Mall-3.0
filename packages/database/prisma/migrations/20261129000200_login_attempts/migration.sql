-- Recent sign-in tries, used to pause repeated wrong passwords. Rows older than
-- a day are removed by the app. Additive only: no existing table is changed.
CREATE TABLE IF NOT EXISTS "LoginAttempt" (
  "id" TEXT NOT NULL,
  -- The email typed; empty for tries that name no account (Google).
  "email" TEXT,
  -- The visitor's network address, when the host reports it.
  "address" TEXT,
  -- PASSWORD counts against the email too; OTHER only against the address.
  "kind" TEXT NOT NULL DEFAULT 'PASSWORD',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
  CONSTRAINT "LoginAttempt_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "LoginAttempt_email_createdAt_idx" ON "LoginAttempt" ("email", "createdAt");
CREATE INDEX IF NOT EXISTS "LoginAttempt_address_createdAt_idx" ON "LoginAttempt" ("address", "createdAt");
CREATE INDEX IF NOT EXISTS "LoginAttempt_createdAt_idx" ON "LoginAttempt" ("createdAt");

-- Only the app's own database connection may touch it.
ALTER TABLE "LoginAttempt" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "LoginAttempt" FROM anon, authenticated;
