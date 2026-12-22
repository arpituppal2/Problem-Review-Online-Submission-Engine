-- ════════════════════════════════════════════════════════════════════════
-- Problem & ProblemRevision author-write RLS policies
--
-- Previously, Problem and ProblemRevision had INSERT, UPDATE, and DELETE
-- gated on app_org_write("organizationId").
-- Because app_org_write strictly requires the prose_manager role, non-manager
-- approved members (contributors, newbies, admins) were rejected by Postgres
-- RLS when writing or uploading problems.
--
-- This migration updates:
-- 1. "Problem" INSERT: allow approved org members inserting work authored by
--    themselves, as well as org managers and global admins.
-- 2. "Problem" UPDATE: allow the author (if approved in the org), org managers,
--    and global admins.
-- 3. "Problem" DELETE: allow the author, org managers, and global admins.
-- 4. "ProblemRevision" INSERT & DELETE: allow the revision creator,
--    org managers, and global admins.
-- ════════════════════════════════════════════════════════════════════════

-- ── Problem ────────────────────────────────────────────────────────────

ALTER TABLE "Problem" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "problem_insert" ON "Problem";
CREATE POLICY "problem_insert" ON "Problem"
  FOR INSERT WITH CHECK (
    (app_org_access("organizationId") AND app_owns_user("authorId"::text))
    OR app_org_write("organizationId")
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "problem_update" ON "Problem";
CREATE POLICY "problem_update" ON "Problem"
  FOR UPDATE USING (
    (app_org_access("organizationId") AND app_owns_user("authorId"::text))
    OR app_org_write("organizationId")
    OR app_is_global_admin()
  )
  WITH CHECK (
    (app_org_access("organizationId") AND app_owns_user("authorId"::text))
    OR app_org_write("organizationId")
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "problem_delete" ON "Problem";
CREATE POLICY "problem_delete" ON "Problem"
  FOR DELETE USING (
    (app_org_access("organizationId") AND app_owns_user("authorId"::text))
    OR app_org_write("organizationId")
    OR app_is_global_admin()
  );

-- ── ProblemRevision ────────────────────────────────────────────────────

DROP POLICY IF EXISTS "prevision_insert" ON "ProblemRevision";
CREATE POLICY "prevision_insert" ON "ProblemRevision"
  FOR INSERT WITH CHECK (
    (
      app_owns_user("userId"::text)
      AND app_org_access((SELECT "organizationId" FROM "Problem" p WHERE p.id = "ProblemRevision"."problemId"))
    )
    OR app_org_write((SELECT "organizationId" FROM "Problem" p WHERE p.id = "ProblemRevision"."problemId"))
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "prevision_delete" ON "ProblemRevision";
CREATE POLICY "prevision_delete" ON "ProblemRevision"
  FOR DELETE USING (
    (
      app_owns_user("userId"::text)
      AND app_org_access((SELECT "organizationId" FROM "Problem" p WHERE p.id = "ProblemRevision"."problemId"))
    )
    OR app_org_write((SELECT "organizationId" FROM "Problem" p WHERE p.id = "ProblemRevision"."problemId"))
    OR app_is_global_admin()
  );
