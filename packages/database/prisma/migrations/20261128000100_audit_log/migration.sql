-- Who did what in the staff portal, and when. Additive only.
-- Entries can only be added: the database refuses to change or remove them.
-- There is no link to User on purpose: an entry stays after an account is deleted.
CREATE TABLE IF NOT EXISTS "AuditLog" (
  "id" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actorId" TEXT,
  "actorName" TEXT,
  "actorEmail" TEXT,
  "actorRole" TEXT,
  "area" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "targetId" TEXT,
  "summary" TEXT NOT NULL,
  "changes" JSONB,
  "reason" TEXT,
  CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "AuditLog_createdAt_idx" ON "AuditLog" ("createdAt");
CREATE INDEX IF NOT EXISTS "AuditLog_actorId_createdAt_idx" ON "AuditLog" ("actorId", "createdAt");
CREATE INDEX IF NOT EXISTS "AuditLog_area_createdAt_idx" ON "AuditLog" ("area", "createdAt");

CREATE OR REPLACE FUNCTION "AuditLog_add_only"() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'Audit log entries cannot be changed or removed';
END;
$$;

DROP TRIGGER IF EXISTS "AuditLog_no_change" ON "AuditLog";
CREATE TRIGGER "AuditLog_no_change" BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION "AuditLog_add_only"();

DROP TRIGGER IF EXISTS "AuditLog_no_truncate" ON "AuditLog";
CREATE TRIGGER "AuditLog_no_truncate" BEFORE TRUNCATE ON "AuditLog"
  FOR EACH STATEMENT EXECUTE FUNCTION "AuditLog_add_only"();

-- Only the app's own database connection may touch it.
ALTER TABLE "AuditLog" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "AuditLog" FROM anon, authenticated;
