import { afterAll } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// ── Production guard ──────────────────────────────────────────────
// The live-DB suites create fixture orgs/users/exams. Running them against
// the production Supabase workspace silently pollutes real data (this
// happened: 90+ "Assembling Exam"/"Past Exam"/"Foreign" rows accumulated in
// the lamt org from unscoped runs and had to be deleted by
// scripts/cleanup-test-fixtures.js). Refuse to run against the known
// production host unless the operator explicitly opts in.
const url = process.env.DATABASE_URL || process.env.DIRECT_URL;
// Set PROSE_PROD_DB_HOST to your real deployment's database host to block
// live-DB suites from touching it. Leave it unset in local development.
const PROD_HOST = (process.env.PROSE_PROD_DB_HOST || '').trim().toLowerCase();
if (PROD_HOST && url && url.toLowerCase().includes(PROD_HOST) && process.env.ALLOW_LIVE_DB_TESTS !== '1') {
  console.warn(
    '[test-guard] DATABASE_URL points at the protected production host ' +
      `(${PROD_HOST}). Skipping live-DB suites so a plain \`npm test\` can never` +
      ' pollute production data.\n' +
      '  To run the live-DB suites against a scratch/testing database, point DATABASE_URL elsewhere.\n' +
      '  To explicitly allow running them against production (NOT recommended), set ALLOW_LIVE_DB_TESTS=1.'
  );
  // Neutralize the DB URL instead of hard-exiting. Each live-DB suite probes
  // DATABASE_URL/DIRECT_URL via its `hasDb()` helper and `describe.skip`s when
  // no DB is reachable, while pure unit tests keep running. PrismaClient
  // constructs fine with an empty URL (it only connects lazily), and the
  // direct-execution `start()` path that queries the DB is never invoked by
  // tests (index.js guards it on process.argv[1]).
  process.env.DATABASE_URL = '';
  process.env.DIRECT_URL = '';
}

// ── Missing-database guard ────────────────────────────────────────
// Half of this suite (34 of 80 files, ~319 of 638 tests at the time of
// writing) gates itself on a reachable Postgres and `describe.skip`s when
// there is none. That made an absent database look like a green run, and it
// hid real failures for as long as nobody had Postgres running locally: five
// failing tests, a security table with no RLS at all, and a policy fix that
// no deploy ever applied.
//
// So the absence is now fatal by default, with one explicit way out.
// ALLOW_NO_DB=1 runs the pure-unit half and says so out loud. Pointing
// DATABASE_URL at production is already a deliberate opt-out above.
const productionOptOut = process.env.DATABASE_URL === '' && process.env.DIRECT_URL === '';
const liveDbSuites = () => {
  const dir = join(process.cwd(), 'src', '__tests__');
  try {
    return readdirSync(dir)
      .filter((f) => f.endsWith('.test.js'))
      .filter((f) => /hasDb|dbReady|describeDb/.test(readFileSync(join(dir, f), 'utf8')));
  } catch {
    return [];
  }
};

const probe = async (connectionString) => {
  if (!connectionString) return false;
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 2000 });
  try {
    await pool.query('select 1');
    return true;
  } catch {
    return false;
  } finally {
    await pool.end().catch(() => {});
  }
};

if (!productionOptOut && process.env.ALLOW_NO_DB !== '1') {
  const url = process.env.DATABASE_URL || process.env.DIRECT_URL;
  if (!(await probe(url))) {
    const skipped = liveDbSuites();
    throw new Error(
      'No database is reachable, so ' +
        `${skipped.length} of ${readdirSync(join(process.cwd(), 'src', '__tests__')).filter((f) => f.endsWith('.test.js')).length} ` +
        'test files would skip themselves and the run would look green.\n' +
        `  Tried: ${url || '(no DATABASE_URL or DIRECT_URL set)'}\n` +
        '  Start the local stack (docker compose up -d postgres) and point DATABASE_URL at it,\n' +
        '  or re-run with ALLOW_NO_DB=1 to test only the half that needs no database.\n' +
        `  Files that would silently skip: ${skipped.join(', ')}`
    );
  }
}

// The live-DB suites create users/orgs with test-pattern emails. Org rows are
// cleaned by each suite's own afterAll, but users were leaking into the live
// database (297 accumulated). Delete any leftover test users after every test
// file so repeated runs never pollute production data.
//
// ORDER MATTERS: fixture exams are removed FIRST, before user deletion. The
// user deleteMany can throw on a non-cascading FK (ProblemRevision.userId),
// and if it throws before the exam cleanup runs, the exams leak forever — that
// exact bug accumulated 90+ fixture exams in the lamt org. Each step is
// isolated so one failure never skips the others.
afterAll(async () => {
  const url = process.env.DATABASE_URL || process.env.DIRECT_URL;
  if (!url) return;
  const { default: prisma } = await import('./lib/db.js').catch(() => null);
  if (!prisma) return;

  // 1. Bare fixture exams (null author, null name/competition) left by
  //    unscoped test runs.
  let exams = { count: 0 };
  try {
    exams = await prisma.exam.deleteMany({
      where: {
        authorId: null,
        nameCiphertext: null,
        competitionCiphertext: null,
      },
    });
  } catch {
    // Hygiene only.
  }

  // 2. Test-authored exams and revisions. ExamRevision.userId and
  //    ProblemRevision.userId are RESTRICT (not cascade), so they block the
  //    user deleteMany below — and a single blocked row aborts the WHOLE
  //    deleteMany, leaking every test user. Delete the exams (cascading their
  //    revisions) and any remaining revisions first.
  const testUserEmail = { email: { contains: '@test.dev' } };
  let testExams = { count: 0 };
  let revisions = { count: 0 };
  try {
    testExams = await prisma.exam.deleteMany({ where: { author: testUserEmail } });
  } catch {
    // Hygiene only.
  }
  try {
    const examRevs = await prisma.examRevision.deleteMany({ where: { user: testUserEmail } });
    const problemRevs = await prisma.problemRevision.deleteMany({ where: { user: testUserEmail } });
    revisions.count = examRevs.count + problemRevs.count;
  } catch {
    // Hygiene only.
  }

  // 3. Test-pattern memberships, then users (isolated: a non-cascading FK on
  //    one user must not abort the rest of the cleanup).
  let memberships = { count: 0 };
  let users = { count: 0 };
  try {
    memberships = await prisma.organizationMembership.deleteMany({
      where: { user: { email: { contains: '@test.dev' } } },
    });
  } catch {
    // Hygiene only.
  }
  try {
    users = await prisma.user.deleteMany({
      where: {
        OR: [
          { email: { contains: '@test.dev' } },
          { email: { startsWith: 'debug-put-' } },
          { email: { startsWith: 'packet-' } },
          { email: { startsWith: 'putdbg-' } },
        ],
      },
    });
  } catch {
    // Some test users may hold ProblemRevision rows (non-cascading FK). Those
    // suites clean their own users; this is best-effort hygiene.
  }

  // 4. Orphaned test orgs — left behind when a run is interrupted before a
  //    suite's own afterAll fires (this happened: an empty `collab-*` org
  //    accumulated in the live DB). Only delete orgs that (a) match a known
  //    test slug prefix AND (b) are empty shells (no memberships/problems/
  //    exams), so a real org that happens to share a prefix is never touched.
  const TEST_ORG_PREFIXES = [
    'cockpit-',
    'collab-',
    'collab409-',
    'exam-',
    'import-',
    'iso-',
    'leaderboard-',
    'live-',
    'orgr-',
    'owneraudit-',
    'packet-',
    'reg-',
    'support-',
    't3-',
    'trial-',
  ];
  let orgs = { count: 0 };
  try {
    const candidates = await prisma.organization.findMany({
      where: { OR: TEST_ORG_PREFIXES.map((p) => ({ slug: { startsWith: p } })) },
      select: {
        id: true,
        _count: { select: { memberships: true, problems: true, exams: true } },
      },
    });
    const emptyIds = candidates
      .filter((o) => o._count.memberships === 0 && o._count.problems === 0 && o._count.exams === 0)
      .map((o) => o.id);
    if (emptyIds.length) {
      orgs = await prisma.organization.deleteMany({ where: { id: { in: emptyIds } } });
    }
  } catch {
    // Hygiene only.
  }

  if (memberships.count || users.count || exams.count || testExams.count || revisions.count || orgs.count) {
    console.log(
      `[test-cleanup] removed ${users.count} users, ${memberships.count} memberships, ${exams.count} bare fixture exams, ${testExams.count} test exams, ${revisions.count} revisions, ${orgs.count} orphaned test orgs`
    );
  }
});
