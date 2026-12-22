-- Scout background problem audit.
--
-- Additive: `prisma db push` creates the columns/tables from schema.prisma.
-- This file is re-applied on each deploy, so every statement is idempotent.
-- Findings and check rows are private to the author; the API reads/writes them
-- through the privileged server connection after checking ownership. The data
-- API (app_user / authenticated) can only read the author's own rows.
--
-- The unique partial index allows at most one active audit job at a time across
-- every server copy, so background model calls stay serial and below the
-- 20 RPM background ceiling.

ALTER TABLE "ScoutProblemFinding" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ScoutProblemCheck" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "scout_problem_finding_select" ON "ScoutProblemFinding";
CREATE POLICY "scout_problem_finding_select" ON "ScoutProblemFinding"
  FOR SELECT USING (app_owns_user("authorId") OR app_is_global_admin());

DROP POLICY IF EXISTS "scout_problem_check_select" ON "ScoutProblemCheck";
CREATE POLICY "scout_problem_check_select" ON "ScoutProblemCheck"
  FOR SELECT USING (app_owns_user("authorId") OR app_is_global_admin());

CREATE UNIQUE INDEX IF NOT EXISTS "Job_scout_problem_audit_single_active"
  ON "Job" ("kind")
  WHERE "kind" = 'scout-problem-audit' AND "status" IN ('queued', 'running');
