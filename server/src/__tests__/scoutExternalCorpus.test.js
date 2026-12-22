// PR 2 — ExternalProblem corpus foundation.
// Covers schema/migration SQL, hybrid RRF search, Elo/topic filtering,
// REVIEW_LOCK blocking, source_url frames, scoped Contest Formats & Quality
// Rubric, Prompt 3 ideation search + citations, offline ingestion and tenant
// isolation from the workspace Problem tables.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildScoutChatMessages, executeScout } from '../lib/scoutSkills.js';
import { SCOUT_AGENT_TOOLS, runScoutAgentLoop } from '../lib/scoutAgent.js';
import { runScoutTool } from '../lib/scoutTools.js';
import { runDemoScoutTool, runDemoScoutTurn } from '../lib/demoScout.js';
import {
  DEMO_ARCHIVED,
  DEMO_EXAMS,
  DEMO_LEADERBOARD,
  DEMO_NOTIFICATIONS,
  DEMO_ORGANIZATION,
  DEMO_PROBLEMS,
  DEMO_USER,
} from '../lib/demoData.js';
import {
  CONTEST_RUBRIC_GUIDANCE,
  CONTEST_FORMATS,
  QUALITY_RUBRIC,
  shouldInjectContestRubric,
} from '../lib/scoutContestRubric.js';
import {
  embedExternalTexts,
  externalQueryTerms,
  normalizeExternalProblemRecord,
  searchExternalProblems,
  upsertExternalProblems,
} from '../lib/externalCorpus.js';
import { prioritizeExternalSources, sourceUrlFrames } from '../lib/scoutSourceFrames.js';
import { parseExpectedTables } from '../lib/expectedTables.js';

const SERVER_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));

// Neutral synthetic rows for unit tests. The live corpus is the only shipped archive.
const archiveRows = [
  {
    contest: 'Test Archive', year: 2026, round: 'Round 1', slot: 1, eloAnchor: 2100,
    keyMechanism: 'Iteration enters a short cycle early; detect the fixed point instead of computing 2026 steps.',
    techniqueTags: ['Number Theory', 'Algebra', 'Iteration', 'Cycle Detection'],
    sourceUrl: 'https://example.test/archive/2026/1',
  },
  {
    contest: 'Test Archive', year: 2026, round: 'Round 1', slot: 4, eloAnchor: 1900,
    keyMechanism: 'Chinese Remainder Theorem collapses the system to one congruence modulo 105; test the arithmetic progression for squares.',
    techniqueTags: ['Number Theory', 'Algebra', 'Chinese Remainder Theorem', 'Squares'],
    sourceUrl: 'https://example.test/archive/2026/4',
  },
  {
    contest: 'Test Archive', year: 2026, round: 'Round 1', slot: 11, eloAnchor: 1900,
    keyMechanism: 'Lower the base modulo 13, apply Fermat little theorem (order divides 12), then reduce the exponent modulo 12.',
    techniqueTags: ['Number Theory', 'Algebra', 'Modular Arithmetic', 'Exponent Reduction', 'Fermat Little Theorem'],
    sourceUrl: 'https://example.test/archive/2026/11',
  },
  {
    contest: 'Test Archive', year: 2026, round: 'Round 1', slot: 13, eloAnchor: 1700,
    keyMechanism: 'Split $12=3\\cdot 4$ into independent modulus conditions and multiply the allowed residue densities.',
    techniqueTags: ['Number Theory', 'Algebra', 'Divisibility', 'Residue Counting'],
    sourceUrl: 'https://example.test/archive/2026/13',
  },
  {
    contest: 'Test Archive', year: 2026, round: 'Round 1', slot: 21, eloAnchor: 1850,
    keyMechanism: 'Exactly three divisors means the square of a prime; count primes up to the square root bound.',
    techniqueTags: ['Number Theory', 'Combinatorics', 'Divisor Counting', 'Prime Squares'],
    sourceUrl: 'https://example.test/archive/2026/21',
  },
  {
    contest: 'Test Archive', year: 2025, round: 'Round 1', slot: 103, eloAnchor: 1650,
    keyMechanism: 'The order of 3 modulo 7 is 6; reduce 100 modulo 6 and evaluate 3^4 modulo 7.',
    techniqueTags: ['Number Theory', 'Modular Arithmetic', 'Multiplicative Order', 'Exponent Reduction'],
    sourceUrl: 'https://example.test/archive/2025/103',
  },
];

const fixtureRows = (rows = archiveRows) =>
  rows.map((row) => ({
    contest: row.contest,
    year: row.year,
    round: row.round,
    slot: row.slot,
    eloAnchor: row.eloAnchor,
    keyMechanism: row.keyMechanism,
    techniqueTags: [...row.techniqueTags],
    sourceUrl: row.sourceUrl,
  }));

const toolCall = (id, name, args = {}) => ({
  id,
  type: 'function',
  function: { name, arguments: JSON.stringify(args) },
});

const parseToolPayload = (content) =>
  JSON.parse(
    String(content)
      .replace(/^<untrusted_data[^>]*>\n/, '')
      .replace(/\n<\/untrusted_data>$/, '')
  );

const demoState = () => ({
  organization: { current: DEMO_ORGANIZATION },
  users: { current: [DEMO_USER] },
  problems: { current: DEMO_PROBLEMS.map((row) => ({ ...row, topics: [...(row.topics || [])] })) },
  archived: { current: DEMO_ARCHIVED },
  exams: { current: DEMO_EXAMS },
  leaderboard: DEMO_LEADERBOARD,
  myFeedback: { current: [] },
  notifications: {
    current: DEMO_NOTIFICATIONS.map((row) => ({ ...row, organizationId: DEMO_ORGANIZATION.id })),
  },
});

const liveDb = (rows = fixtureRows()) => ({
  $queryRaw: vi.fn(async () => rows),
  problem: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []) },
  feedback: { findMany: vi.fn(async () => []) },
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ExternalProblem schema and migration SQL', () => {
  const schema = readFileSync(join(SERVER_ROOT, 'prisma', 'schema.prisma'), 'utf8');
  const migration = readFileSync(
    join(SERVER_ROOT, 'prisma', 'migrations', '20261217000000_external_problem_corpus', 'migration.sql'),
    'utf8'
  );
  const dbSetup = readFileSync(join(SERVER_ROOT, 'src', 'scripts', 'db-setup.js'), 'utf8');

  it('keeps ExternalProblem isolated and read-only with the required fields', () => {
    const model = schema.match(/model ExternalProblem \{([\s\S]*?)\n\}/);
    expect(model).toBeTruthy();
    const body = model[1];
    for (const field of [
      'id',
      'contest',
      'year',
      'round',
      'slot',
      'sourceUrl',
      'eloAnchor',
      'statement',
      'answer',
      'solution',
      'abstractCore',
      'keyMechanism',
      'techniqueTags',
      'solutionStepCount',
      'computationalHeaviness',
    ]) {
      expect(body).toMatch(new RegExp(`\\b${field}\\b`));
    }
    expect(body).toMatch(/sourceUrl\s+String\s+@unique/);
    expect(body).toMatch(/surfaceVec\s+Unsupported\("vector\(1024\)"\)\?/);
    expect(body).toMatch(/structuralVec\s+Unsupported\("vector\(1024\)"\)\?/);
    expect(body).toMatch(/@@index\(\[contest, year\]\)/);
    expect(body).toMatch(/@@index\(\[eloAnchor\]\)/);
    expect(body).not.toMatch(/organizationId|@@relation|@relation/);
    expect(parseExpectedTables(schema)).toContain('ExternalProblem');
  });

  it('ships idempotent SQL for pgvector, HNSW cosine, GIN FTS, B-trees and read-only RLS', () => {
    expect(migration).toMatch(/CREATE EXTENSION IF NOT EXISTS vector/i);
    expect(migration).toMatch(/CREATE TABLE IF NOT EXISTS "ExternalProblem"/i);
    expect(migration).toMatch(/USING\s+hnsw\s*\("structuralVec"\s+vector_cosine_ops\)/i);
    expect(migration).toMatch(
      /USING GIN \(to_tsvector\('english', "statement" \|\| ' ' \|\| "abstractCore" \|\| ' ' \|\| "keyMechanism"\)\)/i
    );
    expect(migration).toMatch(/ON "ExternalProblem"\("contest", "year"\)/i);
    expect(migration).toMatch(/ON "ExternalProblem"\("eloAnchor"\)/i);
    expect(migration).toMatch(/ALTER TABLE "ExternalProblem" ENABLE ROW LEVEL SECURITY/i);
    expect(migration).toMatch(/CREATE POLICY "external_problem_select" ON "ExternalProblem"[\s\S]*?FOR SELECT/i);
    expect(migration).not.toMatch(/CREATE POLICY[^;]*FOR\s+(?:INSERT|UPDATE|DELETE)/i);
    expect(migration).toMatch(/REVOKE ALL ON "ExternalProblem" FROM authenticated/i);
    const grantBlock = migration.match(/GRANT SELECT \(([\s\S]*?)\) ON "ExternalProblem" TO authenticated/i)?.[1] || '';
    expect(grantBlock).toContain('"statement"');
    expect(grantBlock).not.toMatch(/"answer"|"solution"/);
    expect(migration).toMatch(/vector\(1024\)/);
    expect(dbSetup).toContain("'20261217000000_external_problem_corpus', 'migration.sql'");
    expect(dbSetup).toContain('vector(1024)');
  });
});

describe('search_external_problems hybrid RRF', () => {
  it('issues one raw CTE query with the required RRF formula and filters', async () => {
    const rows = fixtureRows();
    const db = { $queryRaw: vi.fn(async () => rows) };
    const vector = Array(1024).fill(0.25);
    const result = await searchExternalProblems(db, {
      query: 'lifting the exponent modular arithmetic',
      topic: 'Number Theory',
      eloMin: 1300,
      eloMax: 1700,
      limit: 3,
      embed: async () => vector,
    });

    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    const [strings, ...values] = db.$queryRaw.mock.calls[0];
    const sql = strings.join('$param');
    expect(sql).toContain('WITH params AS');
    expect(sql).toContain('1.0 / (60 + f.rank_fts)');
    expect(sql).toContain('1.0 / (60 + s.rank_surface)');
    expect(sql).toContain('1.5 / (60 + st.rank_structural)');
    expect(sql).toContain('to_tsvector(\'english\', ep."statement" || \' \' || ep."abstractCore" || \' \' || ep."keyMechanism")');
    expect(sql).toContain('FROM "ExternalProblem" ep');
    expect(sql).not.toMatch(/(?:FROM|JOIN)\s+"Problem"\b/);
    expect(sql).toContain('ep."eloAnchor" >= p.elo_min');
    expect(sql).toContain('ep."eloAnchor" <= p.elo_max');
    expect(values).toContain('lifting OR exponent OR modular OR arithmetic');
    expect(values).toContain('Number Theory');
    expect(values).toContain(1300);
    expect(values).toContain(1700);
    expect(values).toContain(3);
    expect(values).toContain(true);
    expect(values.some((value) => typeof value === 'string' && value.startsWith('[0.25,'))).toBe(true);

    expect(result).toMatchObject({ query: 'lifting the exponent modular arithmetic', count: rows.length });
    expect(result.results[0]).toEqual(rows[0]);
    expect(result.results[0]).toHaveProperty('sourceUrl');
    expect(result.results[0]).not.toHaveProperty('answer');
    expect(result.results[0]).not.toHaveProperty('solution');
  });

  it('degrades to full-text candidates when embeddings are unavailable and never touches tenant Problem', async () => {
    vi.stubEnv('NVIDIA_NIM_API_KEY', '');
    vi.stubEnv('EXTERNAL_EMBEDDING_ENDPOINT', '');
    const db = { ...liveDb([fixtureRows()[2]]) };
    const result = await searchExternalProblems(db, { query: 'exponent reduction' });
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    const [, ...values] = db.$queryRaw.mock.calls[0];
    expect(values).toContain(false);
    expect(values).toContain(null);
    expect(result.results[0].sourceUrl).toBe(archiveRows[2].sourceUrl);
    expect(db.problem.findMany).not.toHaveBeenCalled();
    expect(db.problem.findFirst).not.toHaveBeenCalled();
  });

  it('rejects an empty query and fails closed to no rows when the corpus query fails', async () => {
    vi.stubEnv('NVIDIA_NIM_API_KEY', '');
    vi.stubEnv('EXTERNAL_EMBEDDING_ENDPOINT', '');
    const db = { $queryRaw: vi.fn(async () => []) };
    const empty = await searchExternalProblems(db, { query: '   ' });
    expect(empty.error).toMatch(/query is required/i);
    expect(db.$queryRaw).not.toHaveBeenCalled();

    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failing = { $queryRaw: vi.fn(async () => { throw new Error('relation missing'); }) };
    const failed = await searchExternalProblems(failing, { query: 'number theory' });
    expect(failed.results).toEqual([]);
    expect(failed.note).toMatch(/unavailable/i);
  });

  it('builds compact corpus query terms without numeric or request noise', () => {
    expect(externalQueryTerms('Pitch a new ~1500 Elo Number Theory problem about lifting the exponent (LTE).'))
      .toEqual(expect.arrayContaining(['number', 'theory', 'lifting', 'exponent', 'lte']));
    expect(externalQueryTerms('Pitch a new ~1500 Elo Number Theory problem')).not.toContain('1500');
    expect(externalQueryTerms('Let $a_0 = 1$ and $a_n = a_{n-1} + a_3$ for $2027$.')).toEqual(
      expect.arrayContaining(['a0', 'an', 'an-1', 'a3', 'year'])
    );
    const prose = externalQueryTerms('An integer n has 2027 divisors.');
    expect(prose).toContain('year');
    expect(prose).not.toContain('an');
  });
});

describe('search_external_problems tool, citations and review lock', () => {
  it('exposes the tool schema with camelCase Elo range arguments', () => {
    const tool = SCOUT_AGENT_TOOLS.find((entry) => entry.function.name === 'search_external_problems');
    expect(tool).toBeTruthy();
    expect(tool.function.parameters.required).toEqual(['query']);
    expect(Object.keys(tool.function.parameters.properties).sort()).toEqual(
      ['eloMax', 'eloMin', 'limit', 'query', 'topic'].sort()
    );
    expect(tool.function.description).toContain('Blocked during a live review');
    expect(tool.function.description).toContain('[1] (then [2],');
    expect(tool.function.description).toContain('never returns answers or full solutions');
  });

  it('blocks whenever REVIEW_LOCK is active on /review without querying the corpus', async () => {
    vi.stubEnv('NVIDIA_NIM_API_KEY', '');
    const db = liveDb();
    for (const context of [
      { page: '/review/pr-1', reviewActive: true },
      { page: '/review/pr-1' },
      { page: '/write', reviewActive: true },
    ]) {
      const blocked = await runScoutTool(db, {
        organizationId: 'org-a',
        name: 'search_external_problems',
        args: { query: 'lifting the exponent' },
        context,
      });
      expect(blocked.payload.results).toEqual([]);
      expect(blocked.payload.error).toMatch(/REVIEW_LOCK|live review/);
    }
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(db.problem.findMany).not.toHaveBeenCalled();
  });

  it('returns sourceUrl citations and never reads or writes tenant Problem rows', async () => {
    vi.stubEnv('NVIDIA_NIM_API_KEY', '');
    const row = fixtureRows()[2];
    const db = liveDb([row]);
    const result = await runScoutTool(db, {
      organizationId: 'org-a',
      name: 'search_external_problems',
      args: {
        query: 'exponent reduction',
        topic: 'Number Theory',
        eloMin: 1500,
        eloMax: 2000,
        limit: 5,
      },
      context: { page: '/scout' },
    });
    expect(result.payload.results[0].sourceUrl).toBe(row.sourceUrl);
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0].path).toBe(row.sourceUrl);
    expect(result.sources[0].label).toContain('Test Archive');
    expect(result.sources[0].snippet).toContain('Elo ~1900');
    expect(db.problem.findMany).not.toHaveBeenCalled();
    expect(db.problem.findFirst).not.toHaveBeenCalled();
  });

  it('emits one source_url SSE frame per returned sourceUrl and keeps web_search url frames', () => {
    const rows = fixtureRows();
    const frames = sourceUrlFrames({ results: [rows[2], rows[5]] }, 'call_ext');
    expect(frames).toHaveLength(2);
    expect(frames[0]).toEqual({
      type: 'source_url',
      sourceId: 'call_ext:0',
      title: expect.stringContaining('Test Archive 2026 Round 1 #11'),
      url: rows[2].sourceUrl,
    });
    expect(frames[1].url).toBe(rows[5].sourceUrl);
    expect(frames[1].sourceId).toBe('call_ext:1');

    const web = sourceUrlFrames(
      { results: [{ title: 'Official rules', url: 'https://example.test/rules' }, { title: 'No url' }] },
      'call_web'
    );
    expect(web).toEqual([
      {
        type: 'source_url',
        sourceId: 'call_web:0',
        title: 'Official rules',
        url: 'https://example.test/rules',
      },
    ]);

    const aiRoute = readFileSync(join(SERVER_ROOT, 'src', 'routes', 'ai.js'), 'utf8');
    const demoRoute = readFileSync(join(SERVER_ROOT, 'src', 'routes', 'demo.js'), 'utf8');
    expect(aiRoute).toContain('sourceUrlFrames(event.output, event.toolCallId)');
    expect(demoRoute).toContain('sourceUrlFrames(event.output, event.toolCallId)');
    expect(aiRoute).not.toContain('if (!row?.url || res.writableEnded) return;');

    // Corpus sources lead the stored sources so inline [1], [2] corpus markers
    // resolve to the corpus cards even after workspace or web tool calls.
    expect(
      prioritizeExternalSources([
        { path: '/problem/I-0011', label: 'HI-0001' },
        { path: 'https://example.test/rules', label: 'Web' },
        { path: rows[2].sourceUrl, label: 'Test Archive 2026', sourceKind: 'external_corpus' },
        { path: rows[5].sourceUrl, label: 'Test Archive 2025', sourceKind: 'external_corpus' },
        { path: '/problem/I-0013', label: 'JK-0001' },
      ]).map((row) => row.path)
    ).toEqual([
      rows[2].sourceUrl,
      rows[5].sourceUrl,
      'https://example.test/rules',
      '/problem/I-0011',
      '/problem/I-0013',
    ]);
  });
});

describe('Contest Formats & Quality Rubric scoping', () => {
  it('covers round conventions and all five rubric axes', () => {
    expect(CONTEST_FORMATS.map((entry) => entry.name)).toEqual([
      'Short-answer speed rounds',
      'Proof and exploration rounds',
      'Test-format fit',
    ]);
    expect(QUALITY_RUBRIC.map((entry) => entry.name)).toEqual([
      'Insight-to-computation ratio',
      'Anti-bashability',
      'Hypothesis economy',
      'Originality vs folklore',
      'Test-format fit',
    ]);
    expect(CONTEST_RUBRIC_GUIDANCE).toContain('[Contest Formats & Quality Rubric]');
    for (const axis of QUALITY_RUBRIC) expect(CONTEST_RUBRIC_GUIDANCE).toContain(axis.name);
  });

  it('injects only on ideation, Elo calibration and /write or /drafts audit turns', () => {
    const ideation = 'Pitch a new ~1500 Elo Number Theory problem about lifting the exponent (LTE).';
    expect(shouldInjectContestRubric({ message: ideation, context: { page: '/scout' } })).toBe(true);
    expect(shouldInjectContestRubric({
      message: 'Calibrate the Elo anchor for this problem.',
      context: { page: '/problem/I-0011', solutionRevealed: true },
    })).toBe(true);
    expect(shouldInjectContestRubric({
      message: 'Audit this draft for anti-bashability and test-format fit.',
      context: { page: '/write' },
    })).toBe(true);
    expect(shouldInjectContestRubric({
      message: 'Critique the originality vs folklore balance.',
      context: { page: '/drafts' },
    })).toBe(true);

    expect(shouldInjectContestRubric({ message: 'Take me to the inbox.', context: { page: '/scout' } })).toBe(false);
    expect(shouldInjectContestRubric({ message: 'Explain the idea behind this proof.', context: { page: '/scout' } })).toBe(false);
    expect(shouldInjectContestRubric({ message: ideation, context: { page: '/inbox' } })).toBe(false);
    expect(shouldInjectContestRubric({ message: ideation, context: { page: '/problem/p1/review' } })).toBe(false);
    expect(shouldInjectContestRubric({ message: 'Audit this problem.', context: { page: '/review/pr-1' } })).toBe(false);
    expect(shouldInjectContestRubric({
      message: ideation,
      context: { page: '/write', reviewActive: true },
    })).toBe(false);
    expect(shouldInjectContestRubric({ message: 'What can you do?', context: { page: '/scout' } })).toBe(false);

    const ideationPrompt = buildScoutChatMessages({ message: ideation, context: { page: '/scout' } })[0].content;
    expect(ideationPrompt).toContain(CONTEST_RUBRIC_GUIDANCE);
    expect(ideationPrompt).toContain('search_external_problems');

    const inboxPrompt = buildScoutChatMessages({ message: ideation, context: { page: '/inbox' } })[0].content;
    expect(inboxPrompt).not.toContain('[Contest Formats & Quality Rubric]');

    const navPrompt = buildScoutChatMessages({
      message: 'Take me to the inbox.',
      context: { page: '/scout' },
    })[0].content;
    expect(navPrompt).not.toContain('[Contest Formats & Quality Rubric]');

    const reviewPrompt = buildScoutChatMessages({
      message: 'Audit this problem.',
      context: { page: '/review/pr-1', reviewActive: true },
    })[0].content;
    expect(reviewPrompt).toContain('strictly forbidden');
    expect(reviewPrompt).not.toContain('[Contest Formats & Quality Rubric]');
    expect(reviewPrompt).not.toContain('External problem corpus:');

    const writeAuditPrompt = buildScoutChatMessages({
      message: 'Audit this draft for anti-bashability and test-format fit.',
      context: { page: '/write' },
    })[0].content;
    expect(writeAuditPrompt).toContain(CONTEST_RUBRIC_GUIDANCE);
  });
});

describe('Prompt 3 ideation flow searches before pitching and cites analogs', () => {
  const IDEATION_MESSAGE =
    'Pitch a new ~1500 Elo Number Theory problem about lifting the exponent (LTE).';

  it('runs the live ideation Originality Gate without leaking external solutions to the generator', async () => {
    vi.stubEnv('NVIDIA_NIM_API_KEY', '');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const ext = {
      contest: 'Test Archive', year: 2025, round: 'Round 1', slot: 103, eloAnchor: 1650,
      sourceUrl: 'https://example.test/archive/2025/103',
      statement: 'Find the remainder when $3^{100}$ is divided by $7$.',
      solution: '$3^6\\equiv 1\\pmod 7$, and $100\\equiv 4\\pmod 6$, so $3^4\\equiv 4$.',
      answer: '4',
      keyMechanism: 'The order of 3 modulo 7 is 6; reduce 100 modulo 6 and evaluate 3^4 modulo 7.',
      techniqueTags: ['Number Theory', 'Modular Arithmetic', 'Exponent Reduction'],
    };
    const row = { ...fixtureRows([ext])[0], statement: ext.statement, solution: ext.solution };
    const db = liveDb([row]);
    let step = 0;
    const callModel = vi.fn(async () => {
      step += 1;
      if (step === 1) {
        return JSON.stringify({
          ideas: [
            {
              title: 'Copied exponent reduction',
              statement: ext.statement,
              solution: ext.solution,
              answer: '4',
              topic: 'Number Theory',
              difficulty: 4,
              mechanism: ext.keyMechanism,
              whatIsNew: 'Nothing new: exact copy.',
            },
          ],
        });
      }
      return JSON.stringify({
        ideas: [
          {
            title: 'Fresh angle configuration',
            statement: 'In triangle ABC, a new angle chase configuration asks for the smallest possible angle.',
            solution: 'Use an angle chase and the inscribed angle theorem to constrain the configuration.',
            answer: '30',
            topic: 'Geometry',
            difficulty: 5,
            mechanism: 'Inscribed angle theorem plus a new extremal constraint',
            whatIsNew: 'The extremal angle constraint is a new mechanism not used by the archive analog.',
          },
        ],
      });
    });

    const result = await executeScout({
      db,
      organizationId: 'org-a',
      message: IDEATION_MESSAGE,
      context: { page: '/scout' },
      identity: { userId: 'u-1', role: 'author' },
      callModel,
    });

    expect(callModel).toHaveBeenCalledTimes(2);
    const firstCall = callModel.mock.calls[0];
    expect(firstCall[0][0].content).toContain('[Contest Formats & Quality Rubric]');
    expect(firstCall[0][0].content).toContain('[Problem Audit skill]');
    expect(firstCall[2]?.tools).toEqual([]);
    const allGeneratorContent = JSON.stringify(callModel.mock.calls);
    expect(allGeneratorContent).not.toContain(ext.solution);
    expect(allGeneratorContent).not.toContain(ext.sourceUrl);
    expect(allGeneratorContent).toContain('previous candidate was rejected');
    expect(result.sources || []).toEqual([]);
    expect(result.reply).toContain('What is new');
    expect(result.reply).not.toContain('[1]');
    expect(result.reply).toContain('No close match found in the archive check');
    expect(result.reply).not.toContain(ext.solution);
    expect(result.reply).not.toMatch(/exact_copy|near_copy|same_core_trick|seeded pairs|10,874|source_url/i);
    expect(db.$queryRaw).toHaveBeenCalled();
    expect(db.problem.findMany).toHaveBeenCalled();
  });

  it('blocks ideation completely during REVIEW_LOCK', async () => {
    const callModel = vi.fn(async () => 'should not run');
    const result = await executeScout({
      db: liveDb(),
      organizationId: 'org-a',
      message: IDEATION_MESSAGE,
      context: { page: '/review/p1', reviewActive: true },
      callModel,
    });
    expect(callModel).not.toHaveBeenCalled();
    expect(result.reply).toMatch(/REVIEW_LOCK/);
  });

  it('demo ideation runs the gate with workspace-only collision checks and leaves tenant problems untouched', async () => {
    const state = demoState();
    const before = state.problems.current.length;
    const callModel = vi.fn(async () => JSON.stringify({
      ideas: [
        {
          title: 'Fresh geometry idea',
          statement: 'In a regular 2026-gon, count a new type of marked diagonal configuration that never repeats a chord length.',
          solution: 'Use a bijection and symmetry to reduce the count of marked configurations.',
          answer: '12',
          topic: 'Geometry',
          difficulty: 5,
          mechanism: 'A new marked-diagonal bijection',
          whatIsNew: 'The marked diagonal constraint is new.',
        },
      ],
    }));

    const result = await runDemoScoutTurn({
      message: IDEATION_MESSAGE,
      context: { page: '/scout' },
      state,
      callModel,
    });

    expect(callModel).toHaveBeenCalledTimes(1);
    expect(callModel.mock.calls[0][0].messages[0].content).toContain(CONTEST_RUBRIC_GUIDANCE);
    expect(callModel.mock.calls[0][0].tools).toEqual([]);
    const generatorBlob = JSON.stringify(callModel.mock.calls);
    expect(generatorBlob).not.toMatch(/LAMT Demo Archive|Curated demo bank/i);
    expect(result.sources).toBeNull();
    expect(result.reply).toContain('What is new');
    expect(result.reply).toContain('**Collision check:**');
    expect(result.reply).not.toMatch(/LAMT Demo Archive|Curated demo bank|\{"ideas"/);
    expect(state.problems.current.length).toBe(before);
  });

  it('never routes the migration validation task into ideation or a collision check', async () => {
    const message =
      'Production Migration & Live Validation: Apply the ExternalProblem and Problem.hiddenTags migrations to production Postgres, run the backfill script, and execute a single live browser pass across CH-814 (LTE ideation reply under the relaxed Exact-copy-only policy) and CH-816 (dock → /scout retry and dark-mode citation check).';
    const db = liveDb();
    const callModel = vi.fn(async () => 'I cannot run migrations from Scout.');
    const result = await executeScout({
      db,
      organizationId: 'org-a',
      message,
      context: { page: '/scout' },
      identity: { userId: 'u-1', role: 'author' },
      callModel,
    });
    // The shell-script part is refused by the normal command policy; either way
    // this message must never reach the idea generator or the collision checker.
    expect(callModel).not.toHaveBeenCalled();
    expect(result.reply).toMatch(/scripts|commands/i);
    expect(result.reply).not.toMatch(/New problem idea|What is new|Collision check/);
    expect(result.timeline ?? []).toHaveLength(0);
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(db.problem.findMany).not.toHaveBeenCalled();
  });

  it('answers a migration validation request about an ideation reply with normal chat, not ideation', async () => {
    const message =
      'Production Migration & Live Validation: Apply the ExternalProblem and Problem.hiddenTags migrations to production Postgres, then do one live browser pass across CH-814 (LTE ideation reply under the relaxed Exact-copy-only policy) and CH-816 (dock → /scout retry and dark-mode citation check).';
    const db = liveDb();
    const callModel = vi.fn(async () => 'I cannot run migrations from Scout.');
    const result = await executeScout({
      db,
      organizationId: 'org-a',
      message,
      context: { page: '/scout' },
      identity: { userId: 'u-1', role: 'author' },
      callModel,
    });
    expect(callModel).toHaveBeenCalledTimes(1);
    const systemPrompt = callModel.mock.calls[0][0][0].content;
    expect(systemPrompt).not.toContain("You are Scout's mathematical problem ideator");
    expect(systemPrompt).not.toContain('[Problem Audit skill]');
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(db.problem.findMany).not.toHaveBeenCalled();
    expect(result.reply).toBe('I cannot run migrations from Scout.');
    expect(result.timeline ?? []).toHaveLength(0);
  });

  it('demo migration validation task does not run the ideation gate or collision check', async () => {
    const state = demoState();
    const message =
      'Production Migration & Live Validation: Apply the ExternalProblem and Problem.hiddenTags migrations to production Postgres, run the backfill script, and execute a single live browser pass across CH-814 (LTE ideation reply under the relaxed Exact-copy-only policy) and CH-816 (dock → /scout retry and dark-mode citation check).';
    const callModel = vi.fn(async () => 'I cannot run migrations from Scout.');
    const result = await runDemoScoutTurn({
      message,
      context: { page: '/scout' },
      state,
      callModel,
    });
    expect(callModel).toHaveBeenCalledTimes(1);
    const { messages } = callModel.mock.calls[0][0];
    expect(messages[0].content).not.toContain("You are Scout's mathematical problem ideator");
    expect(messages[0].content).not.toContain('[Problem Audit skill]');
    expect(result.reply).toBe('I cannot run migrations from Scout.');
    expect(result.timeline ?? []).toHaveLength(0);
  });

  it('blocks an unsolicited collision call on a demo write audit turn', async () => {
    const state = demoState();
    const callModel = vi.fn()
      .mockResolvedValueOnce({
        content: '',
        toolCalls: [
          {
            id: 'call_collision',
            type: 'function',
            function: { name: 'find_similar_problems', arguments: JSON.stringify({ query: 'Find x.' }) },
          },
        ],
      })
      .mockResolvedValueOnce('Here is the audit.');
    const result = await runDemoScoutTurn({
      message: 'Check my TeX, verify the solution, and critique the statement.',
      context: { page: '/write', draft: { latex: 'Find $x$ such that $x^2=4$.', solution: 'x=2.' } },
      state,
      callModel,
    });
    expect(callModel).toHaveBeenCalledTimes(2);
    const toolResult = callModel.mock.calls[1][0].messages.find((row) => row.role === 'tool')?.content || '';
    expect(toolResult).toContain('SIMILARITY_NOT_REQUESTED');
    expect(JSON.stringify(result.timeline || [])).not.toContain('FM-0003');
  });

  it('demo search_external_problems queries the shared archive and cites results', async () => {
    vi.stubEnv('NVIDIA_NIM_API_KEY', '');
    vi.stubEnv('EXTERNAL_EMBEDDING_ENDPOINT', '');
    const rows = fixtureRows();
    const db = { $queryRaw: vi.fn(async () => rows) };
    const result = await runDemoScoutTool({
      state: demoState(),
      name: 'search_external_problems',
      args: { query: 'lifting exponent' },
      context: { page: '/scout' },
      db,
    });
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    expect(result.payload.count).toBe(rows.length);
    expect(result.payload.results[0]).not.toHaveProperty('answer');
    expect(result.payload.results[0]).not.toHaveProperty('solution');
    expect(result.sources.length).toBe(rows.length);
    expect(result.sources[0].path).toMatch(/^https:\/\/example\.test\//);
  });

  it('demo chat exposes search_external_problems and leaves pasted changelogs as plain chat', async () => {
    const message = [
      'Recent changes: Scout added ideation pitch support so it can generate a new problem idea.',
      'A problem audit scorecard now scores originality, clarity, gettable quality and anti-bashability.',
      'This is a release note.',
    ].join('\n');
    const callModel = vi.fn(async () => 'These are release notes.');
    const result = await runDemoScoutTurn({
      message,
      context: { page: '/scout' },
      state: demoState(),
      callModel,
    });
    expect(callModel).toHaveBeenCalledTimes(1);
    const { tools } = callModel.mock.calls[0][0];
    expect(tools.map((tool) => tool.function.name)).toContain('search_external_problems');
    expect(result.reply).toBe('These are release notes.');
    expect(result.sources).toBeNull();
  });

  it('demo find_similar_problems includes archive matches when a database is available', async () => {
    vi.stubEnv('NVIDIA_NIM_API_KEY', '');
    vi.stubEnv('EXTERNAL_EMBEDDING_ENDPOINT', '');
    const rows = fixtureRows();
    const db = { $queryRaw: vi.fn(async () => rows) };
    const result = await runDemoScoutTool({
      state: demoState(),
      name: 'find_similar_problems',
      args: { query: 'Find the number of integers n such that 3^n leaves remainder 4 mod 7 using multiplicative order and Fermat little theorem' },
      context: { page: '/scout' },
      db,
    });
    expect(db.$queryRaw).toHaveBeenCalled();
    expect(result.payload.matches.some((row) => row.sourceKind === 'external_corpus')).toBe(true);
    expect(result.sources.some((row) => /example\.test/.test(row.path || ''))).toBe(true);
  });

  it('demo tool blocks search_external_problems during REVIEW_LOCK', async () => {
    const result = await runDemoScoutTool({
      state: demoState(),
      name: 'search_external_problems',
      args: { query: 'lifting exponent' },
      context: { page: '/review/pr-1', reviewActive: true },
    });
    expect(result.payload.results).toEqual([]);
    expect(result.payload.error).toMatch(/REVIEW_LOCK/);
  });

  it('does not run the ideation gate or collision check for a pasted changelog', async () => {
    const message = [
      '| CH-809 | ExternalProblem corpus foundation | Scout / external corpus and ideation | Added a demo fixture seed and Prompt 3 search-before-pitch nudges. |',
      '| CH-812 | Collision Checker and Originality Gate | ideation could pitch unvetted ideas | Added score_problem_quality and problem audit. |',
      'Summarize these entries.',
    ].join('\n');
    const callModel = vi.fn(async () => 'These entries describe Scout changes.');
    const result = await executeScout({
      db: liveDb(),
      organizationId: 'org-a',
      message,
      context: { page: '/scout' },
      identity: { userId: 'u-1', role: 'author' },
      callModel,
    });
    expect(callModel).toHaveBeenCalledTimes(1);
    const systemPrompt = callModel.mock.calls[0][0][0].content;
    expect(systemPrompt).not.toContain('You are Scout\'s mathematical problem ideator');
    expect(systemPrompt).not.toContain('[Problem Audit skill]');
    expect(callModel.mock.calls[0][2]?.tools?.length).toBeGreaterThan(0);
    expect(result.reply).toBe('These entries describe Scout changes.');
  });

  it('nudges once when a corpus-backed answer omits an inline citation', async () => {
    const row = fixtureRows()[5];
    const replies = [
      {
        content: '',
        toolCalls: [
          toolCall('call_ext', 'search_external_problems', { query: 'exponent reduction' }),
        ],
      },
      'The archived 3^100 mod 7 item is only a partial analog.',
      'The archived 3^100 mod 7 item is only a partial analog [1].',
    ];
    const call = vi.fn(async () => replies.shift());
    const execute = vi.fn(async () => ({ payload: { query: 'exponent reduction', count: 1, results: [row] } }));
    const run = await runScoutAgentLoop({
      messages: [{ role: 'user', content: IDEATION_MESSAGE }],
      call,
      execute,
      requiredTool: 'search_external_problems',
      requiredToolNudge: 'Call search_external_problems first.',
      citationNudge: 'Cite the closest returned analog inline as [1].',
    });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledTimes(3);
    expect(
      call.mock.calls[2][0].some(
        (item) => item.role === 'user' && /Cite the closest returned analog inline as \[1\]/.test(item.content || '')
      )
    ).toBe(true);
    expect(run.reply).toContain('[1]');
  });
});

describe('offline ingestion script and archive validation', () => {
  it('normalizes JSON/LaTeX archive aliases and rejects invalid records', () => {
    const normalized = normalizeExternalProblemRecord(
      {
        contest: 'Example Archive',
        year: '2024',
        round: 'Round 1',
        source_url: 'https://example.test/problems/1',
        latex: 'Find the least positive integer $n$ with $n\\equiv 1\\pmod 3$.',
        solutionLatex: '$n=1$.',
        answerLatex: '1',
        slot: '3',
        elo_anchor: '1500',
        abstract_core: '',
        key_mechanism: 'Residue class check.',
        technique_tags: 'Number Theory, Modular Arithmetic, Number Theory',
        solution_step_count: '2',
        computational_heaviness: 'low',
      },
      0
    );
    expect(normalized).toMatchObject({
      contest: 'Example Archive',
      year: 2024,
      round: 'Round 1',
      slot: 3,
      sourceUrl: 'https://example.test/problems/1',
      eloAnchor: 1500,
      statement: 'Find the least positive integer $n$ with $n\\equiv 1\\pmod 3$.',
      solution: '$n=1$.',
      answer: '1',
      keyMechanism: 'Residue class check.',
      techniqueTags: ['Number Theory', 'Modular Arithmetic'],
      solutionStepCount: 2,
      computationalHeaviness: 'low',
    });
    expect(normalized.abstractCore).toContain('Find the least positive integer');

    expect(() =>
      normalizeExternalProblemRecord(
        { contest: 'X', year: 2024, round: 'R', sourceUrl: 'javascript:alert(1)', statement: 'x' },
        0
      )
    ).toThrow(/record 1.*http/i);
    expect(() => normalizeExternalProblemRecord({ year: 2024, round: 'R', sourceUrl: 'https://x.test', statement: 'x' }))
      .toThrow(/record 1.*contest/i);
  });

  it('embeds with NVIDIA NIM models and validates 1024 dimensions', async () => {
    vi.stubEnv('NVIDIA_NIM_API_KEY', 'test-key');
    vi.stubEnv('NVIDIA_NIM_BASE_URL', 'https://nim.example/v1');
    vi.stubEnv('EXTERNAL_EMBEDDING_MODEL', 'nvidia/nv-embedqa-e5-v5');
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ data: [{ embedding: Array(1024).fill(0.1) }] }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    const vectors = await embedExternalTexts(['exponent reduction'], { inputType: 'query' });
    expect(vectors).toHaveLength(1);
    expect(vectors[0]).toHaveLength(1024);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://nim.example/v1/embeddings');
    expect(init.headers.Authorization).toBe('Bearer test-key');
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({
      model: 'nvidia/nv-embedqa-e5-v5',
      input: ['exponent reduction'],
      input_type: 'query',
      encoding_format: 'float',
    });

    vi.stubEnv('EXTERNAL_EMBEDDING_MODEL', 'baai/bge-m3');
    await embedExternalTexts(['passage text'], { inputType: 'passage' });
    const bgeBody = JSON.parse(fetchMock.mock.calls.at(-1)[1].body);
    expect(bgeBody.model).toBe('baai/bge-m3');
    expect(bgeBody).not.toHaveProperty('input_type');

    vi.stubEnv('EXTERNAL_EMBEDDING_MODEL', 'nvidia/nv-embedqa-e5-v5');
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ data: [{ embedding: Array(768).fill(0.1) }] }),
    })));
    await expect(embedExternalTexts(['wrong dimensions'])).rejects.toThrow(/dimension mismatch/i);
  });

  it('upserts normalized rows by sourceUrl and only writes the ExternalProblem table', async () => {
    const upsert = vi.fn(async () => ({}));
    const executeRaw = vi.fn(async () => 1);
    const db = {
      externalProblem: { upsert },
      $executeRaw: executeRaw,
      problem: { upsert: vi.fn(), create: vi.fn(), update: vi.fn() },
    };
    const embed = vi.fn(async (texts) => texts.map(() => Array(1024).fill(0.2)));
    const records = [
      {
        ...archiveRows[0],
        statement: 'Find the fixed point of the digit-square map starting at 2026.',
        answer: '1',
        solution: 'The orbit reaches 1 quickly and 1 is fixed.',
        abstractCore: 'Track an iterated digit-square map.',
        solutionStepCount: 3,
        computationalHeaviness: 'low',
      },
      {
        ...archiveRows[1],
        statement: 'Find the least square satisfying three congruences.',
        answer: '289',
        solution: 'Combine the congruences with CRT and test the progression.',
        abstractCore: 'Combine modular conditions and find the smallest square.',
        solutionStepCount: 3,
        computationalHeaviness: 'medium',
      },
    ];
    const result = await upsertExternalProblems(db, records, { embed, batchSize: 2 });

    expect(result).toMatchObject({ processed: 2, upserted: 2, dryRun: false });
    expect(embed).toHaveBeenCalledTimes(2);
    expect(embed.mock.calls[0][1]).toEqual({ inputType: 'passage' });
    expect(upsert).toHaveBeenCalledTimes(2);
    expect(upsert.mock.calls[0][0].where).toEqual({ sourceUrl: records[0].sourceUrl });
    expect(upsert.mock.calls[0][0].create).toMatchObject({
      sourceUrl: records[0].sourceUrl,
      contest: records[0].contest,
      year: records[0].year,
      statement: records[0].statement,
      techniqueTags: records[0].techniqueTags,
    });
    expect(upsert.mock.calls[0][0].create).not.toHaveProperty('surfaceVec');
    expect(upsert.mock.calls[0][0].update).not.toHaveProperty('surfaceVec');
    expect(executeRaw).toHaveBeenCalledTimes(2);
    const [rawStrings, ...rawValues] = executeRaw.mock.calls[0];
    expect(rawStrings.join(' ')).toContain('UPDATE "ExternalProblem"');
    expect(rawStrings.join(' ')).toContain('"surfaceVec"');
    expect(rawValues).toContain(records[0].sourceUrl);
    expect(rawValues.some((value) => typeof value === 'string' && value.startsWith('[0.2,'))).toBe(true);
    expect(db.problem.upsert).not.toHaveBeenCalled();
    expect(db.problem.create).not.toHaveBeenCalled();

    const dry = await upsertExternalProblems(null, records, { dryRun: true });
    expect(dry).toMatchObject({ processed: 2, upserted: 0, dryRun: true });
    expect(dry.records[0].sourceUrl).toBe(records[0].sourceUrl);
  });

  it('runs the offline CLI in dry-run mode against an input archive', () => {
    const payload = JSON.stringify([
      {
        contest: 'Example Archive',
        year: 2024,
        round: 'Round 1',
        slot: 1,
        sourceUrl: 'https://example.test/problems/1',
        statement: 'Find $x$ when $2x=4$.',
        answer: '2',
        solution: 'Divide both sides by 2.',
      },
    ]);
    const output = execFileSync(
      process.execPath,
      [join(REPO_ROOT, 'scripts', 'ingest-external-corpus.ts'), '-', '--dry-run'],
      { cwd: REPO_ROOT, encoding: 'utf8', input: payload, timeout: 30000 }
    );
    expect(output).toContain('External corpus ingest: 1 record(s)');
    expect(output).toContain('1 record(s) validated');
    expect(output).toContain('Example Archive');
    expect(output).not.toContain('LAMT Demo Archive');
  });
});
