-- RLS helper lockdown — closes the SECURITY DEFINER RPC hole the Supabase
-- linter flags (anon_security_definer_function_executable).
--
-- The six app_* helpers are SECURITY DEFINER on purpose: policy expressions
-- call them to read "User" / "OrganizationMembership", and an INVOKER read of
-- OrganizationMembership from inside one of its own policies would recurse
-- into that table's policies (infinite recursion) or depend on table grants
-- the calling role may not hold. Supabase's default function privilege is
-- `GRANT EXECUTE ... TO PUBLIC`, which is exactly right for policy plumbing —
-- but it also means every helper is reachable as a bare RPC from the exposed
-- PostgREST surface (`/rest/v1/rpc/app_org_access?org_id=…`) without signing
-- in. The helpers leak no rows themselves (booleans / one id), yet they make
-- org membership a yes/no oracle for any org id, which is not something an
-- anonymous caller should be able to query at all.
--
-- Who must still be able to EXECUTE them:
--   * the function owner (postgres/service role) — always retains EXECUTE;
--   * app_user — the least-privilege app role (supabase/app-user-role.sql):
--     under an RLS-enforced connection every policy expression calls the
--     helpers as app_user, and Postgres checks EXECUTE at call time;
--   * rls_test — the CI gate role (src/__tests__/rls.test.js) does the same.
--
-- Who loses it: PUBLIC (the Supabase default) and with it anon /
-- authenticated, which hold no EXECUTE grant of their own — they inherit
-- PUBLIC's. PostgREST then answers helper RPCs with a permission error
-- instead of executing a SECURITY DEFINER function for an anonymous caller.
--
-- Every grant/revoke below is guarded on the role existing: this file is
-- re-applied on every boot by db-setup.js against three kinds of databases
-- (Supabase prod, where app_user may not be provisioned yet and rls_test
-- never exists; plain Postgres in CI, where anon/authenticated do not exist;
-- and the throwaway db-setup test database). Unconditional statements would
-- abort the whole boot chain on two of the three.
--
-- Idempotent: safe to re-run (matches every other RLS migration here).

-- ── 1. Keep policy evaluation working ───────────────────────────────────

do $do$
begin
  if exists (select 1 from pg_roles where rolname = 'app_user') then
    grant execute on function public.app_current_user_id() to app_user;
    grant execute on function public.app_is_global_admin() to app_user;
    grant execute on function public.app_org_access(text) to app_user;
    grant execute on function public.app_org_write(text) to app_user;
    grant execute on function public.app_owns_user(text) to app_user;
    grant execute on function public.app_org_peer(text) to app_user;
  end if;
  if exists (select 1 from pg_roles where rolname = 'rls_test') then
    grant execute on function public.app_current_user_id() to rls_test;
    grant execute on function public.app_is_global_admin() to rls_test;
    grant execute on function public.app_org_access(text) to rls_test;
    grant execute on function public.app_org_write(text) to rls_test;
    grant execute on function public.app_owns_user(text) to rls_test;
    grant execute on function public.app_org_peer(text) to rls_test;
  end if;
end
$do$;

-- ── 2. Close the anonymous RPC surface ──────────────────────────────────

-- PUBLIC is the grant that actually exposes the helpers (Supabase defaults
-- functions to PUBLIC EXECUTE); revoking it works on every Postgres.
revoke execute on function public.app_current_user_id() from public;
revoke execute on function public.app_is_global_admin() from public;
revoke execute on function public.app_org_access(text) from public;
revoke execute on function public.app_org_write(text) from public;
revoke execute on function public.app_owns_user(text) from public;
revoke execute on function public.app_org_peer(text) from public;

-- anon/authenticated exist only on Supabase; belt-and-braces there so a
-- future `grant execute ... to public` cannot silently re-expose the RPCs.
do $do$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.app_current_user_id() from anon;
    revoke execute on function public.app_is_global_admin() from anon;
    revoke execute on function public.app_org_access(text) from anon;
    revoke execute on function public.app_org_write(text) from anon;
    revoke execute on function public.app_owns_user(text) from anon;
    revoke execute on function public.app_org_peer(text) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.app_current_user_id() from authenticated;
    revoke execute on function public.app_is_global_admin() from authenticated;
    revoke execute on function public.app_org_access(text) from authenticated;
    revoke execute on function public.app_org_write(text) from authenticated;
    revoke execute on function public.app_owns_user(text) from authenticated;
    revoke execute on function public.app_org_peer(text) from authenticated;
  end if;
end
$do$;

-- ── 3. Hard fail if a helper is still callable without a session ────────
-- The gate the linter checks, enforced at deploy time: db-setup.js applies
-- this file on every boot, so a future app_* helper added without the grants
-- above (or a Supabase-side default-privilege change) fails the deploy loudly
-- instead of reopening the hole silently. On Supabase the check is anon; on
-- plain Postgres (no anon role) it falls back to PUBLIC, whose revoke above
-- is the effective gate there.
do $do$
declare
  leaked text;
  probe_role text;
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    probe_role := 'anon';
  else
    probe_role := 'public';
  end if;
  select string_agg(p.proname, ', ')
    into leaked
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname like 'app_%'
      and has_function_privilege(probe_role, p.oid, 'execute');
  if leaked is not null then
    raise exception
      'rls_hardening: % can still EXECUTE the SECURITY DEFINER helpers (%) — grant app_* helpers to app_user/rls_test and revoke PUBLIC after creating any new helper',
      probe_role, leaked;
  end if;
end
$do$;
