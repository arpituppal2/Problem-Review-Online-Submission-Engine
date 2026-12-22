// Pins the schema→table parser in lib/expectedTables.js from both directions.
//
// The boot tripwire in db-setup.js fails the deploy when these expectations
// disagree with the real database, so a parser bug is a boot outage — this
// file exists so that bug surfaces here first. The parity test compares the
// parser's output against the actual local database (same migration set as
// prod) and skips only when no database is reachable.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { parseExpectedTables } from '../lib/expectedTables.js';

// Server-package-relative: the suite is invoked from the repo root.
const SERVER_ROOT = new URL('../..', import.meta.url).pathname;
const SCHEMA = readFileSync(join(SERVER_ROOT, 'prisma', 'schema.prisma'), 'utf8');

describe('parseExpectedTables', () => {
  it('maps every model, honoring @@map', () => {
    const schema = `
      model User {
        id String @id
        @@map("users")
      }
      model SavedView {
        id String @id
      }
    `;
    expect(parseExpectedTables(schema)).toEqual(['SavedView', 'users']);
  });

  it('is not fooled by models mentioned in comments or strings', () => {
    const schema = `
      // model Ghost { }
      model Real {
        id String @id
        // @@map("not_a_table")
        note String @default("model Phantom { @@map(\\"boo\\") }")
      }
    `;
    expect(parseExpectedTables(schema)).toEqual(['Real']);
  });

  it('returns an empty list for garbage rather than throwing', () => {
    expect(parseExpectedTables('')).toEqual([]);
    expect(parseExpectedTables(null)).toEqual([]);
    expect(parseExpectedTables('not a schema')).toEqual([]);
  });

  it('matches every model in the real schema.prisma to a real table', async () => {
    const url = process.env.DATABASE_URL || process.env.DIRECT_URL;
    if (!url) return; // no database reachable — the pure tests above still ran
    const pool = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 2000 });
    try {
      await pool.query('select 1');
    } catch {
      await pool.end().catch(() => {});
      return;
    }
    try {
      const { rows } = await pool.query(
        `SELECT table_name AS name FROM information_schema.tables
         WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
      );
      const dbTables = new Set(rows.map((r) => r.name));
      const expected = parseExpectedTables(SCHEMA);

      expect(expected.length).toBeGreaterThan(40); // guards against a parse collapse

      const missing = expected.filter((name) => !dbTables.has(name));
      expect(
        missing,
        missing.length
          ? `schema.prisma expects these tables but the database lacks them: ${missing.join(', ')}`
          : ''
      ).toEqual([]);

      // The only legal extras are Prisma implicit many-to-many join tables
      // (_AToB, covered by join-table-rls.sql) and Prisma's own bookkeeping
      // table, which exists wherever a migrate command has run.
      const extras = [...dbTables].filter(
        (name) =>
          !expected.includes(name) &&
          !/^_[A-Za-z0-9]+To[A-Za-z0-9]+$/.test(name) &&
          name !== '_prisma_migrations'
      );
      expect(
        extras,
        extras.length
          ? `the database has these tables schema.prisma does not model: ${extras.join(', ')}`
          : ''
      ).toEqual([]);
    } finally {
      await pool.end().catch(() => {});
    }
  });
});
