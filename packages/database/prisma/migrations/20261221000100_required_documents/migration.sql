-- Document Management: documents the mall office asks tenants for, and each
-- tenant's copy. Two new tables only; nothing existing changes.
CREATE TABLE IF NOT EXISTS "RequiredDocument" (
  "id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "requirements" TEXT,
  "dueOn" TEXT,
  "file" JSONB,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RequiredDocument_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "RequiredDocumentTenant" (
  "id" TEXT NOT NULL,
  "documentId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'WAITING',
  "file" JSONB,
  "submittedAt" TIMESTAMP(3),
  "returnedReason" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RequiredDocumentTenant_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RequiredDocumentTenant_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "RequiredDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "RequiredDocumentTenant_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "RequiredDocumentTenant_documentId_tenantId_key" ON "RequiredDocumentTenant"("documentId", "tenantId");
CREATE INDEX IF NOT EXISTS "RequiredDocumentTenant_tenantId_idx" ON "RequiredDocumentTenant"("tenantId");

-- The app reads these through the server only. Row security keeps the public
-- Supabase key from reaching them.
ALTER TABLE "RequiredDocument" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RequiredDocumentTenant" ENABLE ROW LEVEL SECURITY;
