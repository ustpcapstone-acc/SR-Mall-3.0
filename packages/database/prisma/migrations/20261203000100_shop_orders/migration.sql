-- Shop reservations and payments: a shop's GCash details and switches, the
-- orders shoppers make by chat, and their history. Additive only: no existing
-- table or row is changed, except one empty column on Message for chat buttons.
-- There are no links to User or Tenant on purpose: an order is a money record,
-- so it stays when an account is deleted.

CREATE TABLE IF NOT EXISTS "ShopPaymentSettings" (
  "tenantId"           TEXT NOT NULL,
  "gcashName"          TEXT NOT NULL DEFAULT '',
  "gcashNumber"        TEXT NOT NULL DEFAULT '',
  "qrUrl"              TEXT,
  "qrKey"              TEXT,
  -- Share of the price paid when reserving.
  "downPaymentPercent" INTEGER NOT NULL DEFAULT 30,
  -- Answer "Is it available?" with the stock.
  "autoReply"          BOOLEAN NOT NULL DEFAULT true,
  "acceptReservations" BOOLEAN NOT NULL DEFAULT false,
  "updatedAt"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShopPaymentSettings_pkey" PRIMARY KEY ("tenantId")
);

CREATE TABLE IF NOT EXISTS "ShopOrder" (
  "id"             TEXT NOT NULL,
  "orderNumber"    TEXT NOT NULL,
  "tenantId"       TEXT NOT NULL,
  -- The unit shop, or null for the tenant's main shop.
  "shopId"         TEXT,
  "productId"      TEXT NOT NULL,
  "productName"    TEXT NOT NULL,
  "unitPrice"      DOUBLE PRECISION NOT NULL,
  "quantity"       INTEGER NOT NULL,
  -- DOWN or FULL
  "paymentType"    TEXT NOT NULL,
  "total"          DOUBLE PRECISION NOT NULL,
  -- What is paid now: the down payment, or the whole total.
  "amountDue"      DOUBLE PRECISION NOT NULL,
  "customerId"     TEXT NOT NULL,
  "customerName"   TEXT,
  "conversationId" TEXT,
  -- AWAITING_PAYMENT, CHECKING, RESERVED, PAID, COMPLETED, REJECTED, CANCELLED or EXPIRED
  "status"         TEXT NOT NULL DEFAULT 'AWAITING_PAYMENT',
  "proofUrl"       TEXT,
  "proofKey"       TEXT,
  "referenceNo"    TEXT,
  "rejectReason"   TEXT,
  -- The pieces were taken off the shop's stock, so cancelling puts them back.
  "stockTaken"     BOOLEAN NOT NULL DEFAULT false,
  "expiresAt"      TIMESTAMP(3) NOT NULL,
  "proofAt"        TIMESTAMP(3),
  "decidedAt"      TIMESTAMP(3),
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShopOrder_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ShopOrder_status_check" CHECK ("status" IN
    ('AWAITING_PAYMENT', 'CHECKING', 'RESERVED', 'PAID', 'COMPLETED', 'REJECTED', 'CANCELLED', 'EXPIRED')),
  CONSTRAINT "ShopOrder_type_check" CHECK ("paymentType" IN ('DOWN', 'FULL')),
  CONSTRAINT "ShopOrder_quantity_check" CHECK ("quantity" >= 1 AND "quantity" <= 999)
);

CREATE UNIQUE INDEX IF NOT EXISTS "ShopOrder_orderNumber_key" ON "ShopOrder" ("orderNumber");
CREATE INDEX IF NOT EXISTS "ShopOrder_tenantId_status_idx" ON "ShopOrder" ("tenantId", "status");
CREATE INDEX IF NOT EXISTS "ShopOrder_customerId_status_idx" ON "ShopOrder" ("customerId", "status");

-- Who did what to an order. Entries can only be added.
CREATE TABLE IF NOT EXISTS "ShopOrderLog" (
  "id"        TEXT NOT NULL,
  "orderId"   TEXT NOT NULL,
  -- CREATED, PROOF_SENT, APPROVED, REJECTED, BALANCE_RECEIVED, COMPLETED, CANCELLED or EXPIRED
  "action"    TEXT NOT NULL,
  "actorId"   TEXT,
  "actorName" TEXT,
  "note"      TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShopOrderLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ShopOrderLog_orderId_createdAt_idx" ON "ShopOrderLog" ("orderId", "createdAt");

CREATE OR REPLACE FUNCTION "ShopOrderLog_add_only"() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'Order history entries cannot be changed or removed';
END;
$$;

DROP TRIGGER IF EXISTS "ShopOrderLog_no_change" ON "ShopOrderLog";
CREATE TRIGGER "ShopOrderLog_no_change" BEFORE UPDATE OR DELETE ON "ShopOrderLog"
  FOR EACH ROW EXECUTE FUNCTION "ShopOrderLog_add_only"();

-- Buttons under a chat message, for example "Reserve it". Empty for every existing message.
ALTER TABLE "Message" ADD COLUMN IF NOT EXISTS "offer" JSONB;

-- Only the app's own database connection may touch these.
ALTER TABLE "ShopPaymentSettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ShopOrder" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ShopOrderLog" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "ShopPaymentSettings" FROM anon, authenticated;
REVOKE ALL ON "ShopOrder" FROM anon, authenticated;
REVOKE ALL ON "ShopOrderLog" FROM anon, authenticated;
