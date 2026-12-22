-- PROSE V2 §7.6 / §8.5 — one graded review attempt per reviewer per problem.
-- Source-only migration: apply it through the normal Prisma migration path in an
-- authorized environment. RLS policies are mirrored in supabase/rls-current-schema.sql.
CREATE TABLE IF NOT EXISTS "ReviewAttempt" (
    "id" TEXT NOT NULL,
    "problemId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "work" TEXT NOT NULL DEFAULT '',
    "workCiphertext" TEXT,
    "answer" TEXT NOT NULL DEFAULT '',
    "answerCiphertext" TEXT,
    "summary" TEXT NOT NULL DEFAULT '',
    "summaryCiphertext" TEXT,
    "appealReason" TEXT,
    "appealReasonCiphertext" TEXT,
    "images" JSONB NOT NULL DEFAULT '[]',
    "score" DOUBLE PRECISION,
    "status" TEXT NOT NULL DEFAULT 'graded',
    "gradedAt" TIMESTAMP(3),
    "appealedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReviewAttempt_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ReviewAttempt_problemId_userId_key"
  ON "ReviewAttempt"("problemId", "userId");
CREATE INDEX IF NOT EXISTS "ReviewAttempt_organizationId_idx"
  ON "ReviewAttempt"("organizationId");
CREATE INDEX IF NOT EXISTS "ReviewAttempt_userId_idx"
  ON "ReviewAttempt"("userId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ReviewAttempt_problemId_fkey'
  ) THEN
    ALTER TABLE "ReviewAttempt"
      ADD CONSTRAINT "ReviewAttempt_problemId_fkey"
      FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ReviewAttempt_userId_fkey'
  ) THEN
    ALTER TABLE "ReviewAttempt"
      ADD CONSTRAINT "ReviewAttempt_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ReviewAttempt_organizationId_fkey'
  ) THEN
    ALTER TABLE "ReviewAttempt"
      ADD CONSTRAINT "ReviewAttempt_organizationId_fkey"
      FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "ReviewAttempt" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "review_attempt_select" ON "ReviewAttempt";
CREATE POLICY "review_attempt_select" ON "ReviewAttempt"
  FOR SELECT USING (app_org_access("organizationId") OR app_is_global_admin());

DROP POLICY IF EXISTS "review_attempt_insert" ON "ReviewAttempt";
CREATE POLICY "review_attempt_insert" ON "ReviewAttempt"
  FOR INSERT WITH CHECK (app_org_write("organizationId") OR app_is_global_admin());

DROP POLICY IF EXISTS "review_attempt_update" ON "ReviewAttempt";
CREATE POLICY "review_attempt_update" ON "ReviewAttempt"
  FOR UPDATE USING (app_org_write("organizationId") OR app_is_global_admin())
  WITH CHECK (app_org_write("organizationId") OR app_is_global_admin());

DROP POLICY IF EXISTS "review_attempt_delete" ON "ReviewAttempt";
CREATE POLICY "review_attempt_delete" ON "ReviewAttempt"
  FOR DELETE USING (app_org_write("organizationId") OR app_is_global_admin());
