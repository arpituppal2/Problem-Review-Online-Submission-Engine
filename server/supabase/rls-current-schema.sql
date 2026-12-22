-- E2 — Row-Level Security everywhere.
--
-- Mirrors the app permission model (server/src/lib/organization.js):
--   * READ  = approved membership in the row's organization
--   * WRITE = prose_manager role in that org, OR a global app admin (User.isAdmin)
--   * SELF  = rows owned by the current app user (notifications, own memberships)
--
-- Supabase JWT sessions arrive as auth.uid() (the auth.users uuid, stored on
-- User.supabaseUserId by the E1 auth bridge). Everything resolves through
-- three SECURITY DEFINER helpers so policies stay declarative.
--
-- PORTABLE: the auth.uid() stub below is created ONLY when the auth schema /
-- function does not already exist (i.e. plain Postgres in local dev and CI).
-- On Supabase the real JWT-reading auth.uid() is left untouched. With the
-- stub, every helper returns false and RLS denies all — which is correct for
-- service-role local dev and makes the migration safe everywhere.
--
-- NOTE: Prisma connects with the service role / postgres user, which bypasses
-- RLS — these policies protect the Supabase PostgREST/anon/authenticated
-- surface and any direct SQL session. They are the org-isolation gate for the
-- E2 verify step. Table grants are left at Supabase defaults; RLS is the gate.
--
-- Idempotent: safe to re-run after partial application.

-- ════════════════════════════════════════════════════════════════════════
-- 0a. Portable auth.uid() stub (no-op outside Supabase)
-- ════════════════════════════════════════════════════════════════════════

do $do$
begin
  if not exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'auth' and p.proname = 'uid'
  ) then
    execute 'create schema if not exists auth';
    execute 'create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$';
  end if;
end $do$;

-- ════════════════════════════════════════════════════════════════════════
-- 0b. Helper functions
-- ════════════════════════════════════════════════════════════════════════

create or replace function app_current_user_id()
returns text
language sql stable security definer
set search_path = public
as $$
  select id::text
  from "User"
  where "supabaseUserId" = auth.uid()::text
  limit 1;
$$;

create or replace function app_is_global_admin()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce(
    (select "isAdmin" from "User" where id::text = app_current_user_id()),
    false
  );
$$;

-- True when the current app user holds an APPROVED membership in orgId.
create or replace function app_org_access(org_id text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1
    from "OrganizationMembership" om
    join "User" u on u.id = om."userId"
    where u."supabaseUserId" = auth.uid()::text
      and om."organizationId" = org_id
      and om.status = 'approved'
  );
$$;

-- True when the current app user can WRITE in orgId: approved membership
-- with the prose_manager role, or a global app admin.
create or replace function app_org_write(org_id text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select
    app_is_global_admin()
    or exists (
      select 1
      from "OrganizationMembership" om
      join "User" u on u.id = om."userId"
      where u."supabaseUserId" = auth.uid()::text
        and om."organizationId" = org_id
        and om.status = 'approved'
        and om.role = 'prose_manager'
    );
$$;

-- True when the current app user owns this app-user row (User table).
create or replace function app_owns_user(target_id text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from "User" u
    where u.id::text = target_id
      and u."supabaseUserId" = auth.uid()::text
  );
$$;

-- True when the current app user shares an APPROVED membership with the
-- target user (same org). Lets the app read teammates' display rows (author
-- names, "last edited by", presence, leaderboard) without re-opening cross-org
-- isolation. Sensitive fields are encrypted at the app layer, and Prisma's
-- controlled selects never expose them cross-user.
create or replace function app_org_peer(target_id text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1
    from "OrganizationMembership" mine
    join "OrganizationMembership" theirs on theirs."organizationId" = mine."organizationId"
    join "User" me on me.id = mine."userId"
    where me."supabaseUserId" = auth.uid()::text
      and mine.status = 'approved'
      and theirs.status = 'approved'
      and theirs."userId"::text = target_id
  );
$$;

-- True when the current app user is a member of this conversation. SECURITY
-- DEFINER so conversation/message policies do not recurse through member RLS.
create or replace function rls_conversation_member(conversation_id text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from "DiscussionConversationMember" m
    where m."conversationId" = conversation_id
      and m."userId" = app_current_user_id()
  );
$$;

-- Feature-page access for same-org reads (compiled PDFs mirror /api/pdf's
-- requireWorkspaceAccess('exams') without granting every org member access).
create or replace function rls_page_access(org_id text, page_key text)
returns boolean
language plpgsql stable security definer
set search_path = public
as $$
  declare
    uid text := app_current_user_id();
    mem record;
    role_def jsonb;
    val boolean;
  begin
    if uid is null then return false; end if;
    select om."role" as role,
           om."pageAccess" as page_access,
           om."manualOverride" as manual_override,
           o."defaultPageAccess" as default_pages,
           o."settings" as settings
      into mem
      from "OrganizationMembership" om
      join "Organization" o on o.id = om."organizationId"
     where om."userId" = uid
       and om."organizationId" = org_id
       and om.status = 'approved'
     limit 1;
    if not found then return false; end if;
    if mem.role in ('prose_manager', 'admin', 'owner') then return true; end if;
    if mem.page_access is not null and (mem.page_access ? page_key) then
      return coalesce((mem.page_access ->> page_key)::boolean, false);
    end if;
    if mem.manual_override and page_key in ('feedback','exams','discussions','archive','hallOfFame','leaderboard') then
      return true;
    end if;
    if mem.settings is not null then
      select r into role_def
        from jsonb_array_elements(coalesce(mem.settings -> 'rolePolicy' -> 'roles', '[]'::jsonb)) r
       where r ->> 'id' = mem.role
       limit 1;
      if role_def is not null and (role_def -> 'permissions' -> 'pages' ? page_key) then
        return coalesce((role_def -> 'permissions' -> 'pages' ->> page_key)::boolean, false);
      end if;
    end if;
    if mem.default_pages is not null and (mem.default_pages ? page_key) then
      return coalesce((mem.default_pages ->> page_key)::boolean, false);
    end if;
    val := case page_key
      when 'dashboard' then true
      when 'write' then true
      when 'inventory' then true
      when 'discussions' then true
      when 'leaderboard' then true
      else false
    end;
    return val;
  exception when others then
    return false;
  end;
$$;

do $do$
begin
  revoke all on function public.rls_conversation_member(text) from public;
  revoke all on function public.rls_page_access(text, text) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.rls_conversation_member(text) from anon;
    revoke all on function public.rls_page_access(text, text) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on function public.rls_conversation_member(text) from authenticated;
    revoke all on function public.rls_page_access(text, text) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'app_user') then
    grant execute on function public.rls_conversation_member(text) to app_user;
    grant execute on function public.rls_page_access(text, text) to app_user;
  end if;
  if exists (select 1 from pg_roles where rolname = 'rls_test') then
    grant execute on function public.rls_conversation_member(text) to rls_test;
    grant execute on function public.rls_page_access(text, text) to rls_test;
  end if;
end $do$;

-- ════════════════════════════════════════════════════════════════════════
-- 1. User — self row only (or global admin); no cross-user reads ever.
-- ════════════════════════════════════════════════════════════════════════

alter table "User" enable row level security;

drop policy if exists "user_select_self" on "User";
create policy "user_select_self" on "User"
  for select using (
    app_owns_user(id::text)
    or app_is_global_admin()
  );

drop policy if exists "user_update_self" on "User";
create policy "user_update_self" on "User"
  for update using (app_owns_user(id::text) or app_is_global_admin())
  with check (app_owns_user(id::text) or app_is_global_admin());

drop policy if exists "user_insert_admin" on "User";
create policy "user_insert_admin" on "User"
  for insert with check (app_is_global_admin());

drop policy if exists "user_delete_admin" on "User";
create policy "user_delete_admin" on "User"
  for delete using (app_is_global_admin());

-- The server's least-privilege Prisma role needs same-workspace User rows so
-- ordinary relation joins (problem.author, message.sender, ...) keep working
-- under RLS. The Supabase data API role (`authenticated`) is not in this
-- policy and loses SELECT on "User" below; it can only read the narrow
-- app_user_directory view.
do $do$
  declare
    peer_roles text := '';
  begin
    if exists (select 1 from pg_roles where rolname = 'app_user') then
      peer_roles := 'app_user';
    end if;
    if exists (select 1 from pg_roles where rolname = 'rls_test') then
      peer_roles := concat_ws(', ', nullif(peer_roles, ''), 'rls_test');
    end if;
    if peer_roles <> '' then
      execute 'drop policy if exists "user_select_server_peer" on "User"';
      execute format(
        'create policy "user_select_server_peer" on "User" for select to %s using (app_org_peer(id::text))',
        peer_roles
      );
    end if;
  end $do$;

-- Narrow peer directory: teammates can see display fields through this view,
-- never the full "User" row (password hash, email ciphertext, verification
-- hashes, preferences). The view is security_barrier and filters every row
-- with the same approved-org peer predicate.
drop view if exists public.app_user_directory;
create view public.app_user_directory with (security_barrier = true) as
  select u.id, u."firstName", u."lastName", u.initials, u."photoUrl"
  from "User" u
  where app_owns_user(u.id::text)
     or app_org_peer(u.id::text)
     or app_is_global_admin();

do $do$
begin
  revoke all on public.app_user_directory from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on public.app_user_directory from anon;
    revoke select on "User" from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke select on "User" from authenticated;
    grant select on public.app_user_directory to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'app_user') then
    grant select on public.app_user_directory to app_user;
  end if;
  if exists (select 1 from pg_roles where rolname = 'rls_test') then
    grant select on public.app_user_directory to rls_test;
  end if;
end $do$;

-- ════════════════════════════════════════════════════════════════════════
-- 2. OrganizationMembership — own row always; org rows for approved members
--    and managers of that org; managers can write.
-- ════════════════════════════════════════════════════════════════════════

alter table "OrganizationMembership" enable row level security;

drop policy if exists "om_select" on "OrganizationMembership";
create policy "om_select" on "OrganizationMembership"
  for select using (
    app_owns_user("userId"::text)
    or app_org_access("organizationId")
    or app_org_write("organizationId")
  );

drop policy if exists "om_insert" on "OrganizationMembership";
create policy "om_insert" on "OrganizationMembership"
  for insert with check (
    app_owns_user("userId"::text)  -- self-join requests
    or app_org_write("organizationId")
  );

drop policy if exists "om_update" on "OrganizationMembership";
create policy "om_update" on "OrganizationMembership"
  for update using (
    app_owns_user("userId"::text)  -- accept/decline own invite status
    or app_org_write("organizationId")
  )
  with check (
    app_owns_user("userId"::text)
    or app_org_write("organizationId")
  );

drop policy if exists "om_delete" on "OrganizationMembership";
create policy "om_delete" on "OrganizationMembership"
  for delete using (app_org_write("organizationId"));

-- ════════════════════════════════════════════════════════════════════════
-- 3. Organization — read for approved members, write for managers.
-- ════════════════════════════════════════════════════════════════════════

alter table "Organization" enable row level security;

drop policy if exists "org_select" on "Organization";
create policy "org_select" on "Organization"
  for select using (app_org_access(id::text) or app_is_global_admin());

drop policy if exists "org_insert" on "Organization";
create policy "org_insert" on "Organization"
  for insert with check (app_is_global_admin());

drop policy if exists "org_update" on "Organization";
create policy "org_update" on "Organization"
  for update using (app_org_write(id::text))
  with check (app_org_write(id::text));

drop policy if exists "org_delete" on "Organization";
create policy "org_delete" on "Organization"
  for delete using (app_is_global_admin());

-- ════════════════════════════════════════════════════════════════════════
-- 4. ThemeSettings — org-scoped (1:1 with Organization).
-- ════════════════════════════════════════════════════════════════════════

alter table "ThemeSettings" enable row level security;

drop policy if exists "theme_select" on "ThemeSettings";
create policy "theme_select" on "ThemeSettings"
  for select using (app_org_access("organizationId"));

drop policy if exists "theme_insert" on "ThemeSettings";
create policy "theme_insert" on "ThemeSettings"
  for insert with check (app_org_write("organizationId"));

drop policy if exists "theme_update" on "ThemeSettings";
create policy "theme_update" on "ThemeSettings"
  for update using (app_org_write("organizationId"))
  with check (app_org_write("organizationId"));

drop policy if exists "theme_delete" on "ThemeSettings";
create policy "theme_delete" on "ThemeSettings"
  for delete using (app_org_write("organizationId"));

-- ════════════════════════════════════════════════════════════════════════
-- 5. Direct-org content tables
--    Pattern: SELECT for approved members; INSERT/UPDATE/DELETE for managers.
-- ════════════════════════════════════════════════════════════════════════

-- ── Problem ────────────────────────────────────────────────────────────
alter table "Problem" enable row level security;

drop policy if exists "problem_select" on "Problem";
create policy "problem_select" on "Problem"
  for select using (app_org_access("organizationId") or app_is_global_admin());

drop policy if exists "problem_insert" on "Problem";
create policy "problem_insert" on "Problem"
  for insert with check (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "problem_update" on "Problem";
create policy "problem_update" on "Problem"
  for update using (app_org_write("organizationId") or app_is_global_admin())
  with check (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "problem_delete" on "Problem";
create policy "problem_delete" on "Problem"
  for delete using (app_org_write("organizationId") or app_is_global_admin());

-- The legacy Tournament and TournamentRound policies have been omitted.
-- They target tables removed from the current PROSE Prisma schema.

-- ── Exam (table "tests") ───────────────────────────────────────────────
alter table "tests" enable row level security;

drop policy if exists "exam_select" on "tests";
create policy "exam_select" on "tests"
  for select using (app_org_access("organizationId") or app_is_global_admin());

drop policy if exists "exam_insert" on "tests";
create policy "exam_insert" on "tests"
  for insert with check (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "exam_update" on "tests";
create policy "exam_update" on "tests"
  for update using (app_org_write("organizationId") or app_is_global_admin())
  with check (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "exam_delete" on "tests";
create policy "exam_delete" on "tests"
  for delete using (app_org_write("organizationId") or app_is_global_admin());

-- ── ExamProblem (via Exam) ─────────────────────────────────────────────
alter table "ExamProblem" enable row level security;

drop policy if exists "examproblem_select" on "ExamProblem";
create policy "examproblem_select" on "ExamProblem"
  for select using (
    app_org_access((select "organizationId" from "tests" t where t.id = "ExamProblem"."examId"))
    or app_is_global_admin()
  );

drop policy if exists "examproblem_insert" on "ExamProblem";
create policy "examproblem_insert" on "ExamProblem"
  for insert with check (
    app_org_write((select "organizationId" from "tests" t where t.id = "ExamProblem"."examId"))
    or app_is_global_admin()
  );

drop policy if exists "examproblem_update" on "ExamProblem";
create policy "examproblem_update" on "ExamProblem"
  for update using (
    app_org_write((select "organizationId" from "tests" t where t.id = "ExamProblem"."examId"))
    or app_is_global_admin()
  )
  with check (
    app_org_write((select "organizationId" from "tests" t where t.id = "ExamProblem"."examId"))
    or app_is_global_admin()
  );

drop policy if exists "examproblem_delete" on "ExamProblem";
create policy "examproblem_delete" on "ExamProblem"
  for delete using (
    app_org_write((select "organizationId" from "tests" t where t.id = "ExamProblem"."examId"))
    or app_is_global_admin()
  );

-- ── Feedback (via Problem) ─────────────────────────────────────────────
alter table "Feedback" enable row level security;

drop policy if exists "feedback_select" on "Feedback";
create policy "feedback_select" on "Feedback"
  for select using (
    app_org_access((select "organizationId" from "Problem" p where p.id = "Feedback"."problemId"))
    or app_is_global_admin()
  );

drop policy if exists "feedback_insert" on "Feedback";
create policy "feedback_insert" on "Feedback"
  for insert with check (
    app_org_access((select "organizationId" from "Problem" p where p.id = "Feedback"."problemId"))
    or app_is_global_admin()
  );

drop policy if exists "feedback_update" on "Feedback";
create policy "feedback_update" on "Feedback"
  for update using (
    app_org_access((select "organizationId" from "Problem" p where p.id = "Feedback"."problemId"))
    or app_is_global_admin()
  )
  with check (
    app_org_access((select "organizationId" from "Problem" p where p.id = "Feedback"."problemId"))
    or app_is_global_admin()
  );

drop policy if exists "feedback_delete" on "Feedback";
create policy "feedback_delete" on "Feedback"
  for delete using (
    app_org_access((select "organizationId" from "Problem" p where p.id = "Feedback"."problemId"))
    or app_is_global_admin()
  );

-- ── EloAppeal (via Problem) ───────────────────────────────────────────
alter table "EloAppeal" enable row level security;

drop policy if exists "eloappeal_select" on "EloAppeal";
create policy "eloappeal_select" on "EloAppeal"
  for select using (
    app_org_access((select "organizationId" from "Problem" p where p.id = "EloAppeal"."problemId"))
    or app_is_global_admin()
  );

drop policy if exists "eloappeal_insert" on "EloAppeal";
create policy "eloappeal_insert" on "EloAppeal"
  for insert with check (
    (
      app_owns_user("requestedById"::text)
      and app_org_access((select "organizationId" from "Problem" p where p.id = "EloAppeal"."problemId"))
    )
    or app_org_write((select "organizationId" from "Problem" p where p.id = "EloAppeal"."problemId"))
    or app_is_global_admin()
  );

drop policy if exists "eloappeal_update" on "EloAppeal";
create policy "eloappeal_update" on "EloAppeal"
  for update using (
    (
      app_owns_user("requestedById"::text)
      and app_org_access((select "organizationId" from "Problem" p where p.id = "EloAppeal"."problemId"))
    )
    or app_org_write((select "organizationId" from "Problem" p where p.id = "EloAppeal"."problemId"))
    or app_is_global_admin()
  )
  with check (
    (
      app_owns_user("requestedById"::text)
      and app_org_access((select "organizationId" from "Problem" p where p.id = "EloAppeal"."problemId"))
    )
    or app_org_write((select "organizationId" from "Problem" p where p.id = "EloAppeal"."problemId"))
    or app_is_global_admin()
  );

drop policy if exists "eloappeal_delete" on "EloAppeal";
create policy "eloappeal_delete" on "EloAppeal"
  for delete using (
    app_org_write((select "organizationId" from "Problem" p where p.id = "EloAppeal"."problemId"))
    or app_is_global_admin()
  );

-- ── ProblemComment (via Problem) ───────────────────────────────────────
alter table "ProblemComment" enable row level security;

drop policy if exists "pcomment_select" on "ProblemComment";
create policy "pcomment_select" on "ProblemComment"
  for select using (
    app_org_access((select "organizationId" from "Problem" p where p.id = "ProblemComment"."problemId"))
    or app_is_global_admin()
  );

drop policy if exists "pcomment_insert" on "ProblemComment";
create policy "pcomment_insert" on "ProblemComment"
  for insert with check (
    app_org_access((select "organizationId" from "Problem" p where p.id = "ProblemComment"."problemId"))
    or app_is_global_admin()
  );

drop policy if exists "pcomment_update" on "ProblemComment";
create policy "pcomment_update" on "ProblemComment"
  for update using (
    app_owns_user("userId"::text)
    or app_org_access((select "organizationId" from "Problem" p where p.id = "ProblemComment"."problemId"))
  )
  with check (
    app_owns_user("userId"::text)
    or app_org_access((select "organizationId" from "Problem" p where p.id = "ProblemComment"."problemId"))
  );

drop policy if exists "pcomment_delete" on "ProblemComment";
create policy "pcomment_delete" on "ProblemComment"
  for delete using (
    app_owns_user("userId"::text)
    or app_org_access((select "organizationId" from "Problem" p where p.id = "ProblemComment"."problemId"))
  );

-- ── ProblemRevision (via Problem) ──────────────────────────────────────
alter table "ProblemRevision" enable row level security;

drop policy if exists "prevision_select" on "ProblemRevision";
create policy "prevision_select" on "ProblemRevision"
  for select using (
    app_org_access((select "organizationId" from "Problem" p where p.id = "ProblemRevision"."problemId"))
    or app_is_global_admin()
  );

drop policy if exists "prevision_insert" on "ProblemRevision";
create policy "prevision_insert" on "ProblemRevision"
  for insert with check (
    app_org_write((select "organizationId" from "Problem" p where p.id = "ProblemRevision"."problemId"))
    or app_is_global_admin()
  );

drop policy if exists "prevision_delete" on "ProblemRevision";
create policy "prevision_delete" on "ProblemRevision"
  for delete using (
    app_org_write((select "organizationId" from "Problem" p where p.id = "ProblemRevision"."problemId"))
    or app_is_global_admin()
  );

-- ── ExamComment (table "TestComment", via Exam) ────────────────────────
alter table "TestComment" enable row level security;

drop policy if exists "ecomment_select" on "TestComment";
create policy "ecomment_select" on "TestComment"
  for select using (
    app_org_access((select "organizationId" from "tests" t where t.id = "TestComment"."examId"))
    or app_is_global_admin()
  );

drop policy if exists "ecomment_insert" on "TestComment";
create policy "ecomment_insert" on "TestComment"
  for insert with check (
    app_org_access((select "organizationId" from "tests" t where t.id = "TestComment"."examId"))
    or app_is_global_admin()
  );

drop policy if exists "ecomment_update" on "TestComment";
create policy "ecomment_update" on "TestComment"
  for update using (
    app_owns_user("userId"::text)
    or app_org_access((select "organizationId" from "tests" t where t.id = "TestComment"."examId"))
  )
  with check (
    app_owns_user("userId"::text)
    or app_org_access((select "organizationId" from "tests" t where t.id = "TestComment"."examId"))
  );

drop policy if exists "ecomment_delete" on "TestComment";
create policy "ecomment_delete" on "TestComment"
  for delete using (
    app_owns_user("userId"::text)
    or app_org_access((select "organizationId" from "tests" t where t.id = "TestComment"."examId"))
  );

-- ── OfficialPlacement ──────────────────────────────────────────────────
alter table "OfficialPlacement" enable row level security;

drop policy if exists "placement_select" on "OfficialPlacement";
create policy "placement_select" on "OfficialPlacement"
  for select using (app_org_access("organizationId") or app_is_global_admin());

drop policy if exists "placement_insert" on "OfficialPlacement";
create policy "placement_insert" on "OfficialPlacement"
  for insert with check (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "placement_update" on "OfficialPlacement";
create policy "placement_update" on "OfficialPlacement"
  for update using (app_org_write("organizationId") or app_is_global_admin())
  with check (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "placement_delete" on "OfficialPlacement";
create policy "placement_delete" on "OfficialPlacement"
  for delete using (app_org_write("organizationId") or app_is_global_admin());

-- ════════════════════════════════════════════════════════════════════════
-- 6. Discussion tables
-- ════════════════════════════════════════════════════════════════════════

-- ── DiscussionBoard ────────────────────────────────────────────────────
alter table "DiscussionBoard" enable row level security;

drop policy if exists "board_select" on "DiscussionBoard";
create policy "board_select" on "DiscussionBoard"
  for select using (app_org_access("organizationId"));

drop policy if exists "board_insert" on "DiscussionBoard";
create policy "board_insert" on "DiscussionBoard"
  for insert with check (app_org_write("organizationId"));

drop policy if exists "board_update" on "DiscussionBoard";
create policy "board_update" on "DiscussionBoard"
  for update using (app_org_write("organizationId"))
  with check (app_org_write("organizationId"));

drop policy if exists "board_delete" on "DiscussionBoard";
create policy "board_delete" on "DiscussionBoard"
  for delete using (app_org_write("organizationId"));

-- ── DiscussionBoardRequest ─────────────────────────────────────────────
alter table "DiscussionBoardRequest" enable row level security;

drop policy if exists "boardreq_select" on "DiscussionBoardRequest";
create policy "boardreq_select" on "DiscussionBoardRequest"
  for select using (app_org_access("organizationId"));

drop policy if exists "boardreq_insert" on "DiscussionBoardRequest";
create policy "boardreq_insert" on "DiscussionBoardRequest"
  for insert with check (app_org_access("organizationId"));

drop policy if exists "boardreq_update" on "DiscussionBoardRequest";
create policy "boardreq_update" on "DiscussionBoardRequest"
  for update using (app_org_write("organizationId"))
  with check (app_org_write("organizationId"));

drop policy if exists "boardreq_delete" on "DiscussionBoardRequest";
create policy "boardreq_delete" on "DiscussionBoardRequest"
  for delete using (app_org_write("organizationId"));

-- ── DiscussionPost ─────────────────────────────────────────────────────
alter table "DiscussionPost" enable row level security;

drop policy if exists "dpost_select" on "DiscussionPost";
create policy "dpost_select" on "DiscussionPost"
  for select using (app_org_access("organizationId") or app_is_global_admin());

drop policy if exists "dpost_insert" on "DiscussionPost";
create policy "dpost_insert" on "DiscussionPost"
  for insert with check (app_org_access("organizationId") or app_is_global_admin());

drop policy if exists "dpost_update" on "DiscussionPost";
create policy "dpost_update" on "DiscussionPost"
  for update using (
    app_owns_user("authorId"::text)
    or app_org_write("organizationId")
    or app_is_global_admin()
  )
  with check (
    app_owns_user("authorId"::text)
    or app_org_write("organizationId")
    or app_is_global_admin()
  );

drop policy if exists "dpost_delete" on "DiscussionPost";
create policy "dpost_delete" on "DiscussionPost"
  for delete using (
    app_owns_user("authorId"::text)
    or app_org_write("organizationId")
    or app_is_global_admin()
  );

-- ── DiscussionComment (via Post) ───────────────────────────────────────
alter table "DiscussionComment" enable row level security;

drop policy if exists "dcomment_select" on "DiscussionComment";
create policy "dcomment_select" on "DiscussionComment"
  for select using (
    app_org_access((select "organizationId" from "DiscussionPost" p where p.id = "DiscussionComment"."postId"))
    or app_is_global_admin()
  );

drop policy if exists "dcomment_insert" on "DiscussionComment";
create policy "dcomment_insert" on "DiscussionComment"
  for insert with check (
    app_org_access((select "organizationId" from "DiscussionPost" p where p.id = "DiscussionComment"."postId"))
    or app_is_global_admin()
  );

drop policy if exists "dcomment_update" on "DiscussionComment";
create policy "dcomment_update" on "DiscussionComment"
  for update using (
    app_owns_user("authorId"::text)
    or app_org_write((select "organizationId" from "DiscussionPost" p where p.id = "DiscussionComment"."postId"))
    or app_is_global_admin()
  )
  with check (
    app_owns_user("authorId"::text)
    or app_org_write((select "organizationId" from "DiscussionPost" p where p.id = "DiscussionComment"."postId"))
    or app_is_global_admin()
  );

drop policy if exists "dcomment_delete" on "DiscussionComment";
create policy "dcomment_delete" on "DiscussionComment"
  for delete using (
    app_owns_user("authorId"::text)
    or app_org_write((select "organizationId" from "DiscussionPost" p where p.id = "DiscussionComment"."postId"))
    or app_is_global_admin()
  );

-- ── DiscussionVote (via Post/Comment) ──────────────────────────────────
alter table "DiscussionVote" enable row level security;

drop policy if exists "dvote_select" on "DiscussionVote";
create policy "dvote_select" on "DiscussionVote"
  for select using (
    app_owns_user("userId"::text)
    or (
      app_org_access((select "organizationId" from "DiscussionPost" p where p.id = "DiscussionVote"."postId"))
      or app_org_access((select "organizationId" from "DiscussionPost" p join "DiscussionComment" c on c."postId" = p.id where c.id = "DiscussionVote"."commentId"))
    )
  );

drop policy if exists "dvote_insert" on "DiscussionVote";
create policy "dvote_insert" on "DiscussionVote"
  for insert with check (
    app_owns_user("userId"::text)
    and (
      ("postId" is not null and app_org_access((select "organizationId" from "DiscussionPost" p where p.id = "DiscussionVote"."postId")))
      or (
        "commentId" is not null
        and app_org_access((select p."organizationId" from "DiscussionComment" c join "DiscussionPost" p on p.id = c."postId" where c.id = "DiscussionVote"."commentId"))
      )
    )
  );

drop policy if exists "dvote_delete" on "DiscussionVote";
create policy "dvote_delete" on "DiscussionVote"
  for delete using (app_owns_user("userId"::text));

-- ── DiscussionReaction (via Post/Comment) ──────────────────────────────
alter table "DiscussionReaction" enable row level security;

drop policy if exists "dreact_select" on "DiscussionReaction";
create policy "dreact_select" on "DiscussionReaction"
  for select using (
    app_owns_user("userId"::text)
    or (
      app_org_access((select "organizationId" from "DiscussionPost" p where p.id = "DiscussionReaction"."postId"))
      or app_org_access((select "organizationId" from "DiscussionPost" p join "DiscussionComment" c on c."postId" = p.id where c.id = "DiscussionReaction"."commentId"))
    )
  );

drop policy if exists "dreact_insert" on "DiscussionReaction";
create policy "dreact_insert" on "DiscussionReaction"
  for insert with check (
    app_owns_user("userId"::text)
    and (
      ("postId" is not null and app_org_access((select "organizationId" from "DiscussionPost" p where p.id = "DiscussionReaction"."postId")))
      or (
        "commentId" is not null
        and app_org_access((select p."organizationId" from "DiscussionComment" c join "DiscussionPost" p on p.id = c."postId" where c.id = "DiscussionReaction"."commentId"))
      )
    )
  );

drop policy if exists "dreact_delete" on "DiscussionReaction";
create policy "dreact_delete" on "DiscussionReaction"
  for delete using (app_owns_user("userId"::text));

-- ── DiscussionMention (via Post) ───────────────────────────────────────
alter table "DiscussionMention" enable row level security;

drop policy if exists "dmention_select" on "DiscussionMention";
create policy "dmention_select" on "DiscussionMention"
  for select using (
    app_org_access((select "organizationId" from "DiscussionPost" p where p.id = "DiscussionMention"."postId"))
  );

drop policy if exists "dmention_insert" on "DiscussionMention";
create policy "dmention_insert" on "DiscussionMention"
  for insert with check (
    app_org_access((select "organizationId" from "DiscussionPost" p where p.id = "DiscussionMention"."postId"))
  );

drop policy if exists "dmention_delete" on "DiscussionMention";
create policy "dmention_delete" on "DiscussionMention"
  for delete using (
    app_org_access((select "organizationId" from "DiscussionPost" p where p.id = "DiscussionMention"."postId"))
  );

-- ── DiscussionConversation ─────────────────────────────────────────────
alter table "DiscussionConversation" enable row level security;

drop policy if exists "dconv_select" on "DiscussionConversation";
create policy "dconv_select" on "DiscussionConversation"
  for select using (
    rls_conversation_member(id::text)
    or app_owns_user("createdById"::text)
    or app_is_global_admin()
  );

drop policy if exists "dconv_insert" on "DiscussionConversation";
create policy "dconv_insert" on "DiscussionConversation"
  for insert with check (
    (app_org_access("organizationId") and app_owns_user("createdById"::text))
    or app_org_write("organizationId")
    or app_is_global_admin()
  );

drop policy if exists "dconv_update" on "DiscussionConversation";
create policy "dconv_update" on "DiscussionConversation"
  for update using (
    rls_conversation_member(id::text)
    or app_owns_user("createdById"::text)
    or app_org_write("organizationId")
    or app_is_global_admin()
  )
  with check (
    rls_conversation_member(id::text)
    or app_owns_user("createdById"::text)
    or app_org_write("organizationId")
    or app_is_global_admin()
  );

drop policy if exists "dconv_delete" on "DiscussionConversation";
create policy "dconv_delete" on "DiscussionConversation"
  for delete using (
    app_owns_user("createdById"::text)
    or app_org_write("organizationId")
    or app_is_global_admin()
  );

-- ── DiscussionConversationMember (via Conversation) ────────────────────
alter table "DiscussionConversationMember" enable row level security;

drop policy if exists "dconvmember_select" on "DiscussionConversationMember";
create policy "dconvmember_select" on "DiscussionConversationMember"
  for select using (
    app_owns_user("userId"::text)
    or rls_conversation_member("conversationId")
    or app_is_global_admin()
  );

drop policy if exists "dconvmember_insert" on "DiscussionConversationMember";
create policy "dconvmember_insert" on "DiscussionConversationMember"
  for insert with check (
    (app_owns_user("userId"::text) or app_org_peer("userId"::text))
    and exists (
      select 1 from "DiscussionConversation" c
      where c.id = "DiscussionConversationMember"."conversationId"
        and app_org_access(c."organizationId")
        and (
          app_owns_user(c."createdById"::text)
          or rls_conversation_member(c.id::text)
          or app_org_write(c."organizationId")
        )
    )
  );

drop policy if exists "dconvmember_update" on "DiscussionConversationMember";
create policy "dconvmember_update" on "DiscussionConversationMember"
  for update using (
    app_owns_user("userId"::text)
    or app_org_write((select "organizationId" from "DiscussionConversation" c where c.id = "DiscussionConversationMember"."conversationId"))
    or app_is_global_admin()
  )
  with check (
    app_owns_user("userId"::text)
    or app_org_write((select "organizationId" from "DiscussionConversation" c where c.id = "DiscussionConversationMember"."conversationId"))
    or app_is_global_admin()
  );

drop policy if exists "dconvmember_delete" on "DiscussionConversationMember";
create policy "dconvmember_delete" on "DiscussionConversationMember"
  for delete using (
    app_owns_user("userId"::text)
    or app_org_write((select "organizationId" from "DiscussionConversation" c where c.id = "DiscussionConversationMember"."conversationId"))
    or app_is_global_admin()
  );

-- ── DiscussionMessage (via Conversation) ───────────────────────────────
alter table "DiscussionMessage" enable row level security;

drop policy if exists "dmessage_select" on "DiscussionMessage";
create policy "dmessage_select" on "DiscussionMessage"
  for select using (
    rls_conversation_member("conversationId")
    or app_owns_user((select c."createdById" from "DiscussionConversation" c where c.id = "DiscussionMessage"."conversationId")::text)
    or app_is_global_admin()
  );

drop policy if exists "dmessage_insert" on "DiscussionMessage";
create policy "dmessage_insert" on "DiscussionMessage"
  for insert with check (
    (
      rls_conversation_member("conversationId")
      or app_owns_user((select c."createdById" from "DiscussionConversation" c where c.id = "DiscussionMessage"."conversationId")::text)
    )
    and app_owns_user("senderId"::text)
  );

drop policy if exists "dmessage_update" on "DiscussionMessage";
create policy "dmessage_update" on "DiscussionMessage"
  for update using (
    (rls_conversation_member("conversationId") and app_owns_user("senderId"::text))
    or app_org_write((select "organizationId" from "DiscussionConversation" c where c.id = "DiscussionMessage"."conversationId"))
    or app_is_global_admin()
  )
  with check (
    (rls_conversation_member("conversationId") and app_owns_user("senderId"::text))
    or app_org_write((select "organizationId" from "DiscussionConversation" c where c.id = "DiscussionMessage"."conversationId"))
    or app_is_global_admin()
  );

drop policy if exists "dmessage_delete" on "DiscussionMessage";
create policy "dmessage_delete" on "DiscussionMessage"
  for delete using (
    app_owns_user("senderId"::text)
    or app_org_write((select "organizationId" from "DiscussionConversation" c where c.id = "DiscussionMessage"."conversationId"))
    or app_is_global_admin()
  );

-- ════════════════════════════════════════════════════════════════════════
-- 7. Notifications — strictly self-scoped.
-- ════════════════════════════════════════════════════════════════════════

alter table "Notification" enable row level security;

drop policy if exists "notification_select" on "Notification";
create policy "notification_select" on "Notification"
  for select using (app_owns_user("userId"::text));

drop policy if exists "notification_update" on "Notification";
create policy "notification_update" on "Notification"
  for update using (app_owns_user("userId"::text))
  with check (app_owns_user("userId"::text));

drop policy if exists "notification_delete" on "Notification";
create policy "notification_delete" on "Notification"
  for delete using (app_owns_user("userId"::text));

-- ════════════════════════════════════════════════════════════════════════
-- 7b. Personal draft shares — owner writes, both sides may read.
-- ════════════════════════════════════════════════════════════════════════

alter table "DraftShare" enable row level security;

drop policy if exists "draft_share_select" on "DraftShare";
create policy "draft_share_select" on "DraftShare"
  for select using (
    app_owns_user("ownerId"::text) or app_owns_user("recipientId"::text)
  );

drop policy if exists "draft_share_insert" on "DraftShare";
create policy "draft_share_insert" on "DraftShare"
  for insert with check (app_owns_user("ownerId"::text));

drop policy if exists "draft_share_update" on "DraftShare";
create policy "draft_share_update" on "DraftShare"
  for update using (app_owns_user("ownerId"::text))
  with check (app_owns_user("ownerId"::text));

drop policy if exists "draft_share_delete" on "DraftShare";
create policy "draft_share_delete" on "DraftShare"
  for delete using (app_owns_user("ownerId"::text));

-- ════════════════════════════════════════════════════════════════════════
-- 8. Support — tickets org-scoped; messages via ticket.
-- ════════════════════════════════════════════════════════════════════════

alter table "SupportTicket" enable row level security;

drop policy if exists "ticket_select" on "SupportTicket";
create policy "ticket_select" on "SupportTicket"
  for select using (app_org_access("organizationId") or app_owns_user("userId"::text));

drop policy if exists "ticket_insert" on "SupportTicket";
create policy "ticket_insert" on "SupportTicket"
  for insert with check (app_org_access("organizationId") or app_owns_user("userId"::text));

drop policy if exists "ticket_update" on "SupportTicket";
create policy "ticket_update" on "SupportTicket"
  for update using (app_org_access("organizationId"))
  with check (app_org_access("organizationId"));

drop policy if exists "ticket_delete" on "SupportTicket";
create policy "ticket_delete" on "SupportTicket"
  for delete using (app_org_write("organizationId"));

alter table "SupportTicketMessage" enable row level security;

drop policy if exists "ticketmsg_select" on "SupportTicketMessage";
create policy "ticketmsg_select" on "SupportTicketMessage"
  for select using (
    app_org_access((select "organizationId" from "SupportTicket" t where t.id = "SupportTicketMessage"."ticketId"))
    or app_owns_user("authorId"::text)
  );

drop policy if exists "ticketmsg_insert" on "SupportTicketMessage";
create policy "ticketmsg_insert" on "SupportTicketMessage"
  for insert with check (
    (
      app_owns_user("authorId"::text)
      and exists (
        select 1 from "SupportTicket" t
        where t.id = "SupportTicketMessage"."ticketId"
          and (
            (t."organizationId" is not null and app_org_access(t."organizationId"))
            or app_owns_user(t."userId"::text)
          )
      )
    )
    or exists (
      select 1 from "SupportTicket" t
      where t.id = "SupportTicketMessage"."ticketId"
        and t."organizationId" is not null
        and app_org_write(t."organizationId")
    )
    or app_is_global_admin()
  );

drop policy if exists "ticketmsg_delete" on "SupportTicketMessage";
create policy "ticketmsg_delete" on "SupportTicketMessage"
  for delete using (app_owns_user("authorId"::text));

-- ════════════════════════════════════════════════════════════════════════
-- 9. PasswordReset — self + org managers (recovery links are org-scoped).
-- ════════════════════════════════════════════════════════════════════════

alter table "password_resets" enable row level security;

drop policy if exists "pr_select" on "password_resets";
create policy "pr_select" on "password_resets"
  for select using (
    app_owns_user("target_user_id"::text)
    or app_org_write("organization_id")
    or app_is_global_admin()
  );

drop policy if exists "pr_insert" on "password_resets";
create policy "pr_insert" on "password_resets"
  for insert with check (
    app_owns_user("target_user_id"::text)
    or app_org_write("organization_id")
  );

drop policy if exists "pr_update" on "password_resets";
create policy "pr_update" on "password_resets"
  for update using (app_owns_user("target_user_id"::text) or app_org_write("organization_id"))
  with check (app_owns_user("target_user_id"::text) or app_org_write("organization_id"));

drop policy if exists "pr_delete" on "password_resets";
create policy "pr_delete" on "password_resets"
  for delete using (app_org_write("organization_id"));

-- ════════════════════════════════════════════════════════════════════════
-- 10. SecurityAuditLog — managers + global admins only.
-- ════════════════════════════════════════════════════════════════════════

alter table "SecurityAuditLog" enable row level security;

drop policy if exists "audit_select" on "SecurityAuditLog";
create policy "audit_select" on "SecurityAuditLog"
  for select using (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "audit_insert" on "SecurityAuditLog";
create policy "audit_insert" on "SecurityAuditLog"
  for insert with check (app_org_access("organizationId") or app_is_global_admin());

-- ════════════════════════════════════════════════════════════════════════
-- 11. Testsolve — sessions self + org; responses/overall via session.
-- ════════════════════════════════════════════════════════════════════════

alter table "TestsolveSession" enable row level security;

drop policy if exists "tsession_select" on "TestsolveSession";
create policy "tsession_select" on "TestsolveSession"
  for select using (
    app_owns_user("userId"::text)
    or app_org_access((select "organizationId" from "tests" t where t.id = "TestsolveSession"."examId"))
  );

drop policy if exists "tsession_insert" on "TestsolveSession";
create policy "tsession_insert" on "TestsolveSession"
  for insert with check (
    app_owns_user("userId"::text)
    or app_org_access((select "organizationId" from "tests" t where t.id = "TestsolveSession"."examId"))
  );

drop policy if exists "tsession_update" on "TestsolveSession";
create policy "tsession_update" on "TestsolveSession"
  for update using (
    app_owns_user("userId"::text)
    or app_org_access((select "organizationId" from "tests" t where t.id = "TestsolveSession"."examId"))
  )
  with check (
    app_owns_user("userId"::text)
    or app_org_access((select "organizationId" from "tests" t where t.id = "TestsolveSession"."examId"))
  );

drop policy if exists "tsession_delete" on "TestsolveSession";
create policy "tsession_delete" on "TestsolveSession"
  for delete using (app_org_write((select "organizationId" from "tests" t where t.id = "TestsolveSession"."examId")));

alter table "TestsolveProblemResponse" enable row level security;

drop policy if exists "tresponse_select" on "TestsolveProblemResponse";
create policy "tresponse_select" on "TestsolveProblemResponse"
  for select using (
    app_org_access((select "organizationId" from "tests" t join "TestsolveSession" s on s."examId" = t.id where s.id = "TestsolveProblemResponse"."sessionId"))
    or app_owns_user((select "userId" from "TestsolveSession" s where s.id = "TestsolveProblemResponse"."sessionId")::text)
  );

drop policy if exists "tresponse_insert" on "TestsolveProblemResponse";
create policy "tresponse_insert" on "TestsolveProblemResponse"
  for insert with check (
    app_owns_user((select "userId" from "TestsolveSession" s where s.id = "TestsolveProblemResponse"."sessionId")::text)
  );

drop policy if exists "tresponse_update" on "TestsolveProblemResponse";
create policy "tresponse_update" on "TestsolveProblemResponse"
  for update using (
    app_owns_user((select "userId" from "TestsolveSession" s where s.id = "TestsolveProblemResponse"."sessionId")::text)
  )
  with check (
    app_owns_user((select "userId" from "TestsolveSession" s where s.id = "TestsolveProblemResponse"."sessionId")::text)
  );

drop policy if exists "tresponse_delete" on "TestsolveProblemResponse";
create policy "tresponse_delete" on "TestsolveProblemResponse"
  for delete using (
    app_owns_user((select "userId" from "TestsolveSession" s where s.id = "TestsolveProblemResponse"."sessionId")::text)
  );

alter table "TestsolveOverall" enable row level security;

drop policy if exists "toverall_select" on "TestsolveOverall";
create policy "toverall_select" on "TestsolveOverall"
  for select using (
    app_org_access((select "organizationId" from "tests" t join "TestsolveSession" s on s."examId" = t.id where s.id = "TestsolveOverall"."sessionId"))
    or app_owns_user((select "userId" from "TestsolveSession" s where s.id = "TestsolveOverall"."sessionId")::text)
  );

drop policy if exists "toverall_insert" on "TestsolveOverall";
create policy "toverall_insert" on "TestsolveOverall"
  for insert with check (
    app_owns_user((select "userId" from "TestsolveSession" s where s.id = "TestsolveOverall"."sessionId")::text)
  );

drop policy if exists "toverall_update" on "TestsolveOverall";
create policy "toverall_update" on "TestsolveOverall"
  for update using (
    app_owns_user((select "userId" from "TestsolveSession" s where s.id = "TestsolveOverall"."sessionId")::text)
  )
  with check (
    app_owns_user((select "userId" from "TestsolveSession" s where s.id = "TestsolveOverall"."sessionId")::text)
  );

drop policy if exists "toverall_delete" on "TestsolveOverall";
create policy "toverall_delete" on "TestsolveOverall"
  for delete using (
    app_owns_user((select "userId" from "TestsolveSession" s where s.id = "TestsolveOverall"."sessionId")::text)
  );

-- ════════════════════════════════════════════════════════════════════════
-- 12. ExamRevision (via Exam, mirroring ProblemRevision) + PlatformSetting.
--    Added after the original RLS pass; the RLS gate test flags any public
--    table without row-level security, so these two must be covered too.
-- ════════════════════════════════════════════════════════════════════════

alter table "ExamRevision" enable row level security;

drop policy if exists "erevision_select" on "ExamRevision";
create policy "erevision_select" on "ExamRevision"
  for select using (
    app_org_access((select "organizationId" from "tests" t where t.id = "ExamRevision"."examId"))
    or app_is_global_admin()
  );

drop policy if exists "erevision_insert" on "ExamRevision";
create policy "erevision_insert" on "ExamRevision"
  for insert with check (
    app_org_write((select "organizationId" from "tests" t where t.id = "ExamRevision"."examId"))
    or app_is_global_admin()
  );

drop policy if exists "erevision_delete" on "ExamRevision";
create policy "erevision_delete" on "ExamRevision"
  for delete using (
    app_org_write((select "organizationId" from "tests" t where t.id = "ExamRevision"."examId"))
    or app_is_global_admin()
  );

-- PlatformSetting is a platform-level singleton (owner tournament code
-- override, D6). Only the global admin (owner) may touch it directly; the
-- server reaches it through the service role, which bypasses RLS.
alter table "PlatformSetting" enable row level security;

drop policy if exists "psetting_select" on "PlatformSetting";
create policy "psetting_select" on "PlatformSetting"
  for select using (app_is_global_admin());

drop policy if exists "psetting_insert" on "PlatformSetting";
create policy "psetting_insert" on "PlatformSetting"
  for insert with check (app_is_global_admin());

drop policy if exists "psetting_update" on "PlatformSetting";
create policy "psetting_update" on "PlatformSetting"
  for update using (app_is_global_admin())
  with check (app_is_global_admin());

drop policy if exists "psetting_delete" on "PlatformSetting";
create policy "psetting_delete" on "PlatformSetting"
  for delete using (app_is_global_admin());

-- Organizer event directory retained for the archived admin surface. Exams
-- remain the V2 work surface; these rows are still org-scoped.
alter table "Tournament" enable row level security;

drop policy if exists "tournament_select" on "Tournament";
create policy "tournament_select" on "Tournament"
  for select using (app_org_access("organizationId") or app_is_global_admin());

drop policy if exists "tournament_insert" on "Tournament";
create policy "tournament_insert" on "Tournament"
  for insert with check (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "tournament_update" on "Tournament";
create policy "tournament_update" on "Tournament"
  for update using (app_org_write("organizationId") or app_is_global_admin())
  with check (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "tournament_delete" on "Tournament";
create policy "tournament_delete" on "Tournament"
  for delete using (app_org_write("organizationId") or app_is_global_admin());

alter table "TournamentRound" enable row level security;

drop policy if exists "round_select" on "TournamentRound";
create policy "round_select" on "TournamentRound"
  for select using (
    app_org_access((select "organizationId" from "Tournament" t where t.id = "TournamentRound"."tournamentId"))
    or app_is_global_admin()
  );

drop policy if exists "round_insert" on "TournamentRound";
create policy "round_insert" on "TournamentRound"
  for insert with check (
    app_org_write((select "organizationId" from "Tournament" t where t.id = "TournamentRound"."tournamentId"))
    or app_is_global_admin()
  );

drop policy if exists "round_update" on "TournamentRound";
create policy "round_update" on "TournamentRound"
  for update using (
    app_org_write((select "organizationId" from "Tournament" t where t.id = "TournamentRound"."tournamentId"))
    or app_is_global_admin()
  )
  with check (
    app_org_write((select "organizationId" from "Tournament" t where t.id = "TournamentRound"."tournamentId"))
    or app_is_global_admin()
  );

drop policy if exists "round_delete" on "TournamentRound";
create policy "round_delete" on "TournamentRound"
  for delete using (
    app_org_write((select "organizationId" from "Tournament" t where t.id = "TournamentRound"."tournamentId"))
    or app_is_global_admin()
  );

-- ReviewAttempt (§7.6): one graded attempt per reviewer per problem.
alter table "ReviewAttempt" enable row level security;

drop policy if exists "review_attempt_select" on "ReviewAttempt";
create policy "review_attempt_select" on "ReviewAttempt"
  for select using (app_org_access("organizationId") or app_is_global_admin());

drop policy if exists "review_attempt_insert" on "ReviewAttempt";
create policy "review_attempt_insert" on "ReviewAttempt"
  for insert with check (
    (app_org_access("organizationId") and app_owns_user("userId"::text))
    or app_org_write("organizationId")
    or app_is_global_admin()
  );

drop policy if exists "review_attempt_update" on "ReviewAttempt";
create policy "review_attempt_update" on "ReviewAttempt"
  for update using (
    (app_org_access("organizationId") and app_owns_user("userId"::text))
    or app_org_write("organizationId")
    or app_is_global_admin()
  )
  with check (
    (app_org_access("organizationId") and app_owns_user("userId"::text))
    or app_org_write("organizationId")
    or app_is_global_admin()
  );

drop policy if exists "review_attempt_delete" on "ReviewAttempt";
create policy "review_attempt_delete" on "ReviewAttempt"
  for delete using (
    (app_org_access("organizationId") and app_owns_user("userId"::text))
    or app_org_write("organizationId")
    or app_is_global_admin()
  );

-- ScoutConversation (§9.3): a member's own rolling Scout history.
alter table "ScoutConversation" enable row level security;

drop policy if exists "scout_conversation_select" on "ScoutConversation";
create policy "scout_conversation_select" on "ScoutConversation"
  for select using (app_owns_user("userId") or app_is_global_admin());

drop policy if exists "scout_conversation_insert" on "ScoutConversation";
create policy "scout_conversation_insert" on "ScoutConversation"
  for insert with check (app_owns_user("userId") or app_is_global_admin());

drop policy if exists "scout_conversation_update" on "ScoutConversation";
create policy "scout_conversation_update" on "ScoutConversation"
  for update using (app_owns_user("userId") or app_is_global_admin())
  with check (app_owns_user("userId") or app_is_global_admin());

drop policy if exists "scout_conversation_delete" on "ScoutConversation";
create policy "scout_conversation_delete" on "ScoutConversation"
  for delete using (app_owns_user("userId") or app_is_global_admin());

-- ScoutTurn / ScoutReport (durable turns and user reports): a member's own
-- rows only. Both are append-only logs: no update or delete policy is defined,
-- so a turn or a report cannot be rewritten after the fact.
alter table "ScoutTurn" enable row level security;

drop policy if exists "scout_turn_select" on "ScoutTurn";
create policy "scout_turn_select" on "ScoutTurn"
  for select using (app_owns_user("userId") or app_is_global_admin());

drop policy if exists "scout_turn_insert" on "ScoutTurn";
create policy "scout_turn_insert" on "ScoutTurn"
  for insert with check (app_owns_user("userId") or app_is_global_admin());

alter table "ScoutReport" enable row level security;

drop policy if exists "scout_report_select" on "ScoutReport";
create policy "scout_report_select" on "ScoutReport"
  for select using (app_owns_user("userId") or app_is_global_admin());

drop policy if exists "scout_report_insert" on "ScoutReport";
create policy "scout_report_insert" on "ScoutReport"
  for insert with check (app_owns_user("userId") or app_is_global_admin());

-- WorkspaceInvite (new-workspace team invitations).
alter table "WorkspaceInvite" enable row level security;

drop policy if exists "workspace_invite_select" on "WorkspaceInvite";
create policy "workspace_invite_select" on "WorkspaceInvite"
  for select using (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "workspace_invite_insert" on "WorkspaceInvite";
create policy "workspace_invite_insert" on "WorkspaceInvite"
  for insert with check (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "workspace_invite_update" on "WorkspaceInvite";
create policy "workspace_invite_update" on "WorkspaceInvite"
  for update using (app_org_write("organizationId") or app_is_global_admin())
  with check (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "workspace_invite_delete" on "WorkspaceInvite";
create policy "workspace_invite_delete" on "WorkspaceInvite"
  for delete using (app_org_write("organizationId") or app_is_global_admin());

-- ── Blind search tokens (org-scoped reads, manager writes) ──────────────
alter table "ProblemSearchToken" enable row level security;

drop policy if exists "search_token_select" on "ProblemSearchToken";
create policy "search_token_select" on "ProblemSearchToken"
  for select using (app_org_access("organizationId") or app_is_global_admin());

drop policy if exists "search_token_insert" on "ProblemSearchToken";
create policy "search_token_insert" on "ProblemSearchToken"
  for insert with check (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "search_token_update" on "ProblemSearchToken";
create policy "search_token_update" on "ProblemSearchToken"
  for update using (app_org_write("organizationId") or app_is_global_admin())
  with check (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "search_token_delete" on "ProblemSearchToken";
create policy "search_token_delete" on "ProblemSearchToken"
  for delete using (app_org_write("organizationId") or app_is_global_admin());

-- ── Revision-bound approval: exam pin exceptions (manager writes) ───────
alter table "ExamPinException" enable row level security;

drop policy if exists "exam_pin_exception_select" on "ExamPinException";
create policy "exam_pin_exception_select" on "ExamPinException"
  for select using (app_org_access("organizationId") or app_is_global_admin());

drop policy if exists "exam_pin_exception_insert" on "ExamPinException";
create policy "exam_pin_exception_insert" on "ExamPinException"
  for insert with check (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "exam_pin_exception_update" on "ExamPinException";
create policy "exam_pin_exception_update" on "ExamPinException"
  for update using (app_org_write("organizationId") or app_is_global_admin())
  with check (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "exam_pin_exception_delete" on "ExamPinException";
create policy "exam_pin_exception_delete" on "ExamPinException"
  for delete using (app_org_write("organizationId") or app_is_global_admin());
