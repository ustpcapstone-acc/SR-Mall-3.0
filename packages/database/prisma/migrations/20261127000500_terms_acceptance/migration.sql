-- Who agreed to the Terms and Conditions, when, and the wording they saw.
-- Additive only. The app only ever adds rows. There is no link to User on
-- purpose: the proof stays even after an account is deleted.
CREATE TABLE IF NOT EXISTS "TermsAcceptance" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "userName" TEXT,
  "userEmail" TEXT,
  -- RESERVATION or REGISTRATION
  "context" TEXT NOT NULL,
  "unitId" TEXT,
  "terms" JSONB NOT NULL,
  "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TermsAcceptance_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "TermsAcceptance_userId_acceptedAt_idx" ON "TermsAcceptance" ("userId", "acceptedAt");

-- Only the app's own database connection may touch it.
ALTER TABLE "TermsAcceptance" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "TermsAcceptance" FROM anon, authenticated;
