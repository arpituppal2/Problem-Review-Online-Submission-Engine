-- 20260821000000_testsolve_invite_and_funnel_rls — RLS for the two tables
-- that were added after the original RLS migration suite and therefore
-- shipped without defense-in-depth policies:
--
--   * TestsolveInvite — internal-only testsolver invitations. Always
--     org-scoped: org members can read, org writers can write.
--   * FunnelEvent — telemetry. Optional organizationId (events can come
--     from before an org is selected, or unauthenticated). Reads: own
--     userId only, plus global admin. Writes: any authenticated app
--     session may emit (the API is the only writer).
--
-- Mirrors the policy shape used in 20260814000000_rls_policies (org access,
-- org write, owns-user, global admin).

-- ── TestsolveInvite ────────────────────────────────────────────────────
alter table "TestsolveInvite" enable row level security;

drop policy if exists "testsolve_invite_select" on "TestsolveInvite";
create policy "testsolve_invite_select" on "TestsolveInvite"
  for select using (app_org_access("organizationId") or app_is_global_admin());

drop policy if exists "testsolve_invite_insert" on "TestsolveInvite";
create policy "testsolve_invite_insert" on "TestsolveInvite"
  for insert with check (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "testsolve_invite_update" on "TestsolveInvite";
create policy "testsolve_invite_update" on "TestsolveInvite"
  for update using (app_org_write("organizationId") or app_is_global_admin())
  with check (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "testsolve_invite_delete" on "TestsolveInvite";
create policy "testsolve_invite_delete" on "TestsolveInvite"
  for delete using (app_org_write("organizationId") or app_is_global_admin());

-- ── FunnelEvent ────────────────────────────────────────────────────────
alter table "FunnelEvent" enable row level security;

drop policy if exists "funnel_event_select" on "FunnelEvent";
create policy "funnel_event_select" on "FunnelEvent"
  for select using (
    app_owns_user("userId"::text)
    or app_org_access("organizationId")
    or app_is_global_admin()
  );

-- FunnelEvent is API-only writes; the Express route already rate-limits
-- (60/min) and validates the payload. RLS still requires an authenticated
-- identity for the insert, matching the rest of the schema.
drop policy if exists "funnel_event_insert" on "FunnelEvent";
create policy "funnel_event_insert" on "FunnelEvent"
  for insert with check (
    auth.uid() is not null
    or app_is_global_admin()
  );
