-- RLS for saved views.
--
-- SavedView is new, so this ships with policies rather than acquiring them
-- later: the TournamentGrader roster is what the alternative looks like, and
-- its header explains why shipping first and policing later is the expensive
-- order. A saved view is not content, but it is not public either — a row
-- names a filter over a private problem archive, and the name alone can leak
-- intent ("Problems we cut for being too easy").
--
-- Policies mirror the sibling org tables: reads are scoped to org membership
-- and writes stay with the creator (self-owner), not every prose_manager. The
-- app additionally narrows reads to personal plus shared rows; that is a
-- product rule and lives in routes/views.js, while the tenant boundary and
-- personal ownership stay here where a forgotten WHERE clause cannot undo it.
--
-- Idempotent: db-setup.js re-runs every file on each deploy/boot.

ALTER TABLE "SavedView" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "savedview_select" ON "SavedView";
CREATE POLICY "savedview_select" ON "SavedView"
  FOR SELECT USING (app_org_access("organizationId") OR app_is_global_admin());

DROP POLICY IF EXISTS "savedview_insert" ON "SavedView";
CREATE POLICY "savedview_insert" ON "SavedView"
  FOR INSERT WITH CHECK (
    (app_org_access("organizationId") AND app_owns_user("createdById"::text))
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "savedview_update" ON "SavedView";
CREATE POLICY "savedview_update" ON "SavedView"
  FOR UPDATE USING (
    (app_org_access("organizationId") AND app_owns_user("createdById"::text))
    OR app_is_global_admin()
  )
  WITH CHECK (
    (app_org_access("organizationId") AND app_owns_user("createdById"::text))
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "savedview_delete" ON "SavedView";
CREATE POLICY "savedview_delete" ON "SavedView"
  FOR DELETE USING (
    (app_org_access("organizationId") AND app_owns_user("createdById"::text))
    OR app_is_global_admin()
  );
