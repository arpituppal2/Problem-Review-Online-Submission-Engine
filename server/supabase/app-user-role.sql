-- Least-privilege role for the Express/Prisma app so row-level security
-- actually ENFORCES in production.
--
-- The app currently connects as the postgres/service role, which has BYPASSRLS
-- and therefore skips every policy in migrations/*_rls_policies. That makes the
-- (correct, well-tested) policies a bypassed safety net. This role has
-- nobypassrls and only table-level DML, so every query the app runs is filtered
-- by the policies — the defense-in-depth the app believes it already has.
--
-- Run ONCE as postgres in the Supabase SQL editor. Then point DATABASE_URL at
-- this role and keep DIRECT_URL on the privileged postgres role for schema
-- changes (see PROSE-V2-HOOKUP.md). Re-running is idempotent.
--
-- SECURITY: replace CHANGE_ME_STRONG_PASSWORD with a real password and never
-- commit it. The runtime connection string then becomes (session pooler, NO
-- ?pgbouncer=true / connection_limit=1 — that mode is for serverless):
--   postgresql://app_user:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres
-- Set it as RLS_DATABASE_URL (NOT DATABASE_URL — the privileged postgres role
-- stays on DATABASE_URL for unauthenticated flows and migrations).

do $do$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_user') then
    create role app_user
      login
      password 'CHANGE_ME_STRONG_PASSWORD'
      nosuperuser
      noinherit
      nocreaterole
      nocreatedb
      noreplication
      nobypassrls;
  end if;
end
$do$;

-- Re-running updates the password without recreating the role.
alter role app_user password 'CHANGE_ME_STRONG_PASSWORD';

-- RLS is the gate; these grants only open the surface. Table-level DML plus
-- sequences is everything Prisma needs to run the app — nothing DDL, nothing
-- on other schemas.
grant usage on schema public to app_user;
grant select, insert, update, delete on all tables in schema public to app_user;
grant usage, select on all sequences in schema public to app_user;

-- Keep grants current as future migrations add tables (db push runs as the
-- privileged role, so default privileges attach to those new tables).
alter default privileges in schema public grant select, insert, update, delete on tables to app_user;
alter default privileges in schema public grant usage, select on sequences to app_user;
