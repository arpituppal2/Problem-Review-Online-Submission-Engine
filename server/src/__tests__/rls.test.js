// E2 — RLS org-isolation gate.
//
// Applies the RLS migration (server/prisma/migrations/*_rls_policies) to a
// live Postgres, then impersonates Supabase JWTs by setting the
// request.jwt.claims GUC (the same mechanism Supabase's auth.uid() reads)
// and asserts:
//   1. an approved member can read rows in their org only
//   2. a prose_manager can write in their org only
//   3. a non-member / cross-org user sees nothing
//   4. global admin (User.isAdmin) can read everything
//   5. every app table has RLS enabled
//
// RLS is bypassed for superusers/table owners, so fixtures are seeded as
// postgres (admin pool) and every assertion runs as a dedicated non-superuser
// role `rls_test` (gate pool) — the only way the policies are actually
// exercised. Skips (passes vacuously) when no Postgres is reachable; CI runs
// it against its Postgres service container.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

const { Pool } = pg;

const url = process.env.DATABASE_URL || process.env.DIRECT_URL;
const withRole = (connectionString, username, password) => {
  const parsed = new URL(connectionString);
  parsed.username = username;
  parsed.password = password;
  return parsed.toString();
};
const gateUrl = url ? withRole(url, 'rls_test', 'rls_test') : null;
// Server-package-relative: the suite is invoked from the repo root.
const SERVER_ROOT = new URL('../..', import.meta.url).pathname;
const RLS_DIR = join(SERVER_ROOT, 'prisma', 'migrations');
// Every migration that enables RLS, in apply order. The gate must apply ALL
// of them or a fresh DB fails the "every app table has RLS" assertion, so
// select by content (migration.sql contains ENABLE ROW LEVEL SECURITY)
// instead of a hand-maintained name regex that silently misses new tables.
const MIGRATION_DIRS = readdirSync(RLS_DIR)
  .filter((d) => {
    try {
      return /enable row level security/i.test(
        readFileSync(join(RLS_DIR, d, 'migration.sql'), 'utf8')
      );
    } catch {
      return false;
    }
  })
  .sort();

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

const uuid = () => crypto.randomUUID();

// Creates the non-superuser role the gate assertions run as, grants it
// access to the app schema, then installs a JWT-reading auth.uid() so the
// migration leaves it alone AND impersonation works.
const installGateRole = async (client) => {
  await client.query(`do $do$ begin
    if not exists (select 1 from pg_roles where rolname = 'rls_test') then
      execute 'create role rls_test login password ''rls_test''';
    end if;
  end $do$`);
  await client.query(`alter role rls_test password 'rls_test'`);
  await client.query('grant usage on schema public to rls_test');
  await client.query('grant usage on schema auth to rls_test');
  await client.query('grant select, insert, update, delete on all tables in schema public to rls_test');
};

const installJwtAuth = async (client) => {
  // Supabase ships a native auth.uid() (security invoker) that reads
  // request.jwt.claim.sub / request.jwt.claims — the same GUCs this test sets.
  // Plain Postgres (local dev / CI) has no auth schema, so install the shim
  // when the function is absent. Against Supabase the auth schema is owned
  // by supabase_auth_admin and CREATE there is a permission error, so the
  // native function must be left untouched.
  //
  // The base RLS migration creates a null-returning auth.uid() STUB on plain
  // Postgres, and CI's db-setup step runs that migration BEFORE the tests — a
  // fresh CI DB therefore has the stub in place and "exists" alone is not
  // enough to detect it. Impersonation would silently resolve to null and
  // every policy denies. Detect the stub by its body (select null::uuid) and
  // REPLACE it with the JWT shim; only a real (non-stub) auth.uid() — the
  // Supabase native function or a shim from an earlier run — is left alone.
  const existing = await client.query(
    `select pg_get_functiondef(p.oid) as def
     from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'auth' and p.proname = 'uid'`
  );
  if (existing.rows.length) {
    if (!/null\s*::\s*uuid/i.test(existing.rows[0].def)) return;
    // Replace the stub in place: a fresh db:setup already installed policies
    // that depend on auth.uid(), so dropping it would fail (or require CASCADE).
  }
  await client.query(`create schema if not exists auth`);
  await client.query(`
    create or replace function auth.uid() returns uuid
    language sql stable security definer
    set search_path = auth, public
    as $$
      select coalesce(
        nullif(current_setting('request.jwt.claim.sub', true), ''),
        (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
      )::uuid
    $$
  `);
};

const applyMigrations = async (client) => {
  for (const dir of MIGRATION_DIRS) {
    const sql = readFileSync(join(RLS_DIR, dir, 'migration.sql'), 'utf8');
    await client.query(sql);
  }
};

// ── Fixture helpers (run as superuser; RLS bypassed) ───────────────────

const created = { orgs: [], users: [], memberships: [], problems: [] };

const seedOrg = async (client, slugPrefix) => {
  const orgId = uuid();
  await client.query(
    'insert into "Organization" (id, slug, name, "shortName", "updatedAt") values ($1,$2,$3,$4, now())',
    [orgId, `${slugPrefix}-${uuid().slice(0, 8)}`, `Org ${slugPrefix}`, slugPrefix.toUpperCase()]
  );
  created.orgs.push(orgId);
  return orgId;
};

const seedUser = async (client, { isAdmin = false } = {}) => {
  const supabaseUserId = uuid();
  const appUserId = uuid();
  await client.query(
    `insert into "User" (id, email, "supabaseUserId", password, "firstName", "lastName", initials, "mathExp", "isAdmin", "updatedAt")
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9, now())`,
    [appUserId, `${supabaseUserId.slice(0, 8)}@test.dev`, supabaseUserId, 'x', 'U', 'U', 'UU', 'x', isAdmin]
  );
  created.users.push(appUserId);
  return { supabaseUserId, appUserId };
};

const seedMembership = async (client, userId, orgId, role, status = 'approved') => {
  await client.query(
    'insert into "OrganizationMembership" (id, "userId", "organizationId", role, status, "updatedAt") values ($1,$2,$3,$4,$5, now())',
    [uuid(), userId, orgId, role, status]
  );
};

const seedProblem = async (client, orgId, authorId, title) => {
  await client.query(
    `insert into "Problem" (id, "organizationId", "displayId", "authorId", latex, difficulty, "updatedAt")
     values ($1,$2,$3,$4,$5,'unrated', now())`,
    [uuid(), orgId, 1, authorId, title]
  );
};

const cleanup = async (client) => {
  if (created.problems.length) {
    await client.query('delete from "Problem" where id = any($1::text[])', [created.problems]);
  }
  if (created.memberships.length) {
    await client.query('delete from "OrganizationMembership" where id = any($1::text[])', [
      created.memberships,
    ]);
  }
  if (created.users.length) {
    await client.query('delete from "User" where id = any($1::text[])', [created.users]);
  }
  if (created.orgs.length) {
    await client.query('delete from "Organization" where id = any($1::text[])', [created.orgs]);
  }
};

describeDb('E2 RLS org-isolation gate', () => {
  let adminPool;
  let gatePool;

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: url });
    const client = await adminPool.connect();
    try {
      await installJwtAuth(client);
      await installGateRole(client);
      await applyMigrations(client);
      // db-setup applies helper hardening before this suite creates rls_test,
      // so its role-guarded grants were skipped. Mirror the production grant
      // once the role and helpers both exist.
      await client.query(`
        grant execute on function public.app_current_user_id() to rls_test;
        grant execute on function public.app_is_global_admin() to rls_test;
        grant execute on function public.app_org_access(text) to rls_test;
        grant execute on function public.app_org_write(text) to rls_test;
        grant execute on function public.app_owns_user(text) to rls_test;
        grant execute on function public.app_org_peer(text) to rls_test;
      `);
    } finally {
      client.release();
    }
    gatePool = new Pool({ connectionString: gateUrl });
  }, 60000);

  afterAll(async () => {
    const client = await adminPool.connect();
    try {
      await cleanup(client);
    } finally {
      client.release();
      await adminPool.end();
      await gatePool?.end();
    }
  });

  it('approved member reads own org rows but never cross-org rows', async () => {
    const seed = await adminPool.connect();
    try {
      const orgA = await seedOrg(seed, 'a');
      const orgB = await seedOrg(seed, 'b');
      const { supabaseUserId: userA, appUserId: appA } = await seedUser(seed);
      const { supabaseUserId: userB, appUserId: appB } = await seedUser(seed);
      await seedMembership(seed, appA, orgA, 'contributor');
      await seedMembership(seed, appB, orgB, 'contributor');
      await seedProblem(seed, orgA, appA, 'A-secret');
      await seedProblem(seed, orgB, appB, 'B-secret');

      const gate = await gatePool.connect();
      try {
        // Member A sees only org A's problem
        await gate.query(`select set_config('request.jwt.claims', $1::jsonb::text, false)`, [
          JSON.stringify({ sub: userA }),
        ]);
        const rowsA = await gate.query('select latex from "Problem"');
        const titlesA = rowsA.rows.map((r) => r.latex);
        expect(titlesA).toContain('A-secret');
        expect(titlesA).not.toContain('B-secret');

        // Member B sees only org B's problem
        await gate.query(`select set_config('request.jwt.claims', $1::jsonb::text, false)`, [
          JSON.stringify({ sub: userB }),
        ]);
        const rowsB = await gate.query('select latex from "Problem"');
        const titlesB = rowsB.rows.map((r) => r.latex);
        expect(titlesB).toContain('B-secret');
        expect(titlesB).not.toContain('A-secret');

        // Unknown JWT (no user mapping) sees nothing
        await gate.query(`select set_config('request.jwt.claims', $1::jsonb::text, false)`, [
          JSON.stringify({ sub: uuid() }),
        ]);
        const rowsAnon = await gate.query('select latex from "Problem"');
        expect(rowsAnon.rows).toHaveLength(0);
      } finally {
        gate.release();
      }
    } finally {
      seed.release();
    }
  });

  it('prose_manager can write in their org but not another org', async () => {
    const seed = await adminPool.connect();
    try {
      const orgA = await seedOrg(seed, 'mga');
      const orgB = await seedOrg(seed, 'mgb');
      const { supabaseUserId: managerUser, appUserId: appManager } = await seedUser(seed);
      await seedMembership(seed, appManager, orgA, 'prose_manager');
      await seedProblem(seed, orgB, appManager, 'B-other');

      const gate = await gatePool.connect();
      try {
        await gate.query(`select set_config('request.jwt.claims', $1::jsonb::text, false)`, [
          JSON.stringify({ sub: managerUser }),
        ]);

        // Insert into own org: allowed
        const inserted = await gate.query(
          `insert into "Problem" (id, "organizationId", "displayId", "authorId", latex, difficulty, "updatedAt")
           values ($1,$2,$3,$4,$5,'unrated', now()) returning id`,
          [uuid(), orgA, 2, appManager, 'A-managed']
        );
        expect(inserted.rows).toHaveLength(1);

        // Insert into another org: blocked by RLS
        await expect(
          gate.query(
            `insert into "Problem" (id, "organizationId", "displayId", "authorId", latex, difficulty, "updatedAt")
             values ($1,$2,$3,$4,$5,'unrated', now())`,
            [uuid(), orgB, 2, appManager, 'B-break']
          )
        ).rejects.toThrow();

        // Update another org's existing problem: RLS silently filters, so
        // zero rows are touched (no error — that's how row security works).
        const updated = await gate.query(
          `update "Problem" set latex = 'B-hacked' where "organizationId" = $1`,
          [orgB]
        );
        expect(updated.rowCount).toBe(0);
      } finally {
        gate.release();
      }
    } finally {
      seed.release();
    }
  });

  it('contributor can insert and update their own problem, but not another member problem or another org', async () => {
    const seed = await adminPool.connect();
    try {
      const orgA = await seedOrg(seed, 'cta');
      const orgB = await seedOrg(seed, 'ctb');
      const { supabaseUserId: userA, appUserId: appA } = await seedUser(seed);
      const { appUserId: appPeer } = await seedUser(seed);
      await seedMembership(seed, appA, orgA, 'contributor');
      await seedMembership(seed, appPeer, orgA, 'contributor');
      await seedProblem(seed, orgA, appPeer, 'Peer-problem');

      const gate = await gatePool.connect();
      try {
        await gate.query(`select set_config('request.jwt.claims', $1::jsonb::text, false)`, [
          JSON.stringify({ sub: userA }),
        ]);

        // Insert own problem into own org: allowed
        const problemId = uuid();
        const inserted = await gate.query(
          `insert into "Problem" (id, "organizationId", "displayId", "authorId", latex, difficulty, "updatedAt")
           values ($1,$2,$3,$4,$5,'unrated', now()) returning id`,
          [problemId, orgA, 10, appA, 'Contributor-work']
        );
        expect(inserted.rows).toHaveLength(1);

        // Update own problem in own org: allowed
        const updatedSelf = await gate.query(
          `update "Problem" set latex = 'Contributor-updated' where id = $1`,
          [problemId]
        );
        expect(updatedSelf.rowCount).toBe(1);

        // Update peer's problem in same org: blocked by RLS (0 rows updated)
        const updatedPeer = await gate.query(
          `update "Problem" set latex = 'Hacked-peer' where "authorId" = $1`,
          [appPeer]
        );
        expect(updatedPeer.rowCount).toBe(0);

        // Insert into another org: blocked by RLS
        await expect(
          gate.query(
            `insert into "Problem" (id, "organizationId", "displayId", "authorId", latex, difficulty, "updatedAt")
             values ($1,$2,$3,$4,$5,'unrated', now())`,
            [uuid(), orgB, 11, appA, 'Cross-org-fail']
          )
        ).rejects.toThrow();
      } finally {
        gate.release();
      }
    } finally {
      seed.release();
    }
  });

  it('global admin (isAdmin) can read and write anywhere', async () => {
    const seed = await adminPool.connect();
    try {
      const orgA = await seedOrg(seed, 'adm');
      const { supabaseUserId: adminUser, appUserId: appAdmin } = await seedUser(seed, { isAdmin: true });
      await seedProblem(seed, orgA, appAdmin, 'admin-sees');

      const gate = await gatePool.connect();
      try {
        await gate.query(`select set_config('request.jwt.claims', $1::jsonb::text, false)`, [
          JSON.stringify({ sub: adminUser }),
        ]);

        const rows = await gate.query('select latex from "Problem"');
        expect(rows.rows.map((r) => r.latex)).toContain('admin-sees');

        const inserted = await gate.query(
          `insert into "Problem" (id, "organizationId", "displayId", "authorId", latex, difficulty, "updatedAt")
           values ($1,$2,$3,$4,$5,'unrated', now()) returning id`,
          [uuid(), orgA, 2, appAdmin, 'admin-writes']
        );
        expect(inserted.rows).toHaveLength(1);
      } finally {
        gate.release();
      }
    } finally {
      seed.release();
    }
  });

  it('every app table has RLS enabled', async () => {
    const result = await adminPool.query(`
      select c.relname as table_name
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind = 'r'
        and not c.relrowsecurity
      order by c.relname
    `);
    // Ignore Prisma's bookkeeping table and any non-app tables.
    const unprotected = result.rows
      .map((r) => r.table_name)
      .filter((t) => !t.startsWith('_') && t !== 'pg_stat_statements');
    expect(unprotected).toEqual([]);
  }, 15000);
});
