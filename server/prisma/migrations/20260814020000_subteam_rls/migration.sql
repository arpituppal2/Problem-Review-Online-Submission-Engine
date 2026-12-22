-- T3 — RLS for subteams.
-- Same org-isolation shape as the rest of the schema: approved org members
-- can read subteam structure and memberships; managers (or global admins)
-- can create/update/delete subteams and manage members. Self-membership is
-- always readable. Reuses the E2 helper functions.

-- ── Subteam ────────────────────────────────────────────────────────────
alter table "Subteam" enable row level security;

drop policy if exists "subteam_select" on "Subteam";
create policy "subteam_select" on "Subteam"
  for select using (app_org_access("organizationId") or app_is_global_admin());

drop policy if exists "subteam_insert" on "Subteam";
create policy "subteam_insert" on "Subteam"
  for insert with check (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "subteam_update" on "Subteam";
create policy "subteam_update" on "Subteam"
  for update using (app_org_write("organizationId") or app_is_global_admin())
  with check (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "subteam_delete" on "Subteam";
create policy "subteam_delete" on "Subteam"
  for delete using (app_org_write("organizationId") or app_is_global_admin());

-- ── SubteamMember ──────────────────────────────────────────────────────
alter table "SubteamMember" enable row level security;

drop policy if exists "subteammember_select" on "SubteamMember";
create policy "subteammember_select" on "SubteamMember"
  for select using (
    app_owns_user("userId"::text)
    or app_org_access((select "organizationId" from "Subteam" s where s.id = "SubteamMember"."subteamId"))
    or app_is_global_admin()
  );

drop policy if exists "subteammember_insert" on "SubteamMember";
create policy "subteammember_insert" on "SubteamMember"
  for insert with check (
    app_owns_user("userId"::text)
    or app_org_write((select "organizationId" from "Subteam" s where s.id = "SubteamMember"."subteamId"))
    or app_is_global_admin()
  );

drop policy if exists "subteammember_update" on "SubteamMember";
create policy "subteammember_update" on "SubteamMember"
  for update using (
    app_org_write((select "organizationId" from "Subteam" s where s.id = "SubteamMember"."subteamId"))
    or app_is_global_admin()
  )
  with check (
    app_org_write((select "organizationId" from "Subteam" s where s.id = "SubteamMember"."subteamId"))
    or app_is_global_admin()
  );

drop policy if exists "subteammember_delete" on "SubteamMember";
create policy "subteammember_delete" on "SubteamMember"
  for delete using (
    app_org_write((select "organizationId" from "Subteam" s where s.id = "SubteamMember"."subteamId"))
    or app_is_global_admin()
  );
