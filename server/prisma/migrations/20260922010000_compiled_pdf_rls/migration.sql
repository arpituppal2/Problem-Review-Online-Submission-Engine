-- RLS for compiled exam PDFs.
--
-- CompiledPdf is new, so it ships with policies the day it ships (see the
-- saved_view_rls header for why shipping first and policing later is the
-- expensive order). A compiled PDF is a rendering of private exam content —
-- the whole reason PROSE exists is that these documents must not circulate
-- outside the org that produced them, per the Sept. 2026 coordinated-leak
-- incident. The authenticated /api/pdf route serves bytes to the compiling
-- user; these policies are the database-level tenant boundary beneath it.
--
-- The Prisma service connection bypasses RLS, so the app is unaffected by
-- its own reads/writes; the policies constrain every other surface
-- (PostgREST/anon, direct SQL sessions).
--
-- Idempotent: db-setup.js re-runs every file on each deploy/boot.

ALTER TABLE "CompiledPdf" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "compiledpdf_select" ON "CompiledPdf";
CREATE POLICY "compiledpdf_select" ON "CompiledPdf"
  FOR SELECT USING (
    -- The compiler may always re-fetch their own artifact (e.g. from a
    -- different device after the link is re-opened).
    app_current_user_id() = "ownerId"
    -- Reads stay inside the owning workspace and its managers here; the
    -- final RLS migration narrows this to the same exams-page ACL as
    -- /api/pdf. Writes stay owner-only below.
    OR ("organizationId" IS NOT NULL AND app_org_write("organizationId"))
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "compiledpdf_insert" ON "CompiledPdf";
CREATE POLICY "compiledpdf_insert" ON "CompiledPdf"
  FOR INSERT WITH CHECK (
    (app_current_user_id() = "ownerId" AND ("organizationId" IS NULL OR app_org_access("organizationId")))
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "compiledpdf_update" ON "CompiledPdf";
CREATE POLICY "compiledpdf_update" ON "CompiledPdf"
  FOR UPDATE USING (app_current_user_id() = "ownerId" OR app_is_global_admin())
  WITH CHECK (app_current_user_id() = "ownerId" OR app_is_global_admin());

DROP POLICY IF EXISTS "compiledpdf_delete" ON "CompiledPdf";
CREATE POLICY "compiledpdf_delete" ON "CompiledPdf"
  FOR DELETE USING (app_current_user_id() = "ownerId" OR app_is_global_admin());
