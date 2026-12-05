-- Pickup date, grace period and refunds for shop orders. Additive only: new
-- columns that are empty or have a default, so no existing row changes meaning.

ALTER TABLE "ShopPaymentSettings"
  -- How many days ahead a shopper may choose to pick up.
  ADD COLUMN IF NOT EXISTS "pickupDays" INTEGER NOT NULL DEFAULT 3,
  -- Days the shop waits after the pickup date.
  ADD COLUMN IF NOT EXISTS "graceDays" INTEGER NOT NULL DEFAULT 2,
  -- Give the down payment back when the item isn't picked up.
  ADD COLUMN IF NOT EXISTS "refundDown" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "ShopOrder"
  -- Philippine calendar day, YYYY-MM-DD.
  ADD COLUMN IF NOT EXISTS "pickupDate" TEXT,
  -- The rules the shopper was shown, kept even if the shop changes them later.
  ADD COLUMN IF NOT EXISTS "graceDays" INTEGER,
  ADD COLUMN IF NOT EXISTS "refundDown" BOOLEAN,
  ADD COLUMN IF NOT EXISTS "pickupReminderAt" TIMESTAMP(3),
  -- DUE or SENT; empty when nothing has to be returned.
  ADD COLUMN IF NOT EXISTS "refundStatus" TEXT,
  ADD COLUMN IF NOT EXISTS "refundAmount" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "refundNumber" TEXT,
  ADD COLUMN IF NOT EXISTS "refundRef" TEXT,
  ADD COLUMN IF NOT EXISTS "refundSentAt" TIMESTAMP(3);
