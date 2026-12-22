
// Static RLS deployment checks. This test never connects to a database.
// Historical migrations are intentionally NOT required to run on deploy.
// Instead, verify the SQL that db-setup.js actually executes.

import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseExpectedTables } from '../lib/expectedTables.js';

// Server package root; `npm --prefix server` does not change the process cwd.
const ROOT = new URL('../..', import.meta.url).pathname;
const read = (path) => readFileSync(path, 'utf8');
const stripSqlComments = (sql) => sql.replace(/--[^\n]*/g, '');

// Read the ordered SQL list directly from db-setup.js, ignoring JS comments.
function deploymentFiles() {
  const source = read(join(ROOT, 'src', 'scripts', 'db-setup.js'))
    .replace(/\/\/[^\n]*/g, '');

  const match = source.match(
    /\bconst\s+sqlFiles\s*=\s*\[([\s\S]*?)\]\s*;/
  );
  if (!match) throw new Error('Could not find sqlFiles in db-setup.js');

  const entries = [];
  const joinPattern =
    /\bjoin\(\s*(migrations|__dirname)\s*,\s*'([^']+)'\s*,\s*'([^']+)'\s*\)/g;

  for (const [, base, directory, filename] of match[1].matchAll(joinPattern)) {
    entries.push({
      name: base === 'migrations' ? directory : null,
      path: base === 'migrations'
        ? join(ROOT, 'prisma', 'migrations', directory, filename)
        : join(ROOT, directory, filename),
    });
  }

  // Fail rather than silently skipping entries if deployment syntax changes.
  const joinCount = [...match[1].matchAll(/\bjoin\s*\(/g)].length;
  if (entries.length !== joinCount || entries.length === 0) {
    throw new Error('Unrecognized entry in db-setup.js sqlFiles list');
  }

  // db-setup.js applies join-table-rls.sql after the sqlFiles loop.
  const extraPattern =
    /await\s+applySqlFile\(\s*pg\s*,\s*join\(\s*__dirname\s*,\s*'([^']+)'\s*,\s*'([^']+)'\s*\)\s*\)/g;

  for (const [, directory, filename] of source.matchAll(extraPattern)) {
    entries.push({
      name: null,
      path: join(ROOT, directory, filename),
    });
  }

  return entries;
}

const entries = deploymentFiles();
const paths = entries.map((entry) => entry.path);
const migrationNames = entries.map((entry) => entry.name).filter(Boolean);

const sql = () =>
  stripSqlComments(paths.filter(existsSync).map(read).join('\n'));

const expectedTables = () =>
  parseExpectedTables(read(join(ROOT, 'prisma', 'schema.prisma')));

const rlsEnabled = (source) => new Set(
  [...source.matchAll(
    /\balter\s+table\s+(?:if\s+exists\s+)?"([^"]+)"\s+enable\s+row\s+level\s+security\b/gi
  )].map((m) => m[1])
);

const policyTargets = (source) => new Set(
  [...source.matchAll(
    /\bcreate\s+policy\s+(?:"[^"]+"|[\w-]+)\s+on\s+"([^"]+)"/gi
  )].map((m) => m[1])
);

// Historical migrations deliberately excluded from the current deployment.
const obsoleteMigrations = [
  '20260814000000_rls_policies',
  '20260814040000_live_mode_rls',
  '20260818030000_internal_testsolve_invites',
  '20260819010000_live_competitor_round_identity',
  '20260819020000_live_answer_revision',
  '20260921000000_tournament_grader_rls',
];

// Tables removed during the tournament/live-event schema reconciliation.
const deletedTables = [
  'AnswerUnit',
  'Discrepancy',
  'GradeVote',
  'GraderIdentity',
  'GradingCompetitor',
  'GradingProblem',
  'GradingSession',
  'LiveAnnouncement',
  'LiveChatMessage',
  'LiveCompetitor',
  'LiveEvent',
  'LiveTest',
  'PortalMessage',
  'StaffChatMessage',
  'TournamentAnnouncement',
  'TournamentCompetitor',
  'TournamentGradeResolution',
  'TournamentGradeVote',
  'TournamentGrader',
  'TournamentSetting',
];

describe('RLS deploy coverage', () => {
  it('uses the replacement RLS file, not obsolete migrations', () => {
    expect(paths).toContain(
      join(ROOT, 'supabase', 'rls-current-schema.sql')
    );

    for (const name of obsoleteMigrations) {
      expect(migrationNames).not.toContain(name);
    }
  });

  it('references only SQL files that exist', () => {
    expect(paths.filter((path) => !existsSync(path))).toEqual([]);
  });

  it('enables RLS on every table in the current Prisma schema', () => {
    const enabled = rlsEnabled(sql());
    const missing = expectedTables().filter((name) => !enabled.has(name));

    expect(
      missing,
      `RLS not enabled for: ${missing.join(', ')}`
    ).toEqual([]);
  });

  it('creates policies only for current or explicitly managed tables', () => {
    const allowed = new Set([
      ...expectedTables(),
      '_ProblemToExam',
      '_prisma_migrations',
    ]);

    const unexpected = [...policyTargets(sql())]
      .filter((name) => !allowed.has(name));

    expect(
      unexpected,
      `Policies target deleted tables: ${unexpected.join(', ')}`
    ).toEqual([]);
  });

  it('does not reference deleted table names in active SQL', () => {
    const activeSql = sql();

    const referenced = deletedTables.filter((name) =>
      activeSql.includes(`"${name}"`)
    );

    expect(
      referenced,
      `Active SQL references deleted tables: ${referenced.join(', ')}`
    ).toEqual([]);
  });

  it('allows members to update ScoutMessage actions for decisions and feedback', () => {
    const policy =
      sql().match(/create\s+policy\s+"scout_message_update"\s+on\s+"ScoutMessage"[\s\S]*?;/i)?.[0] || '';
    expect(policy).toMatch(/for\s+update\s+using/i);
    expect(policy.match(/"ScoutThread"/g)?.length || 0).toBeGreaterThanOrEqual(2);
    expect(policy.match(/app_owns_user/g)?.length || 0).toBeGreaterThanOrEqual(2);
    expect(policy).toMatch(/app_is_global_admin/);
    expect(policy).toMatch(/with\s+check/i);
  });

  it('includes the required security amendments', () => {
    for (const name of [
      '20260826010000_notification_insert_rls',
      '20260924000000_peer_rls_fix',
      '20261001000000_rls_hardening',
      '20261008000000_passkey_credentials',
      '20261010000000_problem_author_rls',
    ]) {
      expect(
        migrationNames,
        `Missing deployment migration: ${name}`
      ).toContain(name);
    }

    expect(paths).toContain(
      join(ROOT, 'supabase', 'join-table-rls.sql')
    );
  });

  it('applies the core policy file first and later RLS migrations in order', () => {
    const coreIndex = paths.indexOf(
      join(ROOT, 'supabase', 'rls-current-schema.sql')
    );
    expect(coreIndex).toBe(0);

    const rlsMigrations = entries
      .filter((entry) => {
        if (!entry.name || !existsSync(entry.path)) return false;

        return /enable\s+row\s+level\s+security|create\s+policy|create\s+or\s+replace\s+function\s+(?:public\.)?app_/i
          .test(stripSqlComments(read(entry.path)));
      })
      .map((entry) => entry.name);

    expect(rlsMigrations).toEqual([...rlsMigrations].sort());
  });

  it('runs security helper hardening after all helper definitions', () => {
    const hardeningIndex = entries.findIndex(
      (entry) => entry.name === '20261001000000_rls_hardening'
    );

    expect(hardeningIndex).toBeGreaterThanOrEqual(0);

    entries.forEach((entry, index) => {
      if (index === hardeningIndex || !existsSync(entry.path)) return;

      const definesHelper =
        /\bcreate\s+or\s+replace\s+function\s+(?:public\.)?app_/i
          .test(stripSqlComments(read(entry.path)));

      if (definesHelper) {
        expect(
          index,
          `${entry.path} defines a helper after RLS hardening`
        ).toBeLessThan(hardeningIndex);
      }
    });
  });
});
