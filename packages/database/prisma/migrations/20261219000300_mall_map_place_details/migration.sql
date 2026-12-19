-- Mall Map: a photo, opening hours, a phone number and search words per place.
ALTER TABLE "MallMapPlace" ADD COLUMN IF NOT EXISTS "photoUrl" TEXT;
ALTER TABLE "MallMapPlace" ADD COLUMN IF NOT EXISTS "hours" TEXT;
ALTER TABLE "MallMapPlace" ADD COLUMN IF NOT EXISTS "phone" TEXT;
ALTER TABLE "MallMapPlace" ADD COLUMN IF NOT EXISTS "keywords" TEXT;
