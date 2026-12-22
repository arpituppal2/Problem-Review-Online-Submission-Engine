// Scout can take a member to a problem's review page, not only its read-only
// problem page. The model picks open_review (or a /review/<code> route), the
// server resolves the code inside the workspace, and the action targets the
// review desk for that problem.
import { describe, expect, it, vi } from 'vitest';
import { executeScout } from '../lib/scoutSkills.js';
import { runScoutTool } from '../lib/scoutTools.js';
import { runDemoScoutTurn } from '../lib/demoScout.js';
import { SCOUT_AGENT_TOOLS } from '../lib/scoutAgent.js';
import { turnEvents } from '../lib/scoutReports.js';
import {
  DEMO_ARCHIVED,
  DEMO_EXAMS,
  DEMO_LEADERBOARD,
  DEMO_NOTIFICATIONS,
  DEMO_ORGANIZATION,
  DEMO_PROBLEMS,
  DEMO_USER,
} from '../lib/demoData.js';

const PROBLEM = {
  id: 'p-1',
  organizationId: 'org-a',
  authorId: 'u-author',
  displayId: 'NW-0001',
  displayIdAliases: [],
  latex: 'Find the number of triangles.',
  topics: ['Combinatorics'],
  stage: 'Draft',
  difficulty: '3',
  eloRating: 1310,
  archiveStatus: 'Active',
};

const makeDb = (problem = null) => ({
  problem: {
    findFirst: vi.fn(async ({ where }) =>
      problem && (!where?.organizationId || where.organizationId === problem.organizationId) ? problem : null
    ),
    findMany: vi.fn(async ({ where }) =>
      problem && (!where?.organizationId || where.organizationId === problem.organizationId) ? [problem] : []
    ),
  },
  feedback: { findMany: vi.fn(async () => []) },
});

const demoState = () => ({
  organization: { current: DEMO_ORGANIZATION },
  users: { current: [DEMO_USER] },
  problems: { current: DEMO_PROBLEMS },
  archived: { current: DEMO_ARCHIVED },
  exams: { current: DEMO_EXAMS },
  leaderboard: DEMO_LEADERBOARD,
  myFeedback: { current: [] },
  notifications: {
    current: DEMO_NOTIFICATIONS.map((row) => ({ ...row, organizationId: DEMO_ORGANIZATION.id })),
  },
});

describe('Scout review-page navigation', () => {
  it('offers open_review as a tool and names it in the prompt', async () => {
    const tool = SCOUT_AGENT_TOOLS.find((entry) => entry.function.name === 'open_review');
    expect(tool).toBeTruthy();
    expect(tool.function.parameters.properties.reference).toBeTruthy();

    const db = makeDb(PROBLEM);
    const callModel = vi.fn(async (messages) => {
      if (!messages.some((row) => row.role === 'tool')) {
        return {
          content: '',
          toolCalls: [{
            id: 'call_review',
            type: 'function',
            function: { name: 'open_review', arguments: JSON.stringify({ reference: 'NW-0001' }) },
          }],
        };
      }
      return 'The review page for NW-0001 is ready.';
    });
    const result = await executeScout({
      db,
      organizationId: 'org-a',
      message: 'open it up',
      context: { page: '/inbox' },
      identity: { userId: 'u-1', role: 'admin', workspace: 'Northwind' },
      callModel,
    });
    const system = callModel.mock.calls[0][0]
      .find((row) => row.role === 'system')?.content || '';
    expect(system).toContain('open_review');
    expect(db.problem.findFirst.mock.calls[0][0].where.organizationId).toBe('org-a');
    expect(result.action).toEqual({ type: 'navigate', path: '/review/p-1', label: 'Review NW-0001' });
    expect(result.allowedIds).toContain('p-1');
    expect(result.sources[0].path).toBe('/review/p-1');
    const trace = turnEvents({ skill: 'chat', action: result.action, sources: result.sources });
    expect(trace.actionPath).toBe('/review/p-1');
    expect(trace.sources[0].path).toBe('/review/p-1');
  });

  it('scopes review lookups to the caller workspace and never crosses organizations', async () => {
    const db = makeDb(PROBLEM);
    const result = await runScoutTool(db, {
      organizationId: 'org-b',
      name: 'open_review',
      args: { reference: 'NW-0001' },
    });
    expect(result.action).toBeUndefined();
    expect(result.payload).toMatchObject({ found: false });
    expect(db.problem.findFirst.mock.calls[0][0].where.organizationId).toBe('org-b');
  });

  it('sends the author to the problem page instead of a review dead end', async () => {
    const result = await runScoutTool(makeDb({ ...PROBLEM, authorId: 'u-1' }), {
      organizationId: 'org-a',
      identity: { userId: 'u-1' },
      name: 'open_review',
      args: { reference: 'NW-0001' },
    });
    expect(result.payload).toMatchObject({ found: true, canReview: false });
    expect(result.action).toEqual({ type: 'navigate', path: '/problem/p-1', label: 'Go to NW-0001' });
    expect(result.sources[0].path).toBe('/problem/p-1');
  });

  it('does not invent a review page for an unknown problem', async () => {
    const result = await runScoutTool(makeDb(), {
      organizationId: 'org-a',
      name: 'open_review',
      args: { reference: 'ZZ-9999' },
    });
    expect(result.action).toBeUndefined();
    expect(result.payload).toMatchObject({ found: false, reference: 'ZZ-9999' });
  });

  it('falls back to the problem in view when no reference is given', async () => {
    const result = await runScoutTool(makeDb(PROBLEM), {
      organizationId: 'org-a',
      name: 'open_review',
      args: {},
      context: { page: '/problem/p-1', problem: { id: 'p-1', displayId: 'NW-0001' } },
    });
    expect(result.action).toEqual({ type: 'navigate', path: '/review/p-1', label: 'Review NW-0001' });
  });

  it('resolves a review path or a named review request passed to navigate', async () => {
    for (const page of ['/review/NW-0001', '/feedback/NW-0001', 'review NW-0001', 'open the review page for NW-0001']) {
      const result = await runScoutTool(makeDb(PROBLEM), {
        organizationId: 'org-a',
        name: 'navigate',
        args: { page },
      });
      expect(result.action, page).toEqual({ type: 'navigate', path: '/review/p-1', label: 'Review NW-0001' });
      expect(result.allowedIds, page).toEqual(['p-1']);
    }
    for (const page of ['review queue', '/review/queue', '/review']) {
      const queue = await runScoutTool(makeDb(PROBLEM), {
        organizationId: 'org-a',
        name: 'navigate',
        args: { page },
      });
      expect(queue.action, page).toEqual({ type: 'navigate', path: '/feedback', label: 'Go to Review Queue' });
    }
  });

  it('opens the review page in the demo workspace with the problem record id', async () => {
    let calls = 0;
    const turn = await runDemoScoutTurn({
      message: 'open it up',
      context: { page: '/inbox' },
      state: demoState(),
      callModel: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            content: '',
            toolCalls: [{
              id: 'call_review',
              type: 'function',
              function: { name: 'open_review', arguments: JSON.stringify({ reference: 'CP-0001' }) },
            }],
          };
        }
        return 'The review page for CP-0001 is ready.';
      },
    });
    expect(turn.action).toEqual({ type: 'navigate', path: '/review/I-0003', label: 'Review CP-0001' });
    expect(turn.reply).toContain('review page');

    let directCalls = 0;
    const direct = await runDemoScoutTurn({
      message: 'review CP-0001',
      context: { page: '/inbox' },
      state: demoState(),
      callModel: async () => {
        directCalls += 1;
        if (directCalls === 1) {
          return {
            content: '',
            toolCalls: [{
              id: 'call_nav',
              type: 'function',
              function: { name: 'navigate', arguments: JSON.stringify({ page: 'review CP-0001' }) },
            }],
          };
        }
        return 'The review page for CP-0001 is ready.';
      },
    });
    expect(direct.action).toEqual({ type: 'navigate', path: '/review/I-0003', label: 'Review CP-0001' });

    const ownState = demoState();
    ownState.problems = {
      current: ownState.problems.current.map((problem) =>
        problem.displayId === 'CP-0001' ? { ...problem, authorId: DEMO_USER.id } : problem
      ),
    };
    let ownCalls = 0;
    let ownToolOutput = '';
    const ownTurn = await runDemoScoutTurn({
      message: 'review CP-0001',
      context: { page: '/inbox' },
      state: ownState,
      callModel: async (input) => {
        const messages = Array.isArray(input) ? input : input?.messages || [];
        ownCalls += 1;
        if (ownCalls === 1) {
          return {
            content: '',
            toolCalls: [{
              id: 'call_own',
              type: 'function',
              function: { name: 'open_review', arguments: JSON.stringify({ reference: 'CP-0001' }) },
            }],
          };
        }
        ownToolOutput = String(messages.filter((row) => row.role === 'tool').at(-1)?.content || '');
        return 'You wrote this problem, so here is its page.';
      },
    });
    expect(ownToolOutput).toContain('"canReview":false');
    expect(ownTurn.action).toEqual({ type: 'navigate', path: '/problem/I-0003', label: 'Go to CP-0001' });
  });
});
