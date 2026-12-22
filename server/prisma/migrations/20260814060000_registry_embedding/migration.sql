-- E6 — registry: per-org problem embedding metadata table.
-- The `embedding vector(1536)` column is added separately via
-- server/supabase/registry-vectors.sql (pgvector is absent from local dev).
CREATE TABLE IF NOT EXISTS "ProblemEmbedding" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT,
  "problemId" TEXT NOT NULL,
  "model" TEXT NOT NULL DEFAULT 'zero-gpu/gte-large',
  "dims" INTEGER NOT NULL DEFAULT 1536,
  "status" TEXT NOT NULL DEFAULT 'queued',
  "errorMessage" TEXT,
  "retryCount" INTEGER NOT NULL DEFAULT 0,
  "indexedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ProblemEmbedding_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ProblemEmbedding_problemId_key" ON "ProblemEmbedding"("problemId");
CREATE INDEX IF NOT EXISTS "ProblemEmbedding_organizationId_idx" ON "ProblemEmbedding"("organizationId");
CREATE INDEX IF NOT EXISTS "ProblemEmbedding_status_idx" ON "ProblemEmbedding"("status");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ProblemEmbedding_problemId_fkey') THEN
    ALTER TABLE "ProblemEmbedding"
      ADD CONSTRAINT "ProblemEmbedding_problemId_fkey"
      FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ProblemEmbedding_organizationId_fkey') THEN
    ALTER TABLE "ProblemEmbedding"
      ADD CONSTRAINT "ProblemEmbedding_organizationId_fkey"
      FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- ── RLS (mirrors the Problem table policy: org-scoped reads, manager writes) ──
ALTER TABLE "ProblemEmbedding" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "pembedding_select" ON "ProblemEmbedding";
CREATE POLICY "pembedding_select" ON "ProblemEmbedding"
  FOR SELECT USING (app_org_access("organizationId") OR app_is_global_admin());

DROP POLICY IF EXISTS "pembedding_insert" ON "ProblemEmbedding";
CREATE POLICY "pembedding_insert" ON "ProblemEmbedding"
  FOR INSERT WITH CHECK (app_org_write("organizationId") OR app_is_global_admin());

DROP POLICY IF EXISTS "pembedding_update" ON "ProblemEmbedding";
CREATE POLICY "pembedding_update" ON "ProblemEmbedding"
  FOR UPDATE USING (app_org_write("organizationId") OR app_is_global_admin())
  WITH CHECK (app_org_write("organizationId") OR app_is_global_admin());

DROP POLICY IF EXISTS "pembedding_delete" ON "ProblemEmbedding";
CREATE POLICY "pembedding_delete" ON "ProblemEmbedding"
  FOR DELETE USING (app_org_write("organizationId") OR app_is_global_admin());
