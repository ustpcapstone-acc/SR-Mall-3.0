-- Bookings > Office visits: which customers with an approved unit came to the
-- mall office, and which documents they handed in. One new table, one row for
-- each approved reservation; until it exists nobody has visited. Nothing
-- existing changes.
CREATE TABLE IF NOT EXISTS "OfficeVisit" (
  "reservationId" TEXT NOT NULL,
  "checklist" JSONB NOT NULL DEFAULT '[]',
  "note" TEXT,
  "visitedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "restartAt" TIMESTAMP(3),
  "recordedById" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OfficeVisit_pkey" PRIMARY KEY ("reservationId"),
  CONSTRAINT "OfficeVisit_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "SpaceReservation"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- The app reads it through the server only. Row security keeps the public
-- Supabase key from reaching it.
ALTER TABLE "OfficeVisit" ENABLE ROW LEVEL SECURITY;
