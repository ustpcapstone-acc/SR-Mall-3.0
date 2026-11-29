-- Lease contracts: the agreement between SR Mall and a tenant for one space,
-- signed on paper with the signed copy uploaded. Additive only: no existing
-- table or row is changed.
CREATE TABLE IF NOT EXISTS "Contract" (
  "id" TEXT NOT NULL,
  "contractNumber" TEXT NOT NULL,
  "leaseId" TEXT NOT NULL,
  "unitId" TEXT NOT NULL,
  -- The first day covered, and the day after the last one.
  "startDate" TIMESTAMP(3) NOT NULL,
  "endDate" TIMESTAMP(3) NOT NULL,
  "months" INTEGER NOT NULL,
  "monthlyRent" DOUBLE PRECISION NOT NULL,
  "deposit" DOUBLE PRECISION NOT NULL DEFAULT 0,
  -- The parties and the wording as they read when the contract was made.
  "details" JSONB NOT NULL,
  "signedFileUrl" TEXT,
  "signedFileKey" TEXT,
  "signedOn" TIMESTAMP(3),
  "uploadedByName" TEXT,
  "cancelledAt" TIMESTAMP(3),
  "cancelReason" TEXT,
  -- Which "ending soon" reminders were already sent.
  "noticesSent" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "createdByName" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Contract_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Contract_leaseId_fkey" FOREIGN KEY ("leaseId") REFERENCES "Lease"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "Contract_contractNumber_key" ON "Contract" ("contractNumber");
CREATE INDEX IF NOT EXISTS "Contract_leaseId_idx" ON "Contract" ("leaseId");
CREATE INDEX IF NOT EXISTS "Contract_endDate_idx" ON "Contract" ("endDate");

-- Only the app's own database connection may touch it.
ALTER TABLE "Contract" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "Contract" FROM anon, authenticated;
