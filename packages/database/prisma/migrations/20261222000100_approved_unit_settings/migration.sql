-- Settings on Admin > Documents: what customers bring to the mall office, how
-- many days they have to become a tenant, and which example documents the office
-- deleted. One new table with one row; until it exists the list follows the
-- required documents and there is no
-- time limit. Nothing existing changes.
CREATE TABLE IF NOT EXISTS "ApprovedUnitSettings" (
  "id" TEXT NOT NULL DEFAULT 'singleton',
  "days" INTEGER,
  "daysSince" TIMESTAMP(3),
  "bring" JSONB,
  "deletedExamples" JSONB,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ApprovedUnitSettings_pkey" PRIMARY KEY ("id")
);

-- The app reads it through the server only. Row security keeps the public
-- Supabase key from reaching it.
ALTER TABLE "ApprovedUnitSettings" ENABLE ROW LEVEL SECURITY;
