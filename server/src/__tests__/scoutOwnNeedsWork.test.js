import { describe, expect, it, vi } from 'vitest';
import { SCOUT_AGENT_TOOLS } from '../lib/scoutAgent.js';
import { buildScoutChatMessages } from '../lib/scoutSkills.js';
import { buildScoutSignals, buildWorkspacePriorities, runScoutTool } from '../lib/scoutTools.js';
import { buildDemoScoutSignals, runDemoScoutTool, runDemoScoutTurn } from '../lib/demoScout.js';

const ownRows = Array.from({ length: 10 }, (_, index) => ({
  id: `p-own-${index + 1}`,
  organizationId: 'org-a',
  displayId: `OWN-${String(index + 1).padStart(4, '0')}`,
  authorId: 'u-me',
  latex: `Own problem ${index + 1}.`,
  topics: ['Algebra'],
  stage: 'Needs Review',
  difficulty: 5,
  eloRating: 1500 + index,
  eloAttempts: index,
  archiveStatus: 'Active',
}));

const otherRows = [
  {
    id: 'p-other-1',
    organizationId: 'org-a',
    displayId: 'OTH-0001',
    authorId: 'u-other',
    latex: 'Other author problem.',
    topics: ['Geometry'],
    stage: 'Needs Review',
    difficulty: 6,
    eloRating: 1700,
    eloAttempts: 1,
    archiveStatus: 'Active',
  },
  {
    id: 'p-draft-1',
    organizationId: 'org-a',
    displayId: 'DRF-0001',
    authorId: 'u-me',
    latex: 'Own draft problem.',
    topics: ['Combinatorics'],
    stage: 'Draft',
    difficulty: 4,
    eloRating: 1400,
    eloAttempts: 0,
    archiveStatus: 'Active',
  },
  {
    id: 'p-archived-1',
    organizationId: 'org-a',
    displayId: 'ARC-0001',
    authorId: 'u-me',
    latex: 'Archived own problem.',
    topics: ['Algebra'],
    stage: 'Needs Review',
    difficulty: 5,
    eloRating: 1500,
    eloAttempts: 0,
    archiveStatus: 'Archived',
  },
];

const allRows = [...ownRows, ...otherRows];

const matchesWhere = (row, where = {}) => {
  if (where.organizationId && row.organizationId !== where.organizationId) return false;
  if (where.authorId && row.authorId !== where.authorId) return false;
  if (where.archiveStatus && row.archiveStatus !== where.archiveStatus) return false;
  if (where.stage?.contains && !String(row.stage || '').toLowerCase().includes(String(where.stage.contains).toLowerCase())) return false;
  return true;
};

const makeDb = () => ({
  problem: {
    findMany: vi.fn(async ({ where } = {}) => allRows.filter((row) => matchesWhere(row, where))),
    count: vi.fn(async ({ where } = {}) => allRows.filter((row) => matchesWhere(row, where)).length),
  },
  exam: {
    findMany: vi.fn(async () => [{
      id: 'exam-1',
      name: 'Algebra Paper',
      questionsPerSet: 5,
      examProblemAssignments: [{ problemId: 'p-own-1' }, { problemId: 'p-own-2' }],
    }]),
  },
  feedback: { findMany: vi.fn(async () => []) },
});

const demoRows = [
  { id: 'd-own-1', displayId: 'OWN-0001', authorId: 'demo-user', stage: 'Needs Review', topics: ['Algebra'], latex: 'Own one.', eloRating: 1500, archiveStatus: 'Active' },
  { id: 'd-own-2', displayId: 'OWN-0002', authorId: 'demo-user', stage: 'Needs Review', topics: ['Geometry'], latex: 'Own two.', eloRating: 1600, archiveStatus: 'Active' },
  { id: 'd-other-1', displayId: 'OTH-0001', authorId: 'u2', stage: 'Needs Review', topics: ['Algebra'], latex: 'Other one.', eloRating: 1700, archiveStatus: 'Active' },
];

const demoState = {
  problems: { current: demoRows },
  archived: { current: [] },
  exams: { current: [] },
  users: { current: [] },
  leaderboard: [],
  notifications: { current: [] },
  organization: { current: { name: 'Demo Review Workspace' } },
};

describe('Scout own Needs Review work', () => {
  it('separates the member’s own Needs Review problems from review work for others', async () => {
    const result = await buildWorkspacePriorities(makeDb(), {
      organizationId: 'org-a',
      identity: { userId: 'u-me' },
    });

    expect(result.ownNeedsWork.count).toBe(10);
    expect(result.ownNeedsWork.items).toHaveLength(10);
    expect(result.ownNeedsWork.items.every((item) =>
      item.kind === 'fix' && item.own === true && item.path.endsWith('/fix')
    )).toBe(true);
    expect(result.ownNeedsWork.items.map((item) => item.code)).toContain('OWN-0010');
    expect(result.priorities[0]).toMatchObject({ kind: 'fix', own: true });
    expect(result.priorities.some((item) => item.code === 'OWN-0001' && item.kind === 'review')).toBe(false);
    expect(result.priorities.some((item) =>
      item.code === 'OTH-0001' && item.kind === 'review' && item.own === false && item.path === '/problem/p-other-1'
    )).toBe(true);
    expect(result.counts).toMatchObject({ ownNeedsWork: 10, review: 1, drafts: 1, examSlots: 1 });
  });

  it('passes the member identity through workspace_priorities and links own fixes to the fix page', async () => {
    const tool = await runScoutTool(makeDb(), {
      organizationId: 'org-a',
      name: 'workspace_priorities',
      identity: { userId: 'u-me' },
    });
    expect(tool.payload.ownNeedsWork.count).toBe(10);
    expect(tool.sources[0].path).toMatch(/\/problem\/p-own-\d+\/fix$/);
    expect(tool.sources).toHaveLength(tool.payload.priorities.length);
    expect(tool.sources.map((row) => row.path)).toEqual(tool.payload.priorities.map((row) => row.path));
    expect(tool.payload.citations).toContain('Cite priorities rows only');
  });

  it('supports mine true in live and demo problem searches', async () => {
    const live = await runScoutTool(makeDb(), {
      organizationId: 'org-a',
      name: 'search_problems',
      args: { stage: 'Needs Review', mine: true, limit: 8 },
      identity: { userId: 'u-me' },
    });
    expect(live.payload.count).toBe(10);
    expect(live.payload.rows.every((row) => row.code.startsWith('OWN-'))).toBe(true);

    const all = await runScoutTool(makeDb(), {
      organizationId: 'org-a',
      name: 'search_problems',
      args: { stage: 'Needs Review', limit: 8 },
    });
    expect(all.payload.rows.some((row) => row.code === 'OTH-0001')).toBe(true);

    const demo = await runDemoScoutTool({
      state: demoState,
      name: 'search_problems',
      args: { stage: 'Needs Review', mine: true },
      identity: { userId: 'demo-user' },
    });
    expect(demo.payload.rows.map((row) => row.code).sort()).toEqual(['OWN-0001', 'OWN-0002']);
  });

  it('shows an own-fix signal first on the empty Scout canvas', async () => {
    const live = await buildScoutSignals(makeDb(), {
      organizationId: 'org-a',
      identity: { userId: 'u-me' },
    });
    expect(live.suggestions[0]).toMatchObject({ id: 'own-needs-work', label: 'Your Problem Needs Work' });
    expect(live.suggestions[0].detail).toContain('10 of your problems need work');
    expect(live.suggestions.some((row) => row.id === 'review-blocker')).toBe(true);

    const demo = buildDemoScoutSignals(demoState, { userId: 'demo-user' });
    expect(demo.suggestions[0]).toMatchObject({ id: 'own-needs-work', label: 'Your Problem Needs Work' });
    expect(demo.suggestions[0].detail).toContain('2 of your problems need work');
    expect(demo.suggestions.some((row) => row.id === 'review-blocker')).toBe(true);
  });

  it('returns own Needs Review fixes in the demo priorities tool and tool loop', async () => {
    const demo = await runDemoScoutTool({
      state: demoState,
      name: 'workspace_priorities',
      identity: { userId: 'demo-user' },
    });
    expect(demo.payload.ownNeedsWork.count).toBe(2);
    expect(demo.payload.ownNeedsWork.items.every((item) => item.kind === 'fix' && item.path.endsWith('/fix'))).toBe(true);
    expect(demo.payload.priorities.some((item) => item.code === 'OTH-0001' && item.kind === 'review')).toBe(true);
    expect(demo.sources[0]).toMatchObject({
      label: demo.payload.priorities[0].code,
      path: demo.payload.priorities[0].path,
    });
    expect(demo.sources[0].path).toMatch(/\/fix$/);

    let calls = 0;
    let toolMessages = '';
    const turn = await runDemoScoutTurn({
      message: 'what needs working?',
      context: { page: '/scout' },
      state: demoState,
      identity: { userId: 'demo-user', role: 'prose_manager', workspace: 'Demo Review Workspace', name: 'Jordan Lee' },
      callModel: async (messages) => {
        calls += 1;
        if (calls === 1) {
          return {
            content: '',
            toolCalls: [{
              id: 'call_priorities',
              type: 'function',
              function: { name: 'workspace_priorities', arguments: '{}' },
            }],
          };
        }
        toolMessages = JSON.stringify(messages);
        return 'You have 2 problems in Needs Review: OWN-0001 and OWN-0002.';
      },
    });
    expect(toolMessages).toContain('ownNeedsWork');
    expect(toolMessages).toContain('/problem/d-own-1/fix');
    expect(turn.reply).toContain('OWN-0001');
  });

  it('keeps own Needs Review items when newer own drafts fill the own-rows cap', async () => {
    const drafts = Array.from({ length: 200 }, (_, index) => ({
      ...ownRows[0],
      id: `p-draft-${index + 1}`,
      displayId: `DRF-${String(index + 1).padStart(4, '0')}`,
      stage: 'Draft',
    }));
    const reviews = ownRows.slice(0, 3);
    const rows = [...drafts, ...reviews];
    const db = {
      problem: {
        findMany: vi.fn(async ({ where = {}, take } = {}) =>
          rows.filter((row) => matchesWhere(row, where)).slice(0, take || rows.length)
        ),
        count: vi.fn(async ({ where } = {}) => rows.filter((row) => matchesWhere(row, where)).length),
      },
      feedback: { findMany: vi.fn(async () => []) },
    };
    const result = await buildWorkspacePriorities(db, {
      organizationId: 'org-a',
      identity: { userId: 'u-me' },
    });
    expect(result.ownNeedsWork.count).toBe(3);
    expect(result.ownNeedsWork.items.map((item) => item.code).sort()).toEqual(['OWN-0001', 'OWN-0002', 'OWN-0003']);
  });

  it('finds own problems beyond the 400-row workspace cap when mine is true', async () => {
    const manyOther = Array.from({ length: 400 }, (_, index) => ({
      ...otherRows[0],
      id: `p-other-${index + 1}`,
      displayId: `OTH-${String(index + 1).padStart(4, '0')}`,
    }));
    const rows = [...manyOther, ...ownRows.slice(0, 3)];
    const db = {
      problem: {
        findMany: vi.fn(async ({ where = {}, take } = {}) =>
          rows.filter((row) => matchesWhere(row, where)).slice(0, take || rows.length)
        ),
      },
      feedback: { findMany: vi.fn(async () => []) },
    };
    const result = await runScoutTool(db, {
      organizationId: 'org-a',
      name: 'search_problems',
      args: { stage: 'Needs Review', mine: true, limit: 8 },
      identity: { userId: 'u-me' },
    });
    expect(result.payload.count).toBe(3);
    expect(result.payload.rows.map((row) => row.code).sort()).toEqual(['OWN-0001', 'OWN-0002', 'OWN-0003']);
  });

  it('marks own Needs Work as truncated when more than 12 exist', async () => {
    const manyOwn = Array.from({ length: 15 }, (_, index) => ({
      ...ownRows[0],
      id: `p-many-${index + 1}`,
      displayId: `MAN-${String(index + 1).padStart(4, '0')}`,
    }));
    const db = {
      problem: {
        findMany: vi.fn(async ({ where = {} } = {}) => manyOwn.filter((row) => matchesWhere(row, where))),
        count: vi.fn(async ({ where = {} } = {}) => manyOwn.filter((row) => matchesWhere(row, where)).length),
      },
      feedback: { findMany: vi.fn(async () => []) },
    };
    const live = await buildWorkspacePriorities(db, {
      organizationId: 'org-a',
      identity: { userId: 'u-me' },
    });
    expect(live.ownNeedsWork).toMatchObject({ count: 15, shown: 12, truncated: true });
    expect(live.ownNeedsWork.items).toHaveLength(12);

    const demoRowsMany = Array.from({ length: 15 }, (_, index) => ({
      ...demoRows[0],
      id: `d-many-${index + 1}`,
      displayId: `MAN-${String(index + 1).padStart(4, '0')}`,
    }));
    const demo = await runDemoScoutTool({
      state: { ...demoState, problems: { current: demoRowsMany } },
      name: 'workspace_priorities',
      identity: { userId: 'demo-user' },
    });
    expect(demo.payload.ownNeedsWork).toMatchObject({ count: 15, shown: 12, truncated: true });
    expect(demo.sources).toHaveLength(demo.payload.priorities.length);
    expect(demo.payload.priorities).toHaveLength(12);
  });

  it('returns an explicit error when mine is true without a member identity', async () => {
    const result = await runScoutTool(makeDb(), {
      organizationId: 'org-a',
      name: 'search_problems',
      args: { mine: true },
    });
    expect(result.payload).toMatchObject({ count: 0, rows: [], error: 'MINE_REQUIRES_IDENTITY' });
  });

  it('tells Scout to report own Needs Review problems as fixes, not reviews', () => {
    const system = buildScoutChatMessages({ message: 'what needs working?' })[0].content;
    expect(system).toContain('ownNeedsWork');
    expect(system).toContain('never tell the member to review their own problem');
    expect(system).toContain('ownNeedsWork.truncated');
    expect(system).toContain('search_problems with mine true');

    const prioritiesTool = SCOUT_AGENT_TOOLS.find((entry) => entry.function.name === 'workspace_priorities');
    expect(prioritiesTool.function.description).toContain('ownNeedsWork');
    expect(prioritiesTool.function.description).toContain('ownNeedsWork.truncated');
    expect(prioritiesTool.function.description).toContain('Never tell the member to review their own problem');

    const searchTool = SCOUT_AGENT_TOOLS.find((entry) => entry.function.name === 'search_problems');
    expect(searchTool.function.parameters.properties).toHaveProperty('mine');
  });
});
