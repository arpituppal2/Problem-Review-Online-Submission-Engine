// Tripwire: the Prisma implicit join table `_ProblemToExam` must be RLS-
// enabled with an explicit deny-all, so its posture is deliberate rather
// than an accident of having no policies. If a future migration or join-
// table change adds a permissive policy here, this fails loudly instead of
// quietly opening the join table to the PostgREST/anon surface.
//
// Runs against whatever DATABASE_URL points at; skips (vacuously) without a
// reachable Postgres, like the rest of the RLS gates.

import { describe, it, expect } from 'vitest';
import pg from 'pg';

const { Pool } = pg;
const url = process.env.DATABASE_URL || process.env.DIRECT_URL;

const hasDb = async () => {
  if (!url) return false;
  const p = new Pool({ connectionString: url, connectionTimeoutMillis: 2000 });
  try {
    await p.query('select 1');
    await p.end();
    return true;
  } catch {
    await p.end().catch(() => {});
    return false;
  }
};

const dbReady = await hasDb();
const describeDb = dbReady ? describe : describe.skip;

describeDb('join-table RLS posture', () => {
  it('keeps _ProblemToExam sealed behind an explicit deny-all', async () => {
    const p = new Pool({ connectionString: url, connectionTimeoutMillis: 2000 });
    try {
      const table = await p.query(
        `SELECT relrowsecurity AS rls FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname = '_ProblemToExam' AND c.relkind = 'r'`
      );
      if (table.rowCount === 0) {
        throw new Error(
          '_ProblemToExam does not exist — run db:setup. The join table must exist ' +
          'with its deny-all policy, not be absent, or the tripwire is guarding nothing.'
        );
      }
      expect(table.rows[0].rls).toBe(true);

      const policies = await p.query(
        `SELECT policyname, cmd, qual, with_check FROM pg_policies
         WHERE schemaname = 'public' AND tablename = '_ProblemToExam'`
      );
      const denyAll = policies.rows.filter(
        (r) => r.policyname === 'jointable_deny_all' && r.cmd === 'ALL' &&
               r.qual === 'false' && r.with_check === 'false'
      );
      expect(
        denyAll.length,
        '_ProblemToExam has RLS but no explicit deny-all policy — the implicit ' +
        'deny is one added policy away from silently opening the join table.'
      ).toBe(1);

      const permissive = policies.rows.filter(
        (r) => r.policyname !== 'jointable_deny_all'
      );
      expect(
        permissive,
        permissive.length
          ? `Unexpected policies on _ProblemToExam: ${permissive.map((r) => r.policyname).join(', ')} — ` +
            'the join table is deny-all by design; extend savedViews-style tables instead.'
          : ''
      ).toEqual([]);
    } finally {
      await p.end().catch(() => {});
    }
  });
});
