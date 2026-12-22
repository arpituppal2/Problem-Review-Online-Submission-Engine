import { describe, expect, it, vi } from 'vitest';
import { runScoutTool, buildWorkspaceSnapshot } from '../lib/scoutTools.js';
import { SCOUT_AGENT_TOOLS } from '../lib/scoutAgent.js';
import { runDemoScoutTool } from '../lib/demoScout.js';

const rows = [
  { id: 'p-a', organizationId: 'org-a', displayId: 'A-1', latex: 'Find 2+2.', topics: ['Algebra'], stage: 'Ready', eloRating: 1500, archiveStatus: 'Active', answer: '4', solution: 'secret', examProblemAssignments: [{ examId: 'exam-a' }] },
  { id: 'p-b', organizationId: 'org-b', displayId: 'B-1', latex: 'Foreign canary.', topics: ['Geometry'], stage: 'Draft', eloRating: 2400, archiveStatus: 'Active', examProblemAssignments: [] },
  { id: 'p-c', organizationId: 'org-a', displayId: 'A-2', latex: 'Other contest canary.', topics: ['Geometry'], stage: 'Ready', eloRating: 1900, archiveStatus: 'Active', examProblemAssignments: [{ examId: 'exam-b' }] },
];

const db = {
  problem: {
    findMany: vi.fn(async ({ where }) => rows.filter((row) => !where?.organizationId || row.organizationId === where.organizationId)),
    findFirst: vi.fn(async ({ where }) => rows.find((row) => row.organizationId === where?.organizationId) || null),
    count: vi.fn(async () => 1),
  },
  feedback: { findMany: vi.fn(async () => []) },
};

describe('Scout agent tools', () => {
  it('scopes search and snapshots to the session workspace and contest', async () => {
    const found = await runScoutTool(db, {
      organizationId: 'org-a', name: 'search_problems', args: { query: 'canary' },
      context: { page: '/exams/exam-a', exam: { examId: 'exam-a' } },
    });
    expect(JSON.stringify(found.payload)).not.toContain('Foreign');
    expect(JSON.stringify(found.payload)).not.toContain('Other contest');
    const snap = await buildWorkspaceSnapshot(db, { organizationId: 'org-a', context: { exam: { examId: 'exam-a' } } });
    expect(JSON.stringify(snap)).not.toContain('canary');
    expect(snap.problems.map((row) => row.code)).toEqual(['A-1']);
  });

  it('never returns answers or solutions from a problem lookup', async () => {
    const found = await runScoutTool(db, { organizationId: 'org-a', name: 'get_problem', args: { reference: 'a1' } });
    expect(found.payload.found).toBe(true);
    expect(found.payload).not.toHaveProperty('answer');
    expect(found.payload).not.toHaveProperty('solution');
    expect(JSON.stringify(found.payload)).not.toContain('secret');
  });

  it('returns creation dates, sorts newest first and opens the latest problem', async () => {
    const datedRows = [
      { id: 'p-old', organizationId: 'org-a', authorId: 'u1', displayId: 'CP-0001', latex: 'Old problem.', topics: ['Algebra'], stage: 'Ready', difficulty: 5, eloRating: 1500, archiveStatus: 'Active', createdAt: new Date('2026-01-10T10:00:00Z'), updatedAt: new Date('2026-01-11T10:00:00Z'), examProblemAssignments: [] },
      { id: 'p-new', organizationId: 'org-a', authorId: 'u1', displayId: 'CP-0003', latex: 'Newest own problem.', topics: ['Geometry'], stage: 'Draft', difficulty: 6, eloRating: 1600, archiveStatus: 'Active', createdAt: new Date('2026-03-20T10:00:00Z'), updatedAt: new Date('2026-03-21T10:00:00Z'), examProblemAssignments: [] },
      { id: 'p-other', organizationId: 'org-a', authorId: 'u2', displayId: 'CP-0002', latex: 'Newest workspace problem.', topics: ['Algebra'], stage: 'Ready', difficulty: 7, eloRating: 1700, archiveStatus: 'Active', createdAt: new Date('2026-04-01T10:00:00Z'), updatedAt: new Date('2026-04-02T10:00:00Z'), examProblemAssignments: [] },
      { id: 'p-arch', organizationId: 'org-a', authorId: 'u1', displayId: 'CP-0004', latex: 'Newest own published problem.', topics: ['Algebra'], stage: 'Published', difficulty: 6, eloRating: 1650, archiveStatus: 'Active', createdAt: new Date('2026-05-01T10:00:00Z'), updatedAt: new Date('2026-05-02T10:00:00Z'), examProblemAssignments: [] },
    ];
    const datedDb = {
      problem: {
        findMany: vi.fn(async () => datedRows),
        findFirst: vi.fn(async ({ where }) => {
          const text = JSON.stringify(where || {});
          return datedRows.find((row) => text.includes(`"${row.displayId}"`) || text.includes(`"${row.id}"`)) || null;
        }),
        count: vi.fn(async () => 4),
      },
      feedback: { findMany: vi.fn(async () => []) },
    };
    const search = SCOUT_AGENT_TOOLS.find((entry) => entry.function.name === 'search_problems');
    expect(search.function.parameters.properties.sort.enum).toEqual(['newest', 'oldest']);
    expect(search.function.parameters.properties.scope.enum).toEqual(['active', 'archived', 'all']);
    const open = SCOUT_AGENT_TOOLS.find((entry) => entry.function.name === 'open_problem');
    expect(open.function.description).toContain('mine true, sort "newest", scope "all" and limit 1');

    const newestMine = await runScoutTool(datedDb, {
      organizationId: 'org-a',
      name: 'search_problems',
      args: { mine: true, sort: 'newest', limit: 1 },
      identity: { userId: 'u1' },
    });
    expect(newestMine.payload.rows.map((row) => row.code)).toEqual(['CP-0003']);
    expect(newestMine.payload.rows[0].createdAt).toBe('2026-03-20T10:00:00.000Z');
    expect(newestMine.payload.rows[0].updatedAt).toBe('2026-03-21T10:00:00.000Z');

    const newestAll = await runScoutTool(datedDb, {
      organizationId: 'org-a',
      name: 'search_problems',
      args: { mine: true, sort: 'newest', scope: 'all', limit: 1 },
      identity: { userId: 'u1' },
    });
    expect(newestAll.payload.rows.map((row) => row.code)).toEqual(['CP-0004']);
    expect(newestAll.payload.rows[0].createdAt).toBe('2026-05-01T10:00:00.000Z');

    const snapshot = await buildWorkspaceSnapshot(datedDb, { organizationId: 'org-a' });
    expect(snapshot.problems.map((row) => row.code)).toEqual(['CP-0002', 'CP-0003', 'CP-0001']);
    expect(snapshot.problems[0].createdAt).toBe('2026-04-01T10:00:00.000Z');

    const opened = await runScoutTool(datedDb, {
      organizationId: 'org-a',
      name: 'open_problem',
      args: { reference: newestAll.payload.rows[0].code },
    });
    expect(opened.payload.found).toBe(true);
    expect(opened.action).toMatchObject({ type: 'navigate', path: '/problem/p-arch' });
  });

  it('orders demo overview newest first and supports newest demo search', async () => {
    const older = { id: 'demo-old', displayId: 'CP-0001', organizationId: 'org-a', authorId: 'demo-user', latex: 'Older demo problem.', topics: ['Algebra'], stage: 'Ready', difficulty: 5, createdAt: '2026-02-01T10:00:00Z', updatedAt: '2026-02-02T10:00:00Z' };
    const newer = { id: 'demo-new', displayId: 'CP-0002', organizationId: 'org-a', authorId: 'demo-user', latex: 'Newer demo problem.', topics: ['Geometry'], stage: 'Draft', difficulty: 6, createdAt: '2026-03-05T10:00:00Z', updatedAt: '2026-03-06T10:00:00Z' };
    const state = {
      organization: { current: { id: 'org-a', name: 'Demo Workspace' } },
      problems: { current: [older, newer] },
      archived: { current: [] },
      exams: { current: [] },
      users: { current: [] },
      notifications: { current: [] },
    };
    const overview = await runDemoScoutTool({ state, name: 'workspace_overview' });
    expect(overview.payload.problems.map((row) => row.code)).toEqual(['CP-0002', 'CP-0001']);
    expect(overview.payload.problems[0].createdAt).toBe('2026-03-05T10:00:00Z');
    const newest = await runDemoScoutTool({ state, name: 'search_problems', args: { mine: true, sort: 'newest', limit: 1 } });
    expect(newest.payload.rows.map((row) => row.code)).toEqual(['CP-0002']);
    expect(newest.payload.rows[0].createdAt).toBe('2026-03-05T10:00:00Z');

    const archivedNewest = { ...newer, id: 'demo-arch', displayId: 'CP-0003', stage: 'Archived', createdAt: '2026-04-01T10:00:00Z' };
    const withArchive = { ...state, archived: { current: [archivedNewest] } };
    const activeOnly = await runDemoScoutTool({ state: withArchive, name: 'search_problems', args: { mine: true, sort: 'newest', limit: 1 } });
    expect(activeOnly.payload.rows.map((row) => row.code)).toEqual(['CP-0002']);
    const acrossArchive = await runDemoScoutTool({ state: withArchive, name: 'search_problems', args: { mine: true, sort: 'newest', scope: 'all', limit: 1 } });
    expect(acrossArchive.payload.rows.map((row) => row.code)).toEqual(['CP-0003']);
  });

  it('ranks rare mathematical terms and rejects unrelated single common-word matches', async () => {
    const relevanceRows = [
      { id: 'p-num', organizationId: 'org-a', displayId: 'NT-0001', latex: 'Find the number of positive integers n <= 1000 such that n^2 + n is divisible by 12.', topics: ['Number Theory'], stage: 'Endorsed', difficulty: '5', eloRating: 1500, archiveStatus: 'Active', examProblemAssignments: [] },
      { id: 'p-dom', organizationId: 'org-a', displayId: 'CO-0001', latex: 'A 4x4 grid is tiled by 1x2 dominoes. Prove that the number of horizontal dominoes is even.', topics: ['Combinatorics'], stage: 'Idea', difficulty: '7', eloRating: 1600, archiveStatus: 'Active', examProblemAssignments: [] },
      { id: 'p-sq', organizationId: 'org-a', displayId: 'CO-0002', latex: 'Determine the largest integer k such that every k-element subset of {1,2,...,2026} contains two elements whose sum is a perfect square.', topics: ['Combinatorics', 'Number Theory'], stage: 'Endorsed', difficulty: '9', eloRating: 1700, archiveStatus: 'Active', examProblemAssignments: [] },
      { id: 'p-frac', organizationId: 'org-a', displayId: 'NT-0002', latex: 'Prove that the fraction $\\frac{21n+4}{14n+3}$ is irreducible for every natural number $n$.', topics: ['Number Theory', 'Proof'], stage: 'Endorsed', difficulty: '3', eloRating: 1400, archiveStatus: 'Active', examProblemAssignments: [] },
    ];
    const dbFor = (rows) => ({ problem: { findMany: vi.fn(async () => rows) } });
    const query = '21n+4 14n+3 irreducible fraction natural number';

    const decoysOnly = await runScoutTool(dbFor(relevanceRows.slice(0, 3)), {
      organizationId: 'org-a', name: 'search_problems', args: { query, limit: 8 },
    });
    expect(decoysOnly.payload.count).toBe(0);
    expect(decoysOnly.payload.rows).toEqual([]);

    const exactMatch = await runScoutTool(dbFor(relevanceRows), {
      organizationId: 'org-a', name: 'search_problems', args: { query, limit: 8 },
    });
    expect(exactMatch.payload.rows.map((row) => row.code)).toEqual(['NT-0002']);

    const theory = await runScoutTool(dbFor(relevanceRows.slice(0, 3)), {
      organizationId: 'org-a', name: 'search_problems', args: { query: 'number theory', limit: 8 },
    });
    expect(theory.payload.rows.map((row) => row.code).sort()).toEqual(['CO-0002', 'NT-0001']);

    const weakRow = { ...relevanceRows[0], id: 'p-weak', displayId: 'NT-0003', latex: 'Prove that for every natural number n, n^2 + n is even. The number n is arbitrary.' };
    const strongRow = { ...relevanceRows[3], id: 'p-strong', displayId: 'NT-0004' };
    const ranked = await runScoutTool(dbFor([weakRow, strongRow]), {
      organizationId: 'org-a', name: 'search_problems', args: { query: 'natural number fraction', limit: 8 },
    });
    expect(ranked.payload.rows.map((row) => row.code)).toEqual(['NT-0004', 'NT-0003']);

    const demoState = {
      organization: { current: { id: 'demo-workspace', name: 'Demo' } },
      problems: { current: relevanceRows.slice(0, 3).map((row, index) => ({ ...row, id: `demo-${index}`, organizationId: 'demo-workspace', authorId: 'demo-user' })) },
      archived: { current: [] },
      exams: { current: [] },
      users: { current: [] },
      leaderboard: [],
      notifications: { current: [] },
    };
    const demoDecoys = await runDemoScoutTool({ state: demoState, name: 'search_problems', args: { query, limit: 8 } });
    expect(demoDecoys.payload.count).toBe(0);
  });
});
