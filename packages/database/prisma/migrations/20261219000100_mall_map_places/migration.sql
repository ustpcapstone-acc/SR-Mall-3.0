-- Mall Map: admin changes to the places on the traced floor plan. A new table
-- only; nothing existing changes. One row per place the office has edited.
CREATE TABLE IF NOT EXISTS "MallMapPlace" (
  "id" TEXT NOT NULL,
  "name" TEXT,
  "category" TEXT,
  "description" TEXT,
  "unitId" TEXT,
  "hidden" BOOLEAN NOT NULL DEFAULT false,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "updatedById" TEXT,
  CONSTRAINT "MallMapPlace_pkey" PRIMARY KEY ("id")
);
