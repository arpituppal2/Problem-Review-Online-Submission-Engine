// Deploy-time db:setup regression gate.
//
// The production deploy runs `npm run db:setup` (server/src/scripts/db-setup.js)
// on every boot: pgvector extension → prisma db push → RLS policies → registry
// vectors. Two historical regressions are guarded here:
//   1. the pgvector `embedding vector(1536)` column used to be dropped by
//      `db push --accept-data-loss` (it was drift not owned by the schema) —
//      it must be created AND survive a second (redeploy) run;
//   2. RLS policies/helpers and the HNSW index must actually be applied.
//
// Runs against a throwaway database on a pgvector-capable Postgres so it can
// never interfere with the other (parallel) test files. Skips (passes
// vacuously) when Postgres is unreachable or pgvector is unavailable.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;

const adminUrl = process.env.DIRECT_URL || process.env.DATABASE_URL;
const dbName = `db_setup_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
const root = resolve(fileURLToPath(import.meta.url), '..', '..', '..');
const script = join(root, 'src', 'scripts', 'db-setup.js');

const hasDb = async () => {
  if (!adminUrl) return false;
  const p = new Pool({ connectionString: adminUrl, connectionTimeoutMillis: 2000 });
  try {
    await p.query('select 1');
    await p.end();
    return true;
  } catch {
    await p.end().catch(() => {});
    return false;
  }
};

const hasVector = async () => {
  const p = new Pool({ connectionString: adminUrl, connectionTimeoutMillis: 2000 });
  try {
    const res = await p.query("select 1 from pg_available_extensions where name = 'vector'");
    await p.end();
    return res.rowCount > 0;
  } catch {
    await p.end().catch(() => {});
    return false;
  }
};

const dbReady = (await hasDb()) && (await hasVector());
const describeDb = dbReady ? describe : describe.skip;

const swapDbName = (url, name) => url.replace(/\/[^/]+$/, `/${name}`);

describeDb('deploy-time db:setup invariants', () => {
  let testUrl;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: adminUrl, connectionTimeoutMillis: 5000 });
    await admin.query(`create database "${dbName}"`);
    await admin.end();
    testUrl = swapDbName(adminUrl, dbName);
  }, 30000);

  afterAll(async () => {
    const admin = new Pool({ connectionString: adminUrl, connectionTimeoutMillis: 5000 });
    await admin.query(`drop database if exists "${dbName}" with (force)`).catch(() => {});
    await admin.end().catch(() => {});
  }, 30000);

  const runDbSetup = (url) =>
    spawnSync('node', [script], {
      env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url },
      encoding: 'utf8',
    });

  const columnExists = async (pool) => {
    const res = await pool.query(
      `select data_type from information_schema.columns
       where table_name = 'ProblemEmbedding' and column_name = 'embedding'`
    );
    return res.rowCount > 0;
  };

  it('db:setup creates schema, RLS, and the HNSW index', async () => {
    const result = runDbSetup(testUrl);
    expect(result.status).toBe(0);

    const pool = new Pool({ connectionString: testUrl, connectionTimeoutMillis: 5000 });
    try {
      // vector column exists
      expect(await columnExists(pool)).toBe(true);
      // RLS helpers exist
      const helpers = await pool.query(
        `select count(*)::int as n from pg_proc
         where proname in ('app_org_access', 'app_org_write', 'app_is_global_admin')`
      );
      expect(helpers.rows[0].n).toBe(3);
      // The SECURITY DEFINER helpers are not callable by the public (the
      // 20261001000000_rls_hardening tripwire). The extensions-schema placement
      // is asserted nowhere here: on this throwaway plain-Postgres database
      // there is no `extensions` schema, so vector correctly installs into
      // public (the Supabase-only placement lives in registry-vectors.sql).
      const anonCallable = await pool.query(
        `select p.proname
         from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public'
           and p.proname like 'app_%'
           and has_function_privilege('public', p.oid, 'execute')`
      );
      expect(anonCallable.rows.map((r) => r.proname)).toEqual([]);
      // policies actually applied (subteam + live + testsolve invite tables covered)
      const policies = await pool.query(
        `select count(*)::int as n from pg_policies where schemaname = 'public'`
      );
      expect(policies.rows[0].n).toBeGreaterThan(100);
      const inviteRls = await pool.query(
        `select c.relrowsecurity as enabled,
                (select count(*)::int from pg_policies p where p.tablename = 'TestsolveInvite') as policies
         from pg_class c
         where c.relname = 'TestsolveInvite'`
      );
      expect(inviteRls.rows[0].enabled).toBe(true);
      expect(inviteRls.rows[0].policies).toBeGreaterThanOrEqual(4);
      // Both registry and external-corpus HNSW indexes exist
      const idx = await pool.query(
        `select indexname from pg_indexes where indexname like '%hnsw%' order by indexname`
      );
      expect(idx.rows.map((row) => row.indexname)).toEqual(
        expect.arrayContaining([
          'ProblemEmbedding_embedding_hnsw_idx',
          'ExternalProblem_structuralVec_hnsw_idx',
        ])
      );
    } finally {
      await pool.end();
    }
  });

  it('redeploy (second db:setup run) does not drop the vector column', async () => {
    const result = runDbSetup(testUrl);
    expect(result.status).toBe(0);
    const pool = new Pool({ connectionString: testUrl, connectionTimeoutMillis: 5000 });
    try {
      expect(await columnExists(pool)).toBe(true);
    } finally {
      await pool.end();
    }
  });
});
