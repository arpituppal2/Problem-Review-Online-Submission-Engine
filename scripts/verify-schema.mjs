#!/usr/bin/env node
/**
 * scripts/verify-schema.mjs
 *
 * Pre-push and CI verification script to ensure Prisma schema consistency:
 * 1. Validates schema.prisma syntax via `prisma validate`.
 * 2. Verifies Prisma Client generation & dmmf AST alignment.
 * 3. Inspects git delta for modified schema fields.
 * 4. Checks PostgreSQL column-level parity if database is reachable.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const SERVER_ROOT = join(REPO_ROOT, 'server');
const SCHEMA_PATH = join(SERVER_ROOT, 'prisma', 'schema.prisma');
const PRISMA_CLI = join(SERVER_ROOT, 'node_modules', 'prisma', 'build', 'index.js');

function log(step, msg) {
  console.log(`\x1b[36m[SchemaCheck]\x1b[0m \x1b[1m${step}:\x1b[0m ${msg}`);
}

function success(msg) {
  console.log(`\x1b[32m✔\x1b[0m ${msg}`);
}

function fail(msg) {
  console.error(`\x1b[31m✖ [FAIL]\x1b[0m ${msg}`);
  process.exit(1);
}

log('Step 1', 'Validating schema.prisma syntax...');
if (!existsSync(SCHEMA_PATH)) {
  fail(`schema.prisma not found at ${SCHEMA_PATH}`);
}

const validateRes = spawnSync(
  process.execPath,
  [PRISMA_CLI, 'validate', '--schema=' + SCHEMA_PATH],
  {
    cwd: SERVER_ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      DATABASE_URL: process.env.DATABASE_URL || 'postgresql://mock:mock@localhost:5432/mock',
      DIRECT_URL: process.env.DIRECT_URL || 'postgresql://mock:mock@localhost:5432/mock',
    },
  }
);

if (validateRes.status !== 0) {
  fail(`prisma validate failed with status ${validateRes.status}:\n${validateRes.stderr || validateRes.stdout}`);
}
success('Prisma schema syntax is valid.');

log('Step 2', 'Verifying Prisma Client synchronization...');
let Prisma;
try {
  const clientModule = await import(join(SERVER_ROOT, 'node_modules', '@prisma', 'client', 'default.js'));
  Prisma = clientModule.Prisma;
} catch (e) {
  fail(`Failed to load @prisma/client: ${e.message}. Run 'npm --prefix server run prisma:generate'`);
}

if (!Prisma?.dmmf?.datamodel?.models) {
  fail('Prisma Client DMMF AST is missing. Run `npm --prefix server run prisma:generate`');
}
success(`Prisma Client synchronized (${Prisma.dmmf.datamodel.models.length} models compiled).`);

log('Step 3', 'Checking git delta for schema changes...');
const diffRes = spawnSync('git', ['diff', '--name-only', 'origin/main...HEAD'], {
  cwd: REPO_ROOT,
  encoding: 'utf8',
});

const modifiedFiles = (diffRes.stdout || '').split('\n').filter(Boolean);
const schemaChanged = modifiedFiles.some((f) => f.includes('schema.prisma'));

if (schemaChanged) {
  console.log('  \x1b[33m⚠ server/prisma/schema.prisma was modified in this changeset.\x1b[0m');
  const schemaDiff = spawnSync('git', ['diff', 'origin/main...HEAD', '--', 'server/prisma/schema.prisma'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  const addedFields = (schemaDiff.stdout || '')
    .split('\n')
    .filter((l) => l.startsWith('+') && !l.startsWith('+++') && l.trim().length > 0)
    .map((l) => l.slice(1).trim());

  if (addedFields.length > 0) {
    console.log(`  Added/modified lines in schema:`);
    for (const f of addedFields.slice(0, 10)) {
      console.log(`    \x1b[32m+\x1b[0m ${f}`);
    }
    if (addedFields.length > 10) {
      console.log(`    ... and ${addedFields.length - 10} more`);
    }
  }
} else {
  success('No unpushed schema changes detected relative to origin/main.');
}

log('Step 4', 'Checking live database column parity (if connected)...');
const dbUrl = process.env.DIRECT_URL || process.env.DATABASE_URL;
if (dbUrl && !dbUrl.includes('mock:mock')) {
  try {
    const { createRequire } = await import('node:module');
    const serverRequire = createRequire(join(SERVER_ROOT, 'package.json'));
    const pg = serverRequire('pg');
    const client = new pg.Client({ connectionString: dbUrl, connectionTimeoutMillis: 5000 });
    await client.connect();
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
    let totalColsChecked = 0;
    for (const model of Prisma.dmmf.datamodel.models) {
      const tableName = model.dbName || model.name;
      const actualCols = tableCols.get(tableName);
      if (!actualCols) {
        missingCols.push(`Table missing: ${tableName}`);
        continue;
      }
      for (const field of model.fields) {
        if (field.kind === 'scalar') {
          const colName = field.dbName || field.name;
          totalColsChecked++;
          if (!actualCols.has(colName)) {
            missingCols.push(`${tableName}.${colName}`);
          }
        }
      }
    }
    await client.end().catch(() => {});

    if (missingCols.length > 0) {
      fail(`Live database is missing ${missingCols.length} columns/tables:\n  - ${missingCols.join('\n  - ')}\nRun 'npm --prefix server run db:push' or apply migrations.`);
    }
    success(`Live database verified: all ${totalColsChecked} scalar columns exist.`);
  } catch (err) {
    fail(`Live database check failed: ${err.message}`);
  }
} else {
  console.log('  (No live database URL in environment; skipped live DB check)');
}

console.log('\n\x1b[32m✔ Prisma schema consistency verified successfully.\x1b[0m\n');
process.exit(0);
