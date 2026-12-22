-- Blind keyword index for encrypted problem statements.
-- Tokens are HMACs of normalized words, never plaintext.
--
-- Idempotent: `prisma db push` materialises this table from schema.prisma, and
-- the RLS test harness re-applies every RLS-bearing migration on top of the
-- pushed schema. A bare CREATE TABLE therefore fails with "already exists".
CREATE TABLE IF NOT EXISTS "ProblemSearchToken" (
    "id" TEXT NOT NULL,
    "problemId" TEXT NOT NULL,
    "organizationId" TEXT,
    "token" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProblemSearchToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ProblemSearchToken_problemId_token_key" ON "ProblemSearchToken"("problemId", "token");
CREATE INDEX IF NOT EXISTS "ProblemSearchToken_organizationId_token_idx" ON "ProblemSearchToken"("organizationId", "token");
CREATE INDEX IF NOT EXISTS "ProblemSearchToken_problemId_idx" ON "ProblemSearchToken"("problemId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ProblemSearchToken_problemId_fkey'
  ) THEN
    ALTER TABLE "ProblemSearchToken" ADD CONSTRAINT "ProblemSearchToken_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Org-scoped read/write, mirroring ProblemEmbedding.
ALTER TABLE "ProblemSearchToken" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "search_token_select" ON "ProblemSearchToken";
CREATE POLICY "search_token_select" ON "ProblemSearchToken"
  FOR SELECT USING (app_org_access("organizationId") OR app_is_global_admin());

DROP POLICY IF EXISTS "search_token_insert" ON "ProblemSearchToken";
CREATE POLICY "search_token_insert" ON "ProblemSearchToken"
  FOR INSERT WITH CHECK (app_org_write("organizationId") OR app_is_global_admin());

DROP POLICY IF EXISTS "search_token_update" ON "ProblemSearchToken";
CREATE POLICY "search_token_update" ON "ProblemSearchToken"
  FOR UPDATE USING (app_org_write("organizationId") OR app_is_global_admin())
  WITH CHECK (app_org_write("organizationId") OR app_is_global_admin());

DROP POLICY IF EXISTS "search_token_delete" ON "ProblemSearchToken";
CREATE POLICY "search_token_delete" ON "ProblemSearchToken"
  FOR DELETE USING (app_org_write("organizationId") OR app_is_global_admin());
