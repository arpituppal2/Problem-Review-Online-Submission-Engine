// WP-03 contract: the rating engine's documented surface, every production
// importer, and every persisted field it claims to move must match the code and
// the real database. This is a machine-checked map, not a prose promise.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as engine from '../lib/eloEngine.js';
import {
  COMBINED_ELO_FORMULA,
  ELO_ENGINE_SURFACE,
  GRADING_PRECEDENCE,
  RATING_CALLERS,
  RATING_PERSISTENCE,
} from '../lib/ratingCallerMap.js';
import { privilegedDb } from '../lib/db.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '../..');
const repoRoot = path.resolve(serverRoot, '..');
const srcRoot = path.join(serverRoot, 'src');
const docPath = path.join(repoRoot, 'docs/v2/RATING-ENGINE.md');

// The schema assertion is a live-database contract. Probe first so an absent
// database skips it like the other integration suites instead of failing at
// Prisma construction; when Postgres is reachable, the assertion still runs.
const databaseUrl = process.env.DATABASE_URL || process.env.DIRECT_URL;
const hasDb = async () => {
  if (!databaseUrl) return false;
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 2000 });
  try {
    await pool.query('select 1');
    return true;
  } catch {
    return false;
  } finally {
    await pool.end().catch(() => {});
  }
};
const dbReady = await hasDb();
const itDb = dbReady ? it : it.skip;

const walk = (directory, out = []) => {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__') walk(fullPath, out);
    } else if (entry.name.endsWith('.js')) {
      out.push(fullPath);
    }
  }
  return out;
};

const observedCallers = () => {
  const found = new Map();
  for (const file of walk(srcRoot)) {
    const source = fs.readFileSync(file, 'utf8');
    const relative = path.relative(serverRoot, file);
    for (const match of source.matchAll(
      /import\s*\{([^}]*)\}\s*from\s*['"][^'"]*eloEngine\.js['"]/g
    )) {
      const names = match[1]
        .split(',')
        .map((entry) => entry.trim().split(/\s+as\s+/)[0].trim())
        .filter(Boolean)
        .sort();
      if (names.length) found.set(relative, names);
    }
  }
  return Object.fromEntries([...found.entries()].sort(([a], [b]) => a.localeCompare(b)));
};

describe('rating engine contract', () => {
  it('exports exactly the documented surface', () => {
    expect(Object.keys(engine).sort()).toEqual([...ELO_ENGINE_SURFACE].sort());
  });

  it('matches every production importer and the functions it uses', () => {
    const declared = Object.fromEntries(
      RATING_CALLERS.map((caller) => [caller.file, [...caller.functions].sort()])
        .sort(([a], [b]) => a.localeCompare(b))
    );
    expect(observedCallers()).toEqual(declared);
    for (const caller of RATING_CALLERS) {
      expect(fs.existsSync(path.join(serverRoot, caller.file)), `${caller.file} is missing`).toBe(true);
    }
  });

  it('documents every caller, persistence field and the combined-rating formula', () => {
    expect(fs.existsSync(docPath), 'docs/v2/RATING-ENGINE.md is missing').toBe(true);
    const doc = fs.readFileSync(docPath, 'utf8');

    for (const name of ELO_ENGINE_SURFACE) expect(doc).toContain(name);
    for (const caller of RATING_CALLERS) {
      expect(doc).toContain(caller.file);
      for (const field of caller.persistence) expect(doc).toContain(field);
    }
    for (const fields of Object.values(RATING_PERSISTENCE)) {
      for (const field of fields) expect(doc).toContain(field);
    }
    expect(doc).toContain(COMBINED_ELO_FORMULA);
    for (const step of GRADING_PRECEDENCE) expect(doc).toContain(step);
    expect(doc).toContain('D-07');
  });

  itDb('has the documented persistence columns in the live database', async () => {
    const rows = await privilegedDb.$queryRawUnsafe(
      "select table_name, column_name from information_schema.columns where table_schema = 'public' and table_name in ('Problem', 'User', 'Feedback')"
    );
    const actual = new Set(rows.map((row) => `${row.table_name}.${row.column_name}`));
    for (const [table, fields] of Object.entries(RATING_PERSISTENCE)) {
      for (const field of fields) {
        expect(actual.has(`${table}.${field}`), `missing ${table}.${field}`).toBe(true);
      }
    }
  });
});
