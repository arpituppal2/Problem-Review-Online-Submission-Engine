// db-setup.js — single source of truth for deploy-time schema setup.
//
// `prisma migrate deploy` cannot be used here: the base migration that created
// the `User` table was removed during the PROSE-V2 rebuild, so the first
// remaining migration ALTERs/UPDATEs/indexes `User` — a table no migration
// creates — and applying the chain to a fresh DB fails with
// `relation "User" does not exist`. The schema is therefore materialised from
// schema.prisma via `prisma db push` (never `migrate dev`/`deploy`).
// `db push` alone is not enough either, because the RLS policies and the
// pgvector extension/index live in SQL files that Prisma does not manage.
//
// This script runs, idempotently, the full sequence:
//   1. create the pgvector extension (needed BEFORE db push creates the
//      `embedding vector(1536)` column)
//   2. `prisma db push --accept-data-loss` (schema + vector column)
//   3. RLS helper functions + policies (three migration files)
//   4. registry vectors (extension re-assertion, HNSW index, embedding RLS)
//
// Order matters: helpers must exist before the policies that call them, and
// the vector type must exist before db push. Every SQL file is idempotent
// (create-or-replace / drop-if-exists), so re-running is safe.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';

const __dirname = resolve(fileURLToPath(import.meta.url), '..', '..', '..');

// Load server/.env for local runs; deploy platforms inject env directly.
loadEnv({ path: resolve(__dirname, '.env'), quiet: true });

const attempts = Number(process.env.DB_BOOT_ATTEMPTS || 8);
const delayMs = Number(process.env.DB_BOOT_DELAY_MS || 2500);
const retryable = /P1001|Can't reach database server|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN/i;

const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

const url = process.env.DIRECT_URL || process.env.DATABASE_URL;

function fail(msg) {
  console.error(`db-setup: ${msg}`);
  process.exit(1);
}

if (!url) {
  fail('no DATABASE_URL / DIRECT_URL set — cannot set up the database.');
}

async function loadPg() {
  const { default: pg } = await import('pg');
  return pg;
}

// 1. pgvector extension (must exist before db push creates the vector column).
// On Supabase the extension goes into their `extensions` schema (their
// convention; keeps the linter's extension_in_public clear, and the postgres
// role's search_path already includes that schema so the `::vector` casts in
// app SQL keep resolving). On plain Postgres there is no extensions schema and
// no linter — installing there anyway would add a schema dependency the
// default `$user, public` search_path cannot see, so the extension stays in
// public and the casts keep working unchanged.
async function ensureVectorExtension(pg) {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    const hasExtensionsSchema = await client.query(
      `select 1 from pg_namespace where nspname = 'extensions'`
    );
    if (hasExtensionsSchema.rowCount > 0) {
      await client.query('create extension if not exists vector with schema extensions');
    } else {
      await client.query('create extension if not exists vector');
    }
  } catch (err) {
    console.warn(
      `db-setup: could not create the pgvector extension (${err.message}). ` +
        'If this is Supabase, run server/supabase/registry-vectors.sql in the SQL editor once.'
    );
    // Do not hard-fail here — a fresh local Postgres without pgvector would
    // otherwise never boot. The subsequent db push will surface the real
    // error (type "vector" does not exist) if the column is required.
  } finally {
    await client.end().catch(() => {});
  }
}

// Rename Problem.quality -> Problem.difficulty idempotently before db push so data is never dropped
async function ensureColumnRenames(pg) {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    await client.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'Problem' AND column_name = 'quality'
        ) AND NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'Problem' AND column_name = 'difficulty'
        ) THEN
          ALTER TABLE "Problem" RENAME COLUMN "quality" TO "difficulty";
        END IF;
      END $$;
    `);
  } catch (err) {
    console.warn(`db-setup: ensureColumnRenames notice: ${err.message}`);
  } finally {
    await client.end().catch(() => {});
  }
}

// 2. prisma db push (with connection retry).
async function dbPush() {
  console.log('db-setup: synchronizing Prisma schema with database...');
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const result = spawnSync(process.execPath, [
      join(__dirname, 'node_modules', 'prisma', 'build', 'index.js'),
      'db', 'push',
      // '--accept-data-loss',
    ], {
      cwd: __dirname,
      stdio: 'pipe',
      encoding: 'utf8',
      env: { ...process.env },
    });
    if (result.status === 0) {
      process.stdout.write(result.stdout || '');
      console.log('db-setup: Prisma schema synchronization complete.');
      return;
    }
    const output = `${result.stdout || ''}\n${result.stderr || ''}`;
    process.stderr.write(output);
    if (!retryable.test(output) || attempt === attempts) {
      console.warn(`db-setup: prisma db push notice (${attempt}/${attempts}): ${output}`);
      return;
    }
    console.warn(`db-setup: database not reachable (${attempt}/${attempts}); retrying in ${delayMs}ms.`);
    await sleep(delayMs);
  }
}

// Prisma represents `Unsupported("vector")` as an untyped vector column. HNSW
// requires a fixed-dimension vector, so promote an existing untyped column
// before registry-vectors.sql attempts to build the index. Empty columns (the
// normal fresh-deploy case) cast cleanly; a populated column must already match
// the embedding model's 1536 dimensions.
async function ensureVectorDimensions(pg) {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    await client.query(`
      do $do$
      begin
        if exists (
          select 1
            from pg_attribute a
            join pg_class c on c.oid = a.attrelid
            join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public'
             and c.relname = 'ProblemEmbedding'
             and a.attname = 'embedding'
             and a.atttypid = 'vector'::regtype
             and a.atttypmod = -1
        ) then
          alter table "ProblemEmbedding"
            alter column "embedding" type vector(1536)
            using "embedding"::vector(1536);
        end if;
      end
      $do$;
    `);
    // ExternalProblem vectors use the same promotion rule for the NIM corpus
    // dimension (1024): Prisma can render Unsupported("vector") without a
    // typmod, and HNSW requires a fixed-dimension column.
    await client.query(`
      do $do$
      begin
        if exists (
          select 1
            from pg_attribute a
            join pg_class c on c.oid = a.attrelid
            join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public'
             and c.relname = 'ExternalProblem'
             and a.attname = 'surfaceVec'
             and a.atttypid = 'vector'::regtype
             and a.atttypmod = -1
        ) then
          alter table "ExternalProblem"
            alter column "surfaceVec" type vector(1024)
            using "surfaceVec"::vector(1024);
        end if;
        if exists (
          select 1
            from pg_attribute a
            join pg_class c on c.oid = a.attrelid
            join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public'
             and c.relname = 'ExternalProblem'
             and a.attname = 'structuralVec'
             and a.atttypid = 'vector'::regtype
             and a.atttypmod = -1
        ) then
          alter table "ExternalProblem"
            alter column "structuralVec" type vector(1024)
            using "structuralVec"::vector(1024);
        end if;
      end
      $do$;
    `);
  } finally {
    await client.end().catch(() => {});
  }
}

// 3-4. Apply a SQL file as a single multi-statement query (simple protocol).
async function applySqlFile(pg, file) {
  const sql = readFileSync(file, 'utf8');
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    await client.query(sql);
    console.log(`db-setup: applied ${file}`);
  } finally {
    await client.end().catch(() => {});
  }
}

async function main() {
  const pg = await loadPg();
  await ensureVectorExtension(pg);
  if (process.env.SKIP_DB_PUSH !== 'true') {
    await ensureColumnRenames(pg);
    await dbPush();
    await ensureVectorDimensions(pg);
  } else {
    console.log('db-setup: skipping Prisma schema synchronization (SKIP_DB_PUSH=true).');
  }

  const migrations = join(__dirname, 'prisma', 'migrations');
  // The list is explicit (not a directory scan) because these files are
  // re-applied on every boot and a few migrations in the chain carry data
  // migrations that must not run twice. That explicitness has one failure
  // mode: a migration that enables RLS is written, and nobody remembers to
  // add it here, so production never gets the policy while the test suite
  // does — `rls.test.js` discovers RLS files by content and applies all of
  // them. That is exactly what happened to notification_insert_rls and to
  // the TournamentGrader roster. `rlsDeployCoverage.test.js` now fails when
  // an RLS-bearing migration is missing from this list.
  const sqlFiles = [
    
    join(__dirname, 'supabase', 'rls-current-schema.sql'),
    join(migrations, '20260814020000_subteam_rls', 'migration.sql'),
    
    join(migrations, '20260820000000_funnel_events', 'migration.sql'),
    join(migrations, '20260821000000_testsolve_invite_and_funnel_rls', 'migration.sql'),
    // Without this, Notification has SELECT/UPDATE/DELETE policies but no
    // INSERT one, so an RLS-enforced deploy rejects every notification insert
    // (42501) and rolls back the whole feedback POST with it.
    join(migrations, '20260826010000_notification_insert_rls', 'migration.sql'),
    
    join(migrations, '20260922000000_saved_view_rls', 'migration.sql'),
    join(migrations, '20260922010000_compiled_pdf_rls', 'migration.sql'),
    // Function-only migration (no `create policy`), so the coverage test's
    // original regex never flagged it — prod kept the old app_org_peer, which
    // hid author rows of non-approved members and 500'd every problem they
    // touched. The test now matches helper-function definitions too.
    join(migrations, '20260924000000_peer_rls_fix', 'migration.sql'),
    // Locks EXECUTE on the app_* SECURITY DEFINER helpers down to the roles
    // that evaluate policies (app_user, rls_test) and revokes it from
    // PUBLIC/anon/authenticated, so the helpers are not callable as anonymous
    // PostgREST RPCs (Supabase linter: anon_security_definer_function_executable).
    // Its in-file tripwire aborts the deploy if any app_* helper is still
    // anon-executable, so this must come after every file above that creates
    // or replaces a helper.
    join(migrations, '20261001000000_rls_hardening', 'migration.sql'),
    // Passkey credentials: owner-only RLS for the express-login store. No
    // app_* helpers defined here, so running after the hardening lockdown is
    // safe (policies reference the existing helpers only).
    join(migrations, '20261008000000_passkey_credentials', 'migration.sql'),
    // Author-write RLS: allow approved org members to create/update/delete their
    // own problems and revisions (previously restricted to prose_managers).
    join(migrations, '20261010000000_problem_author_rls', 'migration.sql'),
    // New-workspace invite tokens: table + RLS policies. Single-use, hashed at
    // rest; no email delivery is part of this migration.
    join(migrations, '20261103020000_workspace_invite', 'migration.sql'),
    // Revision-bound approval + encrypted snapshots (Phase 1). db push creates
    // the columns/table from schema.prisma; this idempotent file keeps the
    // approval foreign keys and indexes explicit in the deploy path.
    join(migrations, '20261109090000_revision_approval', 'migration.sql'),
    // Data repair, not RLS: memberships left behind by an account erasure whose
    // best-effort cleanup did not complete. Without it those tombstones keep
    // occupying seats and keep the row alive in the database even though the
    // rosters no longer list them. Idempotent (a DELETE that can only match
    // once), so it costs one no-op statement per boot.
    join(migrations, '20261009120000_purge_erased_memberships', 'migration.sql'),
    // Scout threads/messages/memory (Phase 1). db push creates the three tables
    // from schema.prisma; this file enables RLS on them, adds the message
    // policy that inherits the thread's owner, and folds any existing
    // ScoutConversation into a first thread with md5-derived ids and
    // ON CONFLICT DO NOTHING (so a second boot changes nothing). It defines no
    // app_* helper, so running after the hardening lockdown is safe.
    join(migrations, '20261128120000_scout_threads', 'migration.sql'),
    // Read-only external problem corpus for Scout: table fallback, pgvector
    // extension and HNSW cosine index, FTS GIN index, B-tree lookup indexes
    // and SELECT-only RLS for signed-in app users. Ingestion runs privileged.
    join(migrations, '20261217000000_external_problem_corpus', 'migration.sql'),
    // Hidden technique tags for workspace problems (formulas/theorems used by
    // Scout; stripped from the public problem API). Idempotent column + GIN.
    join(migrations, '20261217010000_problem_hidden_tags', 'migration.sql'),
    // ScoutMessage actions are mutable (proposal decisions and reply feedback),
    // but scout_threads enabled RLS with only SELECT/INSERT/DELETE policies, so
    // an RLS-enforced deploy rejected every action PATCH with 500 "Could not
    // record that decision." Adds the owner-scoped UPDATE policy.
    join(migrations, '20261219000000_scout_message_update_rls', 'migration.sql'),
    // Audit fixes for RLS read/write boundaries (DMs, invites/resets, PDFs,
    // peer directory, saved views, appeals, votes, reactions, support inserts).
    join(migrations, '20261221000000_rls_audit_fixes', 'migration.sql'),
    // Scout background problem audit: author-private finding/check RLS plus a
    // partial unique index that allows only one active audit Job at a time.
    join(migrations, '20261221010000_scout_problem_audit', 'migration.sql'),
    join(__dirname, 'supabase', 'registry-vectors.sql'),
    // Job queue (Phase 8) — RLS on, no public policies.
    join(__dirname, 'supabase', 'job-rls.sql'),
  ];
  for (const file of sqlFiles) {
    await applySqlFile(pg, file);
  }
  // Prisma many-to-many join tables are created by db push without RLS.
  await applySqlFile(pg, join(__dirname, 'supabase', 'join-table-rls.sql'));
  await verifySchema(pg);
  console.log('db-setup: complete.');
}

// Boot-time tripwire: after setup, the database must actually match the
// schema — every model in schema.prisma exists as a table, and every table
// has RLS enabled. This exists because drift went unnoticed for four weeks:
// deploys skipped db:setup entirely (a startCommand override), routes shipped
// whose tables did not exist, and the failure surfaced as runtime 500s
// instead of a boot failure. db push above syncs the schema, so a mismatch
// here means something external is fighting the deploy — fail loudly.
async function verifySchema(pg) {
  const { parseExpectedTables } = await import('../lib/expectedTables.js');
  const schemaSource = readFileSync(join(__dirname, 'prisma', 'schema.prisma'), 'utf8');
  const expected = parseExpectedTables(schemaSource);

  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    const { rows } = await client.query(
      `SELECT table_name AS name,
              bool_or(relrowsecurity) AS rls
         FROM information_schema.tables t
         JOIN pg_class c ON c.relname = t.table_name
         JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = t.table_schema
        WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'
        GROUP BY t.table_name`
    );
    const present = new Map(rows.map((r) => [r.name, r.rls]));

    const missing = expected.filter((name) => !present.has(name));
    if (missing.length > 0) {
      fail(
        `schema drift: these tables are missing from the database: ${missing.join(', ')}. ` +
          'prisma db push reported success but the tables are absent — investigate before booting.'
      );
    }

    const noRls = [...present.entries()].filter(([, rls]) => !rls).map(([name]) => name);
    if (noRls.length > 0) {
      fail(
        `RLS drift: these tables exist without row-level security: ${noRls.join(', ')}. ` +
          'Every app table must ship with RLS (E2) — add its policies to a migration ' +
          'and to the sqlFiles list above before booting.'
      );
    }

    // Column-level verification against compiled Prisma Client AST
    let checkedColsCount = 0;
    try {
      const { Prisma } = await import('@prisma/client');
      if (Prisma?.dmmf?.datamodel?.models) {
        const { rows: colRows } = await client.query(
          `SELECT table_name, column_name
             FROM information_schema.columns
            WHERE table_schema = 'public'`
        );
        const tableCols = new Map();
        for (const r of colRows) {
          if (!tableCols.has(r.table_name)) tableCols.set(r.table_name, new Set());
          tableCols.get(r.table_name).add(r.column_name);
        }

        const missingCols = [];
        for (const model of Prisma.dmmf.datamodel.models) {
          const tableName = model.dbName || model.name;
          const actualCols = tableCols.get(tableName);
          if (!actualCols) continue;
          for (const field of model.fields) {
            if (field.kind === 'scalar') {
              const colName = field.dbName || field.name;
              checkedColsCount += 1;
              if (!actualCols.has(colName)) {
                missingCols.push(`${tableName}.${colName}`);
              }
            }
          }
        }
        if (missingCols.length > 0) {
          fail(
            `schema column drift: these columns are missing from the database: ${missingCols.join(', ')}. ` +
              'prisma db push did not apply these columns — aborting deploy to prevent runtime crashes.'
          );
        }
      }
    } catch (e) {
      if (e.message && e.message.includes('schema column drift')) throw e;
      console.warn(`db-setup: column verification notice: ${e.message}`);
    }

    console.log(`db-setup: schema verified (${expected.length} tables, ${checkedColsCount} columns, all RLS-on).`);
  } finally {
    await client.end().catch(() => {});
  }
}

// Hard cap for the whole script, armed at load: a wedge DURING setup (a
// stalled query with no timeout, an endless retry) would never reach the
// post-main forced exit below and would hang the deploy chain just as
// silently. Railway's restart policy then retries the deploy instead of
// waiting out the healthcheck timeout on a process that will never listen.
setTimeout(() => {
  console.error('db-setup: hard cap (15m) exceeded — aborting so the deploy can retry.');
  process.exit(1);
}, 15 * 60 * 1000).ref();

main()
  .then(() => {
    // A one-shot boot script must never wedge the start command
    // ("db:setup && npm start") by leaving a dangling timer, socket, or child
    // watcher alive — that hang looked identical to a dead healthcheck and
    // got the container killed before npm start ever ran (2026-09-23, five
    // failed deploys with nothing in the logs after "complete."). Normally
    // node exits here on its own; if anything above left the loop alive, this
    // ref'd timer fires 5s later and forces the clean exit the next command
    // is waiting on. Armed only after main() resolves, so it can never
    // interrupt setup itself.
    const forceExit = setTimeout(() => {
      console.log('db-setup: exiting (forced clean exit after setup).');
      process.exit(0);
    }, 5000);
    // Deliberately ref'd: an unref'd timer cannot fire once nothing else is
    // pending — which is exactly the hang this guards against.
    forceExit.ref();
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
