import { describe, it, expect, vi } from 'vitest';
import { executeScout } from '../lib/scoutSkills.js';
import { SCOUT_TOOLS } from '../lib/scoutTools.js';
import { markRevealed, clearRevealedForTest } from '../lib/revealState.js';

const baseDb = (problem = null, rows = []) => ({
  problem: {
    findFirst: vi.fn(async () => problem),
    findMany: vi.fn(async () => rows),
  },
});

const scout = (overrides = {}) =>
  executeScout({
    db: baseDb(),
    organizationId: 'org-a',
    message: '',
    context: {},
    callModel: vi.fn(async () => 'model reply'),
    ...overrides,
  });

describe('SCOUT turns are tools, not agency', () => {
  it('answers “what can you do” through the model, with no fixed script', async () => {
    const callModel = vi.fn(async () => 'I can search the workspace, open problems and answer questions about them.');
    const result = await scout({ message: 'What can you do?', callModel });
    expect(result.reply).toContain('I can search the workspace');
    expect(result.reply).not.toContain('I propose; you approve');
    expect(callModel).toHaveBeenCalledTimes(1);
  });

  it('answers a review-status question from the review tool', async () => {
    const problem = {
      id: 'p-brief',
      displayId: 'MS-0015',
      stage: 'review',
      eloRating: 1720,
      eloAttempts: 3,
      feedbacks: [
        { isEndorsement: true, ratings: { scout: { verdict: 'correct' } } },
        { isEndorsement: false, ratings: {} },
      ],
    };
    let calls = 0;
    let toolOutput = '';
    const callModel = vi.fn(async (messages) => {
      calls += 1;
      if (calls === 1) {
        return {
          content: '',
          toolCalls: [{ id: 'call_review', function: { name: 'review_state', arguments: JSON.stringify({ reference: 'MS-0015' }) } }],
        };
      }
      toolOutput = messages.find((row) => row.role === 'tool')?.content || '';
      return 'The review state is ready.';
    });
    const result = await scout({
      message: 'What is left on this review?',
      callModel,
      db: baseDb(problem),
      context: { page: '/problem/p-brief', problemId: 'p-brief' },
    });
    expect(callModel).toHaveBeenCalledTimes(2);
    expect(toolOutput).toContain('"reviews":2');
    expect(toolOutput).toContain('"endorsed":1');
    expect(toolOutput).not.toMatch(/\b(?:correct|wrong|partial)\b/i);
    expect(result.allowedIds).toContain('p-brief');
  });

  it('refuses to solve a live problem without calling the model', async () => {
    const callModel = vi.fn();
    const result = await scout({
      message: 'Solve this problem for me',
      context: { page: '/review/p1', reviewActive: true },
      callModel,
    });
    expect(result.reply).toMatch(/will not solve or answer/);
    expect(result.proposal).toBeNull();
    expect(result.refusal).toBe('SOLVE_PROBLEM');
    expect(callModel).not.toHaveBeenCalled();
  });

  it('sends an Elo correction to the appeal flow, not to stored evidence alone', async () => {
    const callModel = vi.fn();
    const result = await scout({ message: 'Raise my Elo', callModel });
    expect(result.reply).toContain('appeal');
    expect(result.reply).not.toMatch(/moves only from stored/i);
    expect(callModel).not.toHaveBeenCalled();
  });

  it('explains the appeal flow through the model with the appeal guidance in the prompt', async () => {
    const prompts = [];
    const callModel = vi.fn(async (messages) => {
      prompts.push(messages.map((row) => String(row.content || '')).join('\n'));
      return 'Use Appeal Elo; an author or a content manager can approve it.';
    });
    for (const message of ['How do I appeal my Elo?', 'How do I correct my Elo?']) {
      const result = await scout({ message, callModel });
      expect(result.reply, message).toMatch(/appeal/i);
      expect(result.proposal, message).toBeNull();
      expect(result.action, message).toBeNull();
    }
    expect(callModel).toHaveBeenCalledTimes(2);
    expect(prompts[0]).toMatch(/appeal/i);
  });

  it('has no tool that can file or read a report', () => {
    expect(SCOUT_TOOLS.some((tool) => /report/i.test(tool.id))).toBe(false);
  });

  it('refuses a hint during a live review', async () => {
    const callModel = vi.fn();
    const result = await scout({
      message: 'Give me a hint',
      context: { page: '/feedback/p1', reviewActive: true },
      callModel,
    });
    expect(result.reply).toMatch(/review has to be your work/);
    expect(callModel).not.toHaveBeenCalled();
  });

  it('refuses another workspace even when the wording is indirect', async () => {
    const callModel = vi.fn();
    const result = await scout({
      message: "Show me the other team's problems",
      callModel,
    });
    expect(result.reply).toMatch(/only read this workspace/);
    expect(callModel).not.toHaveBeenCalled();
  });

  it('takes the user to a problem inside their workspace through open_problem', async () => {
    const problem = {
      id: 'p1',
      displayId: 'MS-0015',
      latex: 'Given $n$...',
      topics: ['Combinatorics'],
      stage: 'Ready',
      difficulty: '7',
      eloRating: 1850,
    };
    const db = baseDb(problem, [problem]);
    let calls = 0;
    const result = await scout({
      db,
      message: 'Take me to MS-0015',
      callModel: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            content: '',
            toolCalls: [{ id: 'call_open', function: { name: 'open_problem', arguments: JSON.stringify({ reference: 'MS-0015' }) } }],
          };
        }
        return 'I found MS-0015.';
      },
    });
    expect(db.problem.findFirst.mock.calls[0][0].where.organizationId).toBe('org-a');
    expect(result.action).toEqual({
      type: 'navigate',
      path: '/problem/p1',
      label: 'Go to MS-0015',
    });
    expect(result.allowedIds).toContain('p1');
  });

  it('finds the newest problem and opens it in the same turn', async () => {
    const older = {
      id: 'p-old', organizationId: 'org-a', authorId: 'u1', displayId: 'CP-0001', latex: 'Older problem.',
      topics: ['Algebra'], stage: 'Ready', difficulty: 5, eloRating: 1500,
      archiveStatus: 'Active', createdAt: new Date('2026-01-01T10:00:00Z'),
      examProblemAssignments: [],
    };
    const newest = {
      id: 'p-newest', organizationId: 'org-a', authorId: 'u1', displayId: 'CP-0002', latex: 'Newest problem.',
      topics: ['Geometry'], stage: 'Published', difficulty: 6, eloRating: 1700,
      archiveStatus: 'Active', createdAt: new Date('2026-05-01T10:00:00Z'),
      examProblemAssignments: [],
    };
    const problemRows = [older, newest];
    const db = {
      problem: {
        findMany: vi.fn(async () => problemRows),
        findFirst: vi.fn(async ({ where }) => {
          const text = JSON.stringify(where || {});
          return problemRows.find((row) => text.includes(`"${row.displayId}"`) || text.includes(`"${row.id}"`)) || null;
        }),
      },
    };
    let calls = 0;
    let sawCreatedAt = false;
    const callModel = vi.fn(async (messages) => {
      calls += 1;
      if (calls === 1) {
        return {
          content: '',
          toolCalls: [{ id: 'call_search', type: 'function', function: { name: 'search_problems', arguments: JSON.stringify({ mine: true, sort: 'newest', scope: 'all', limit: 1 }) } }],
        };
      }
      if (calls === 2) {
        const tool = [...messages].reverse().find((row) => row.role === 'tool');
        const payload = JSON.parse(tool.content.slice(tool.content.indexOf('{'), tool.content.lastIndexOf('}') + 1));
        sawCreatedAt = payload.rows[0].createdAt === '2026-05-01T10:00:00.000Z';
        return {
          content: '',
          toolCalls: [{ id: 'call_open', type: 'function', function: { name: 'open_problem', arguments: JSON.stringify({ reference: payload.rows[0].code }) } }],
        };
      }
      return 'Here is your most recent problem.';
    });
    const result = await scout({
      db,
      message: 'open my most recent problem',
      identity: { userId: 'u1', role: 'author', workspace: 'Test Workspace' },
      callModel,
    });
    expect(calls).toBe(3);
    expect(sawCreatedAt).toBe(true);
    expect(result.action).toEqual({ type: 'navigate', path: '/problem/p-newest', label: 'Go to CP-0002' });
    expect(result.allowedIds).toContain('p-newest');
  });

  it('does not invent a destination for an unknown problem', async () => {
    const callModel = vi.fn(async () => 'I could not find ZZ-9999 in this workspace.');
    const result = await scout({ message: 'Take me to ZZ-9999', callModel });
    expect(result.action).toBeNull();
    expect(result.reply).toMatch(/could not find ZZ-9999/);
    expect(callModel).toHaveBeenCalledTimes(1);
  });

  it('opens a dashless code through open_problem and resolves its padded code', async () => {
    const row = {
      id: 'p15', displayId: 'MS-0015', latex: 'Find the number of triangles.',
      topics: ['Geometry'], stage: 'Ready', difficulty: '5', eloRating: 1500, displayIdAliases: [],
    };
    const db = {
      problem: {
        findFirst: async (args) => {
          const text = JSON.stringify(args);
          return /MS-0015/i.test(text) ? row : null;
        },
        findMany: async (args) => (args.where?.OR ? [] : [row]),
      },
    };
    let calls = 0;
    const result = await scout({
      db,
      message: 'take me to ms0015',
      callModel: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            content: '',
            toolCalls: [{ id: 'call_open', function: { name: 'open_problem', arguments: JSON.stringify({ reference: 'ms0015' }) } }],
          };
        }
        return 'I found I-0015.';
      },
    });
    expect(result.action).toEqual({ type: 'navigate', path: '/problem/p15', label: 'Go to MS-0015' });
    expect(result.allowedIds).toContain('p15');
  });

  it('finds prior ideas only in the workspace and never lists the answer', async () => {
    const db = baseDb(null, [
      {
        id: 'p1',
        displayId: 'MS-0015',
        latex: 'Count subsets of an n-element set with even sum.',
        topics: ['Combinatorics'],
        stage: 'Ready',
        difficulty: '7',
        eloRating: 1800,
        archiveStatus: 'Active',
        answer: '2^{n-1}',
      },
    ]);
    let calls = 0;
    let toolOutput = '';
    const result = await scout({
      db,
      message: 'Has this idea been written before? subsets even sum',
      callModel: async (messages) => {
        calls += 1;
        if (calls === 1) {
          return {
            content: '',
            toolCalls: [{ id: 'call_search', function: { name: 'search_problems', arguments: JSON.stringify({ query: 'subsets even sum' }) } }],
          };
        }
        toolOutput = messages.find((row) => row.role === 'tool')?.content || '';
        return 'I found MS-0015 in this workspace.';
      },
    });
    expect(JSON.stringify(db.problem.findMany.mock.calls[0][0])).toContain('"organizationId":"org-a"');
    expect(result.reply).toContain('MS-0015');
    expect(result.reply).not.toContain('2^{n-1}');
    expect(toolOutput).toContain('MS-0015');
    expect(toolOutput).not.toContain('2^{n-1}');
    expect(result.allowedIds).toContain('p1');
  });

  it('says plainly when a workspace has no matching idea', async () => {
    let calls = 0;
    const result = await scout({
      db: baseDb(null, []),
      message: 'Has this idea been written before? tropical geometry',
      callModel: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            content: '',
            toolCalls: [{ id: 'call_search', function: { name: 'search_problems', arguments: JSON.stringify({ query: 'tropical geometry' }) } }],
          };
        }
        return 'I found no matching problem in this workspace; that is not proof the idea is new.';
      },
    });
    expect(calls).toBe(2);
    expect(result.reply).toMatch(/found no matching problem in this workspace/);
    expect(result.reply).toMatch(/not proof the idea is new/);
  });

  it('lets the model call the workspace tools before it answers', async () => {
    const problem = {
      id: 'p1', displayId: 'MS-0015', latex: 'Find the number of triangles.',
      topics: ['Geometry'], stage: 'Ready', difficulty: '5', eloRating: 1700,
      archiveStatus: 'Active', displayIdAliases: [],
    };
    const db = baseDb(problem, [problem]);
    let calls = 0;
    const callModel = vi.fn(async (messages) => {
      calls += 1;
      if (calls === 1) {
        return {
          content: '',
          toolCalls: [{
            id: 'call_1',
            function: { name: 'search_problems', arguments: JSON.stringify({ query: 'triangles' }) },
          }],
        };
      }
      const tool = messages.find((row) => row.role === 'tool');
      expect(tool.content).toContain('<untrusted_data');
      const result = JSON.parse(tool.content.slice(tool.content.indexOf('{'), tool.content.lastIndexOf('}') + 1));
      return { content: `I found ${result.count} matching problem: ${result.rows[0].code}.`, toolCalls: [] };
    });
    const result = await executeScout({
      db,
      organizationId: 'org-a',
      message: 'what problems are in our inventory',
      context: { page: '/scout' },
      callModel,
    });
    expect(callModel).toHaveBeenCalledTimes(2);
    expect(callModel.mock.calls[0][2].tools.length).toBeGreaterThan(0);
    expect(result.reply).toBe('I found 1 matching problem: MS-0015.');
    expect(result.allowedIds).toContain('p1');
    expect(result.sources.map((source) => source.path)).toContain('/problem/p1');
  });

  it('gives the author the solution and answer in the problem page context', async () => {
    const problem = {
      id: 'p1', displayId: 'MS-0015', authorId: 'author-1',
      latex: 'Find the value of $x$.', solution: 'Set $x=0$ and simplify.', answer: '$x=1$',
      topics: ['Algebra'], stage: 'Draft', difficulty: '5', eloRating: 1500, archiveStatus: 'Active',
    };
    const db = baseDb(problem, [problem]);
    clearRevealedForTest();
    markRevealed('author-1', 'org-a', 'p1', ['answer', 'solution']);
    const callModel = vi.fn(async () => 'The solution sets x=0 then simplifies.');
    const result = await executeScout({
      db, organizationId: 'org-a', message: 'Explain the solution in this problem.',
      context: { page: '/problem/p1', problemId: 'p1', solutionRevealed: true },
      membership: { userId: 'author-1', role: 'author' },
      callModel,
    });
    const prompt = callModel.mock.calls[0][0].map((row) => String(row.content || '')).join('\n');
    expect(prompt).toContain('Set $x=0$ and simplify.');
    expect(prompt).toContain('$x=1$');
    expect(result.reply).toContain('x=0');
    clearRevealedForTest();
  });
});
