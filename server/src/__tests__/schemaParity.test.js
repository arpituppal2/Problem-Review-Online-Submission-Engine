import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { Prisma } from '@prisma/client';
import { parseExpectedTables } from '../lib/expectedTables.js';

const SERVER_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const schemaPath = join(SERVER_ROOT, 'prisma', 'schema.prisma');
const prismaCli = join(SERVER_ROOT, 'node_modules', 'prisma', 'build', 'index.js');

describe('Prisma Schema Parity & Consistency', () => {
  it('validates prisma schema syntax without errors (prisma validate)', () => {
    expect(existsSync(schemaPath), `schema.prisma missing at ${schemaPath}`).toBe(true);
    expect(existsSync(prismaCli), `prisma CLI binary missing at ${prismaCli}`).toBe(true);

    const result = spawnSync(
      process.execPath,
      [prismaCli, 'validate', '--schema=' + schemaPath],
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

    expect(
      result.status,
      `Prisma validate failed with code ${result.status}:\n${result.stderr || result.stdout}`
    ).toBe(0);
  });

  it('verifies that Prisma Client dmmf is synchronized with schema models', () => {
    const schemaSource = readFileSync(schemaPath, 'utf8');
    const expectedTables = parseExpectedTables(schemaSource);

    expect(Prisma.dmmf).toBeDefined();
    expect(Prisma.dmmf.datamodel).toBeDefined();

    const dmmfModelNames = Prisma.dmmf.datamodel.models.map(
      (m) => m.dbName || m.name
    ).sort();

    // Every table parsed from schema.prisma must exist in the compiled Prisma Client
    for (const table of expectedTables) {
      expect(
        dmmfModelNames,
        `Compiled Prisma client is stale! Model ${table} found in schema.prisma but missing from Prisma.dmmf. Run 'npm --prefix server run prisma:generate'.`
      ).toContain(table);
    }
  });

  it('ensures all models have a primary identifier and valid scalar fields', () => {
    for (const model of Prisma.dmmf.datamodel.models) {
      const hasId = model.fields.some((f) => f.isId || f.name === 'id');
      expect(hasId, `Model ${model.name} is missing a primary @id key`).toBe(true);

      const scalarFields = model.fields.filter((f) => f.kind === 'scalar');
      expect(scalarFields.length, `Model ${model.name} has no scalar columns`).toBeGreaterThan(0);
    }
  });
});
