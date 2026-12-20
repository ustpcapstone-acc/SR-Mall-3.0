-- Mall Map: up to 5 photos, a status, and a typed unit number per place.
-- New columns only; nothing existing changes.
ALTER TABLE "MallMapPlace" ADD COLUMN IF NOT EXISTS "photoUrls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "MallMapPlace" ADD COLUMN IF NOT EXISTS "status" TEXT;
ALTER TABLE "MallMapPlace" ADD COLUMN IF NOT EXISTS "unitLabel" TEXT;
