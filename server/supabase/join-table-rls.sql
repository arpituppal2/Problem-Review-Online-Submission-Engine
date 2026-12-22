-- Idempotent: enable RLS on Prisma implicit join tables created by db push,
-- and pin their posture with an explicit policy.
--
-- Prisma connects as the service role (bypasses RLS), so the app is
-- unaffected; this table exists to be unreachable by every OTHER surface —
-- Supabase PostgREST/anon, and any direct SQL session that is not the table
-- owner. RLS enabled with zero policies already denies all of those, but
-- that denial is an accident of emptiness: one future INSERT/SELECT policy
-- added for convenience silently opens the whole table. The explicit
-- deny-all below makes the intent load-bearing and greppable.
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = '_ProblemToExam' AND c.relkind = 'r'
  ) THEN
    EXECUTE 'ALTER TABLE "_ProblemToExam" ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "jointable_deny_all" ON "_ProblemToExam"';
    -- FOR ALL with USING/WITH CHECK (false): no role outside the service
    -- connection can select, insert, update, or delete any row.
    EXECUTE 'CREATE POLICY "jointable_deny_all" ON "_ProblemToExam" FOR ALL USING (false) WITH CHECK (false)';
  END IF;

  -- _prisma_migrations ships RLS-enabled with zero policies: a deny-all by
  -- accident of emptiness, which is exactly the posture this file exists to
  -- make load-bearing. Migrations run as the table owner (RLS bypassed), so
  -- this changes nothing for deploys — it only pins the intent for the
  -- PostgREST/anon surface and satisfies the linter's rls_enabled_no_policy.
  IF EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = '_prisma_migrations' AND c.relkind = 'r'
  ) THEN
    EXECUTE 'ALTER TABLE "_prisma_migrations" ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "prisma_migrations_deny_all" ON "_prisma_migrations"';
    EXECUTE 'CREATE POLICY "prisma_migrations_deny_all" ON "_prisma_migrations" FOR ALL USING (false) WITH CHECK (false)';
  END IF;
END $$;
