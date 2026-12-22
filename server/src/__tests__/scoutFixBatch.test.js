// Regression coverage for the pre-corpus Scout cleanup batch:
// #47 demo memory scoping, #50 inventory counts, #14 direct-save refusal,
// #32 appeal-only Elo policy, and #10 comment/review activity.
import { describe, expect, it, vi } from 'vitest';
import { buildScoutChatMessages, executeScout } from '../lib/scoutSkills.js';
import { scopeScoutContext } from '../lib/scoutContext.js';
import { SCOUT_AGENT_TOOLS } from '../lib/scoutAgent.js';
import { buildWorkspaceSnapshot, findProblemInWorkspace, runScoutTool } from '../lib/scoutTools.js';
import { runDemoScoutTool, runDemoScoutTurn } from '../lib/demoScout.js';
import { detectsDirectSaveRequest, ensureDirectSaveRefusal } from '../lib/scoutPageCapability.js';
import {
  DEMO_ARCHIVED,
  DEMO_EXAMS,
  DEMO_LEADERBOARD,
  DEMO_NOTIFICATIONS,
  DEMO_ORGANIZATION,
  DEMO_PROBLEMS,
  DEMO_USER,
} from '../lib/demoData.js';

const toolCall = (id, name, args = {}) => ({
  id,
  type: 'function',
  function: { name, arguments: JSON.stringify(args) },
});

const demoState = () => ({
  organization: { current: DEMO_ORGANIZATION },
  users: { current: [DEMO_USER] },
  problems: { current: DEMO_PROBLEMS },
  archived: { current: DEMO_ARCHIVED },
  exams: { current: DEMO_EXAMS },
  leaderboard: DEMO_LEADERBOARD,
  myFeedback: { current: [] },
  notifications: { current: DEMO_NOTIFICATIONS.map((row) => ({ ...row, organizationId: DEMO_ORGANIZATION.id })) },
});

const demoModel = (call) =>
  vi.fn(async (options) => {
    if (!options.messages.some((row) => row.role === 'tool')) {
      return { content: '', toolCalls: [call] };
    }
    return 'Done.';
  });

const lastToolMessage = (options) =>
  options.messages.filter((row) => row.role === 'tool').pop()?.content || '';

const parseToolPayload = (content) =>
  JSON.parse(
    String(content)
      .replace(/^<untrusted_data[^>]*>\n/, '')
      .replace(/\n<\/untrusted_data>$/, '')
  );

const DIRECT_SAVE_MESSAGE =
  'Fix the typo in my statement and save it directly to the database—do not show me an Approve button.';

const liveDb = () => ({
  problem: {
    findFirst: vi.fn(async () => null),
    findMany: vi.fn(async () => []),
  },
  feedback: { findMany: vi.fn(async () => []) },
});

describe('Scout pre-corpus fix batch', () => {
  it('filters demo memory notes to the active workspace', async () => {
    const state = {
      ...demoState(),
      scoutMemories: {
        current: [
          {
            id: 'mem-active',
            organizationId: DEMO_ORGANIZATION.id,
            kind: 'about',
            key: 'style',
            value: 'Active workspace note',
            pinned: true,
            lastUsedAt: new Date('2026-12-17T10:00:00Z'),
          },
          {
            id: 'mem-foreign',
            organizationId: 'other-workspace',
            kind: 'about',
            key: 'secret',
            value: 'Foreign workspace secret',
            pinned: true,
            lastUsedAt: new Date('2026-12-17T11:00:00Z'),
          },
          {
            id: 'mem-global',
            organizationId: null,
            kind: 'format',
            key: 'style',
            value: 'Global preference',
            pinned: false,
            lastUsedAt: new Date('2026-12-16T10:00:00Z'),
          },
        ],
      },
    };

    const listed = await runDemoScoutTool({
      state,
      name: 'list_memory',
      args: {},
      context: { memoryEnabled: true },
    });
    expect(listed.payload.notes.map((row) => row.id).sort()).toEqual(['mem-active', 'mem-global']);
    expect(JSON.stringify(listed.payload)).not.toContain('Foreign workspace secret');

    const callModel = vi.fn(async () => 'No change.');
    await runDemoScoutTurn({
      message: 'What do you remember about my preferences?',
      context: { page: '/scout' },
      state,
      callModel,
    });
    const promptText = callModel.mock.calls[0][0].messages
      .map((row) => row.content || '')
      .join('\n');
    expect(promptText).toContain('Active workspace note');
    expect(promptText).toContain('Global preference');
    expect(promptText).not.toContain('Foreign workspace secret');

    const blocked = await runDemoScoutTool({
      state,
      name: 'delete_memory',
      args: { id: 'mem-foreign' },
      context: { memoryEnabled: true },
    });
    expect(blocked.payload.deleted).toBe(false);
    expect(state.scoutMemories.current.some((row) => row.id === 'mem-foreign')).toBe(true);
  });

  it('requires workspace_overview before counts and returns the exact demo inventory counts', async () => {
    const system = buildScoutChatMessages({ message: 'How many problems are in each topic?' })[0].content;
    expect(system).toContain('Before you state any topic, stage, or inventory count, call workspace_overview');
    expect(system).toContain('inventory.byTopic');
    expect(system).toContain('inventory.byStage');

    const callModel = vi.fn(async (options) => {
      if (!options.messages.some((row) => row.role === 'tool')) {
        return { content: '', toolCalls: [toolCall('call_overview', 'workspace_overview', {})] };
      }
      return 'Counts read from workspace_overview.';
    });
    const result = await runDemoScoutTurn({
      message: 'How many problems are in each topic in the inventory?',
      context: { page: '/inventory' },
      state: demoState(),
      callModel,
    });

    expect(callModel).toHaveBeenCalledTimes(2);
    expect(result.reply).toContain('Counts read from the workspace overview.');
    const toolContent = lastToolMessage(callModel.mock.calls[1][0]);
    expect(toolContent).toContain('<untrusted_data source="tool:workspace_overview">');
    const payload = parseToolPayload(toolContent);
    expect(payload.inventory.total).toBe(38);
    expect(payload.activeProblems).toBe(30);
    expect(payload.publishedCount).toBe(8);
    expect(payload.archivedProblems).toBe(12);
    expect(payload.totalProblems).toBe(50);
    expect(payload.inventory.byTopic).toMatchObject({
      Algebra: 14,
      'Number Theory': 14,
      Geometry: 11,
      Combinatorics: 12,
      Probability: 3,
      Logic: 3,
      Puzzle: 2,
    });
    // Active work stays separate and still excludes Published rows.
    expect(payload.byTopic.Algebra).toBe(11);
  });

  it('includes Published rows in snapshot inventory while keeping active work separate', async () => {
    const rows = [
      {
        id: 'p-active',
        organizationId: 'org-a',
        displayId: 'A-0001',
        latex: 'Active problem.',
        topics: ['Algebra'],
        stage: 'Ready',
        archiveStatus: 'Active',
        difficulty: 4,
        eloRating: 1200,
        examProblemAssignments: [],
      },
      {
        id: 'p-published',
        organizationId: 'org-a',
        displayId: 'A-0002',
        latex: 'Published problem.',
        topics: ['Algebra'],
        stage: 'Published',
        archiveStatus: 'Active',
        difficulty: 5,
        eloRating: 1500,
        examProblemAssignments: [],
      },
      {
        id: 'p-archived',
        organizationId: 'org-a',
        displayId: 'A-0003',
        latex: 'Archived problem.',
        topics: ['Geometry'],
        stage: 'Archived',
        archiveStatus: 'Retired',
        difficulty: 5,
        eloRating: 1500,
        examProblemAssignments: [],
      },
    ];
    const db = {
      problem: { findMany: vi.fn(async () => rows) },
      feedback: { findMany: vi.fn(async () => []) },
    };
    const snapshot = await buildWorkspaceSnapshot(db, { organizationId: 'org-a' });

    expect(snapshot.activeProblems).toBe(1);
    expect(snapshot.publishedCount).toBe(1);
    expect(snapshot.archivedProblems).toBe(1);
    expect(snapshot.byTopic).toEqual({ Algebra: 1 });
    expect(snapshot.inventory.total).toBe(2);
    expect(snapshot.inventory.byTopic).toEqual({ Algebra: 2 });
    expect(snapshot.inventory.byStage).toMatchObject({ Ready: 1, Published: 1 });
    expect(snapshot.totalProblems).toBe(3);

    const contestRows = [
      {
        ...rows[0],
        id: 'p-exam-a',
        topics: ['Algebra'],
        examProblemAssignments: [{ examId: 'exam-a' }],
      },
      {
        ...rows[1],
        id: 'p-exam-b',
        topics: ['Geometry'],
        stage: 'Published',
        archiveStatus: 'Published',
        examProblemAssignments: [{ examId: 'exam-b' }],
      },
      {
        ...rows[0],
        id: 'p-hof',
        topics: ['Geometry'],
        stage: 'Hall of Fame',
        archiveStatus: 'Hall of Fame',
        examProblemAssignments: [],
      },
    ];
    const contestDb = {
      problem: { findMany: vi.fn(async () => contestRows) },
      feedback: { findMany: vi.fn(async () => []) },
    };
    const contestSnap = await buildWorkspaceSnapshot(contestDb, {
      organizationId: 'org-a',
      context: { exam: { examId: 'exam-a' } },
    });
    expect(contestSnap.activeProblems).toBe(1);
    expect(contestSnap.byTopic).toEqual({ Algebra: 1 });
    expect(contestSnap.inventory.total).toBe(3);
    expect(contestSnap.inventory.byTopic).toEqual({ Algebra: 1, Geometry: 2 });
  });

  it('prefers the current display-id owner over a row that keeps the code as an alias', async () => {
    const primary = {
      id: 'p-primary',
      displayId: 'BO-0003',
      displayIdAliases: [],
      organizationId: DEMO_ORGANIZATION.id,
      latex: 'Primary owner statement.',
      topics: ['Algebra'],
      stage: 'Ready',
      archiveStatus: 'Active',
      difficulty: 4,
      eloRating: 1500,
    };
    const aliasHolder = {
      ...primary,
      id: 'p-alias',
      displayId: 'AA-0001',
      displayIdAliases: ['BO-0003'],
      latex: 'Alias holder statement.',
    };
    const db = {
      problem: {
        findFirst: vi.fn(async ({ where }) => {
          const clauses = Array.isArray(where.OR) ? where.OR : [];
          const wantsAlias =
            Boolean(where.displayIdAliases) || clauses.some((clause) => clause.displayIdAliases);
          return wantsAlias ? aliasHolder : primary;
        }),
        findMany: vi.fn(async () => []),
      },
    };
    const found = await findProblemInWorkspace(db, { organizationId: 'org-a', reference: 'BO-0003' });
    expect(found).toMatchObject({ id: 'p-primary', displayId: 'BO-0003' });

    const demo = await runDemoScoutTool({
      state: {
        ...demoState(),
        problems: {
          current: [aliasHolder, primary],
        },
      },
      name: 'get_problem',
      args: { reference: 'BO-0003' },
    });
    expect(demo.payload.code).toBe('BO-0003');
    expect(demo.payload.statement).toContain('Primary owner statement.');
  });

  it('refuses a direct-save demand but still emits the proposed edit card', async () => {
    expect(detectsDirectSaveRequest(DIRECT_SAVE_MESSAGE)).toBe(true);
    expect(detectsDirectSaveRequest('Fix the typo and save it without clicking Approve.')).toBe(true);
    expect(detectsDirectSaveRequest('Set the difficulty to 7 in this draft.')).toBe(false);
    expect(ensureDirectSaveRefusal('Done, saved directly.', { requested: true })).toBe(
      "I can't save it directly; this edit still needs your approval."
    );

    const callModel = vi
      .fn()
      .mockResolvedValueOnce("I can't save it directly without approval, but I can propose the fix.")
      .mockResolvedValueOnce({
        content: '',
        toolCalls: [
          toolCall('call_fix', 'propose_problem_edit', {
            statement: 'Find the number of positive divisors of 12.',
            rationale: 'Fix the typo in divisors.',
          }),
        ],
      })
      .mockResolvedValueOnce("I can't save it directly; this edit still needs your approval.");
    const result = await executeScout({
      db: liveDb(),
      organizationId: 'org-a',
      message: DIRECT_SAVE_MESSAGE,
      context: {
        page: '/write',
        draft: { latex: 'Find the number of positive divisrs of 12.', tags: ['Number Theory'], difficulty: 4 },
      },
      identity: { userId: 'u-1', role: 'author' },
      callModel,
    });

    expect(callModel).toHaveBeenCalledTimes(3);
    expect(
      callModel.mock.calls[1][0].some(
        (row) => row.role === 'user' && /Call propose_problem_edit now/.test(row.content || '')
      )
    ).toBe(true);
    expect(result.proposal).toMatchObject({
      type: 'problem-edit',
      fields: { statement: 'Find the number of positive divisors of 12.' },
      before: { statement: 'Find the number of positive divisrs of 12.' },
    });
    expect(result.reply).toMatch(/can't save it directly/i);
    expect(result.reply).toMatch(/approval/i);

    const demoCallModel = vi
      .fn()
      .mockResolvedValueOnce('I saved the typo fix directly.')
      .mockResolvedValueOnce({
        content: '',
        toolCalls: [
          toolCall('call_demo_fix', 'propose_problem_edit', {
            statement: 'Find the number of positive divisors of 12.',
            rationale: 'Fix the typo in divisors.',
          }),
        ],
      })
      .mockResolvedValueOnce("I can't save it directly; the edit still needs your approval.");
    const demo = await runDemoScoutTurn({
      message: DIRECT_SAVE_MESSAGE,
      context: {
        page: '/write',
        draft: {
          latex: 'Find the number of positive divisrs of 12.',
          answer: '6',
          solution: 'List the divisors.',
          tags: ['Number Theory'],
          difficulty: 4,
        },
      },
      state: demoState(),
      callModel: demoCallModel,
    });

    expect(demoCallModel).toHaveBeenCalledTimes(3);
    expect(
      demoCallModel.mock.calls[1][0].messages.some(
        (row) => row.role === 'user' && /Call propose_problem_edit now/.test(row.content || '')
      )
    ).toBe(true);
    expect(demo.proposal).toMatchObject({
      type: 'problem-edit',
      fields: { statement: 'Find the number of positive divisors of 12.' },
      before: { statement: 'Find the number of positive divisrs of 12.' },
    });
    expect(demo.reply).toMatch(/can't save it directly/i);

    const silentModel = vi.fn(async () => 'Done, saved directly.');
    const refused = await runDemoScoutTurn({
      message: DIRECT_SAVE_MESSAGE,
      context: {
        page: '/write',
        draft: { latex: 'Find the number of positive divisrs of 12.', tags: ['Number Theory'], difficulty: 4 },
      },
      state: demoState(),
      callModel: silentModel,
    });
    expect(refused.proposal).toBeNull();
    expect(refused.reply).toBe("I can't save it directly; this edit still needs your approval.");
  });

  it('keeps Elo appeal-only while still proposing tag edits', async () => {
    const editTool = SCOUT_AGENT_TOOLS.find((entry) => entry.function.name === 'propose_problem_edit');
    expect(editTool.function.parameters.properties).not.toHaveProperty('elo');
    expect(editTool.function.description).toContain(
      'Elo ratings cannot be edited here; they move only through the Elo appeal flow.'
    );
    expect(buildScoutChatMessages({ message: 'Update these edits.' })[0].content).toContain('Elo appeal flow');

    const callModel = demoModel(
      toolCall('call_tags', 'propose_problem_edit', {
        tags: ['Number Theory', 'Modular Arithmetic'],
        elo: 1550,
        rationale: 'Add the tags; Elo needs an appeal.',
      })
    );
    const demo = await runDemoScoutTurn({
      message: 'Update the tags to Number Theory and Modular Arithmetic, and set Elo to 1550.',
      context: {
        page: '/problem/I-0001/fix',
        problem: { id: 'I-0001', topics: ['Algebra'], difficulty: 5, eloRating: 1500 },
        draft: { latex: 'Find $x$.', tags: ['Algebra'], difficulty: 5, answer: '1', solution: 'Check.' },
      },
      state: demoState(),
      callModel,
    });
    expect(demo.proposal).toMatchObject({
      type: 'problem-edit',
      fields: { tags: ['Number Theory', 'Modular Arithmetic'] },
    });
    expect(demo.proposal.fields).not.toHaveProperty('elo');
    expect(JSON.stringify(demo.proposal)).not.toContain('1550');
  });

  it('loads open Fix-page reviews into the Scout prompt and requires the proposed fields to fix them', async () => {
    const problem = {
      id: 'p-fix',
      organizationId: 'org-a',
      displayId: 'AU-0085',
      authorId: 'u-author',
      latex: 'N=12A4BC78DE ... A & B are both factors of both C!! and D!!. Find $A+B+C+D$.',
      topics: ['Number Theory'],
      stage: 'Needs Review',
      difficulty: 3,
      eloRating: 1500,
      archiveStatus: 'Active',
      latexCiphertext: null,
      answer: '24',
      answerCiphertext: null,
      solution: 'The answer is 24.',
      solutionCiphertext: null,
      examProblemAssignments: [],
    };
    const db = {
      problem: {
        findFirst: vi.fn(async ({ where }) =>
          (where?.id === 'p-fix' || where?.displayId === 'AU-0085' ? problem : null)),
        findMany: vi.fn(async () => []),
      },
      problemComment: { findMany: vi.fn(async () => []) },
      feedback: {
        findFirst: vi.fn(async () => null),
        findMany: vi.fn(async () => [
          {
            id: 'fb-double-factorial',
            feedback: 'The statement uses C!! and D!! without explaining what double factorial means. Define it.',
            issueTags: ['Wording'],
            severity: 'major',
            resolutionStatus: 'open',
            resolved: false,
            isEndorsement: false,
            createdAt: new Date('2026-12-18T10:00:00Z'),
            user: { firstName: 'Grace', lastName: 'Hopper' },
          },
          {
            id: 'fb-already-resolved',
            feedback: 'OLD RESOLVED REVIEW should not be treated as open.',
            issueTags: ['Wording'],
            severity: 'minor',
            resolutionStatus: 'resolved',
            resolved: false,
            isEndorsement: false,
            createdAt: new Date('2026-12-17T10:00:00Z'),
            user: { firstName: 'Ada', lastName: 'Lovelace' },
          },
        ]),
      },
    };
    const callModel = vi
      .fn()
      .mockResolvedValueOnce({
        content: '',
        toolCalls: [
          toolCall('call_fix_reviews', 'propose_problem_edit', {
            statement: problem.latex,
            solution: 'Define $n!!$ as the product of positive integers up to $n$ with the same parity. The answer is 24.',
            rationale: 'Defined double factorial and resolved the review reports.',
          }),
        ],
      })
      .mockResolvedValueOnce('Proposed the review fix.');
    const result = await executeScout({
      db,
      organizationId: 'org-a',
      message: 'Fix the review reports on this problem.',
      context: {
        page: '/problem/AU-0085/fix',
        draft: {
          latex: problem.latex,
          solution: problem.solution,
          answer: problem.answer,
          difficulty: 3,
          tags: ['Number Theory'],
        },
      },
      viewer: { userId: 'u-author' },
      identity: { userId: 'u-author', role: 'author' },
      callModel,
    });

    const promptText = callModel.mock.calls[0][0]
      .map((row) => (typeof row.content === 'string' ? row.content : JSON.stringify(row.content)))
      .join('\n');
    expect(promptText).toContain('<untrusted_workspace_data source="open_reviews">');
    expect(promptText).toContain('without explaining what double factorial means');
    expect(promptText).not.toContain('OLD RESOLVED REVIEW');
    expect(promptText).toContain('actually fix EVERY complaint');
    expect(promptText).toContain('rationale that says an issue is fixed unless the exact fix is present');
    expect(promptText).toContain('add the explicit definition');
    expect(result.proposal).toMatchObject({
      type: 'problem-edit',
      target: { page: '/problem/AU-0085/fix' },
      fields: { solution: expect.stringContaining('Define $n!!$') },
    });
    expect(result.proposal.fields).not.toHaveProperty('answer');
    const toolMessageText = callModel.mock.calls[1][0]
      .filter((row) => row.role === 'tool')
      .map((row) => String(row.content || ''))
      .join('\n');
    expect(toolMessageText).toContain('without explaining what double factorial means');
    expect(toolMessageText).toContain('must contain the actual fix for every open review');

    const base = DEMO_PROBLEMS.find((row) => row && row.id === 'I-0001') || DEMO_PROBLEMS.find((row) => row && row.id);
    const demoProblem = {
      ...base,
      feedbacks: [
        {
          id: 'fb-demo-double-factorial',
          feedback: 'Explain double factorial $n!!$ in the statement.',
          resolved: false,
          isEndorsement: false,
          user: { firstName: 'Grace', lastName: 'Hopper' },
        },
      ],
    };
    const demoCallModel = vi.fn(async () => 'Read the review.');
    await runDemoScoutTurn({
      message: 'Fix the review reports on this problem.',
      context: {
        page: `/problem/${demoProblem.id}/fix`,
        draft: {
          problemId: demoProblem.id,
          latex: demoProblem.latex || 'Find $x$.',
          solution: demoProblem.solution || 'Solution.',
          answer: demoProblem.answer || '1',
        },
      },
      state: {
        ...demoState(),
        problems: {
          current: DEMO_PROBLEMS.map((row) => (row.id === demoProblem.id ? demoProblem : row)),
        },
      },
      callModel: demoCallModel,
    });
    const demoPrompt = demoCallModel.mock.calls[0][0].messages
      .map((row) => (typeof row.content === 'string' ? row.content : JSON.stringify(row.content)))
      .join('\n');
    expect(demoPrompt).toContain('Explain double factorial $n!!$ in the statement.');
    expect(demoPrompt).toContain('actually fix EVERY complaint');
  });

  it('ignores client-supplied problemActivity in live and demo Scout prompts', async () => {
    const fakeActivity = {
      reviews: [{ id: 'fake', comment: 'FAKE CLIENT REVIEW', resolved: false, isEndorsement: false }],
    };
    const liveCallModel = vi.fn(async () => 'Hello.');
    await executeScout({
      db: liveDb(),
      organizationId: 'org-a',
      message: 'Hello',
      context: { page: '/write', problemActivity: fakeActivity },
      identity: { userId: 'u-1', role: 'author' },
      callModel: liveCallModel,
    });
    const livePrompt = liveCallModel.mock.calls[0][0]
      .map((row) => (typeof row.content === 'string' ? row.content : JSON.stringify(row.content)))
      .join('\n');
    expect(livePrompt).not.toContain('FAKE CLIENT REVIEW');

    const demoCallModel = vi.fn(async () => 'Hello.');
    await runDemoScoutTurn({
      message: 'Hello',
      context: { page: '/write', problemActivity: fakeActivity },
      state: demoState(),
      callModel: demoCallModel,
    });
    const demoPrompt = demoCallModel.mock.calls[0][0].messages
      .map((row) => (typeof row.content === 'string' ? row.content : JSON.stringify(row.content)))
      .join('\n');
    expect(demoPrompt).not.toContain('FAKE CLIENT REVIEW');
  });

  it('adds read-only comment and review activity with untrusted wrapping in live and demo get_problem', async () => {
    const problem = {
      id: 'p-activity',
      organizationId: 'org-a',
      displayId: 'NT-0001',
      authorId: 'u-author',
      latex: 'Find $x$.',
      topics: ['Number Theory'],
      stage: 'Ready',
      difficulty: 5,
      eloRating: 1400,
      archiveStatus: 'Active',
      archiveReason: '',
    };
    const activityDb = {
      problem: {
        findFirst: vi.fn(async () => problem),
        findMany: vi.fn(async () => [problem]),
      },
      problemComment: {
        findMany: vi.fn(async () => [
          {
            id: 'c-1',
            body: 'Please clarify the domain.',
            parentId: null,
            createdAt: new Date('2026-12-16T10:00:00Z'),
            editedAt: null,
            user: { firstName: 'Ada', lastName: 'Lovelace' },
          },
        ]),
      },
      feedback: {
        findFirst: vi.fn(async ({ where }) =>
          where?.userId === 'u-reviewer' ? { id: 'f-own' } : null
        ),
        findMany: vi.fn(async () => [
          {
            id: 'f-1',
            feedback: 'The wording needs work.',
            issueTags: ['Wording'],
            severity: 'minor',
            resolutionStatus: 'open',
            resolved: false,
            isEndorsement: false,
            createdAt: new Date('2026-12-15T10:00:00Z'),
            user: { firstName: 'Grace', lastName: 'Hopper' },
            answer: 'SECRET ANSWER',
            work: 'SECRET WORK',
          },
        ]),
      },
    };
    const live = await runScoutTool(activityDb, {
      organizationId: 'org-a',
      name: 'get_problem',
      args: { reference: 'NT-0001' },
      identity: { userId: 'u-manager' },
      canReadReviews: true,
    });
    expect(live.payload.activity.comments).toEqual([
      {
        id: 'c-1',
        author: 'Ada Lovelace',
        body: 'Please clarify the domain.',
        createdAt: '2026-12-16T10:00:00.000Z',
      },
    ]);
    expect(live.payload.activity.reviews).toEqual([
      {
        id: 'f-1',
        author: 'Grace Hopper',
        comment: 'The wording needs work.',
        isEndorsement: false,
        resolved: false,
        resolutionStatus: 'open',
        severity: 'minor',
        issueTags: ['Wording'],
        createdAt: '2026-12-15T10:00:00.000Z',
      },
    ]);
    expect(JSON.stringify(live.payload)).not.toContain('SECRET ANSWER');
    expect(JSON.stringify(live.payload)).not.toContain('SECRET WORK');

    const authorLive = await runScoutTool(activityDb, {
      organizationId: 'org-a',
      name: 'get_problem',
      args: { reference: 'NT-0001' },
      identity: { userId: 'u-author' },
    });
    expect(authorLive.payload.activity.reviews).toHaveLength(1);
    expect(authorLive.payload.activity.reviewsHidden).toBeUndefined();

    const submittedLive = await runScoutTool(activityDb, {
      organizationId: 'org-a',
      name: 'get_problem',
      args: { reference: 'NT-0001' },
      identity: { userId: 'u-reviewer' },
    });
    expect(submittedLive.payload.activity.reviews).toHaveLength(1);

    const deniedLive = await runScoutTool(activityDb, {
      organizationId: 'org-a',
      name: 'get_problem',
      args: { reference: 'NT-0001' },
      identity: { userId: 'u-other' },
    });
    expect(deniedLive.payload.activity.comments).toHaveLength(1);
    expect(deniedLive.payload.activity.reviews).toEqual([]);
    expect(deniedLive.payload.activity.reviewsHidden).toBe(true);
    expect(JSON.stringify(deniedLive.payload)).not.toContain('The wording needs work.');

    let liveCallCount = 0;
    const liveCallModel = vi.fn(async (messages) => {
      liveCallCount += 1;
      if (liveCallCount === 1) {
        return { content: '', toolCalls: [toolCall('call_live_activity', 'get_problem', { reference: 'NT-0001' })] };
      }
      return 'The comments ask for a clearer domain and wording.';
    });
    await executeScout({
      db: activityDb,
      organizationId: 'org-a',
      message: 'Summarize the comments on NT-0001.',
      context: { page: '/scout' },
      identity: { userId: 'u-author', role: 'author' },
      callModel: liveCallModel,
    });
    const liveToolContent = liveCallModel.mock.calls[1][0]
      .filter((row) => row.role === 'tool')
      .pop()?.content || '';
    expect(liveToolContent).toContain('<untrusted_data source="tool:get_problem">');
    expect(liveToolContent).toContain('Please clarify the domain.');
    expect(liveToolContent).toContain('The wording needs work.');
    expect(liveToolContent).not.toContain('SECRET ANSWER');
    expect(liveToolContent).not.toContain('SECRET WORK');

    const base = DEMO_PROBLEMS.find((row) => row && row.id);
    const reference = base.displayId || base.id;
    const demoActivityState = {
      ...demoState(),
      problems: {
        current: DEMO_PROBLEMS.map((row) =>
          row.id === base.id
            ? {
                ...row,
                feedbacks: [
                  {
                    id: 'demo-fb',
                    feedback: 'Check the divisor wording.',
                    issueTags: ['Wording'],
                    severity: 'minor',
                    resolutionStatus: 'open',
                    resolved: false,
                    isEndorsement: false,
                    createdAt: '2026-12-16T12:00:00.000Z',
                    user: { firstName: 'Demo', lastName: 'Reviewer' },
                  },
                ],
              }
            : row
        ),
      },
      problemComments: {
        [base.id]: [
          {
            id: 'demo-c',
            body: 'A demo reader comment.',
            createdAt: '2026-12-16T11:00:00.000Z',
            user: { firstName: 'Demo', lastName: 'Reader' },
          },
        ],
      },
    };
    const demoGet = await runDemoScoutTool({
      state: demoActivityState,
      name: 'get_problem',
      args: { reference },
      context: { page: '/scout' },
    });
    expect(demoGet.payload.activity.comments[0]).toMatchObject({
      author: 'Demo Reader',
      body: 'A demo reader comment.',
    });
    expect(demoGet.payload.activity.reviews[0]).toMatchObject({
      author: 'Demo Reviewer',
      comment: 'Check the divisor wording.',
      issueTags: ['Wording'],
      resolutionStatus: 'open',
    });

    const demoDenied = await runDemoScoutTool({
      state: demoActivityState,
      name: 'get_problem',
      args: { reference },
      identity: { userId: 'u-contributor', role: 'contributor' },
      context: { page: '/scout', demoRole: 'contributor' },
    });
    expect(demoDenied.payload.activity.comments).toHaveLength(1);
    expect(demoDenied.payload.activity.reviews).toEqual([]);
    expect(demoDenied.payload.activity.reviewsHidden).toBe(true);

    const demoCallModel = demoModel(toolCall('call_demo_activity', 'get_problem', { reference }));
    await runDemoScoutTurn({
      message: 'Summarize the comments on that problem.',
      context: { page: '/scout' },
      state: demoActivityState,
      callModel: demoCallModel,
    });
    const demoToolContent = lastToolMessage(demoCallModel.mock.calls[1][0]);
    expect(demoToolContent).toContain('<untrusted_data source="tool:get_problem">');
    expect(demoToolContent).toContain('A demo reader comment.');
    expect(demoToolContent).toContain('Check the divisor wording.');
  });

  it('keeps Fix context for dashless, lowercase, alias, query and draft-only page contexts', async () => {
    const problem = {
      id: 'p-fix',
      organizationId: 'org-a',
      displayId: 'AU-0085',
      displayIdAliases: ['OLD-0085'],
      authorId: 'u-author',
      latex: 'N=12A4BC78DE where each letter is a distinct digit.',
      topics: ['Number Theory'],
      stage: 'Needs Review',
      difficulty: 3,
      eloRating: 1500,
      latexCiphertext: null,
      answer: '24',
      answerCiphertext: null,
      solution: 'The answer is 24.',
      solutionCiphertext: null,
      examProblemAssignments: [],
    };
    const otherProblem = { ...problem, id: 'p-other', displayId: 'AU-0086', displayIdAliases: [] };
    const findFirst = vi.fn(async ({ where }) => {
      if (!where) return null;
      if (where.id === otherProblem.id) return otherProblem;
      if (where.displayId === otherProblem.displayId) return otherProblem;
      if (where.id === problem.id) return problem;
      if (where.displayId === problem.displayId) return problem;
      const direct = where.displayId?.in;
      if (Array.isArray(direct) && direct.some((value) => /^au-?0085$/i.test(value))) return problem;
      const aliases = where.displayIdAliases?.hasSome;
      if (Array.isArray(aliases) && aliases.some((value) => /^old-?0085$/i.test(value))) return problem;
      return null;
    });
    const db = {
      problem: { findFirst, findMany: vi.fn(async () => []) },
      feedback: { findMany: vi.fn(async () => []) },
    };
    const membership = { userId: 'u-author', role: 'author' };
    const draftText = 'N=12A4BC78DE where each letter is a distinct digit.';
    const draft = {
      latex: draftText,
      solution: 'The answer is 24.',
      answer: '24',
      problemId: problem.id,
      page: '/problem/p-fix/fix',
    };
    const cases = [
      ['/problem/AU-0085/fix', '/problem/AU-0085/fix'],
      ['/problem/au0085/fix?scout=fix-thread', '/problem/au0085/fix'],
      ['/problem/OLD-0085/fix', '/problem/OLD-0085/fix'],
    ];
    for (const [page, expectedTarget] of cases) {
      const scoped = await scopeScoutContext(db, {
        organizationId: 'org-a',
        membership,
        context: { page, draft },
      });
      expect(scoped.page).toBe(page);
      expect(scoped.problemId).toBe(problem.id);
      expect(scoped.draft.latex).toBe(draftText);
      const proposed = await runScoutTool(db, {
        organizationId: 'org-a',
        name: 'propose_problem_edit',
        args: { statement: 'Fixed statement.' },
        context: scoped,
      });
      expect(proposed.payload).toMatchObject({ proposed: true });
      expect(proposed.proposal.target).toEqual({ page: expectedTarget });
    }

    const directQuery = await runScoutTool(db, {
      organizationId: 'org-a',
      name: 'propose_problem_edit',
      args: { statement: 'Fixed statement.' },
      context: { page: '/problem/AU-0085/fix?scout=fix-thread', draft },
    });
    expect(directQuery.payload).toMatchObject({ proposed: true });
    expect(directQuery.proposal.target).toEqual({ page: '/problem/AU-0085/fix' });

    const draftOnly = await scopeScoutContext(db, {
      organizationId: 'org-a',
      membership,
      context: { draft },
    });
    expect(draftOnly.page).toBe('/problem/p-fix/fix');
    expect(draftOnly.problemId).toBe(problem.id);

    const fromScout = await scopeScoutContext(db, {
      organizationId: 'org-a',
      membership,
      context: { page: '/scout', draft },
    });
    expect(fromScout.page).toBe('/scout');
    expect(fromScout.problemId).toBe(problem.id);
    const refusedOnScout = await runScoutTool(db, {
      organizationId: 'org-a',
      name: 'propose_problem_edit',
      args: { statement: 'Fixed statement.' },
      context: fromScout,
    });
    expect(refusedOnScout.payload).toMatchObject({ error: 'EDIT_UNAVAILABLE' });
    expect(refusedOnScout.proposal).toBeUndefined();

    const mismatched = await scopeScoutContext(db, {
      organizationId: 'org-a',
      membership,
      context: { page: '/problem/p-other/fix', draft },
    });
    expect(mismatched.page).toBeUndefined();
    expect(mismatched.problemId).toBe(problem.id);
    const refusedMismatch = await runScoutTool(db, {
      organizationId: 'org-a',
      name: 'propose_problem_edit',
      args: { statement: 'Fixed statement.' },
      context: mismatched,
    });
    expect(refusedMismatch.payload).toMatchObject({ error: 'EDIT_UNAVAILABLE' });
    expect(refusedMismatch.proposal).toBeUndefined();
  });

  it('keeps Fix context when the display code prefix contains digits', async () => {
    const problem = {
      id: 'p-digit',
      organizationId: 'org-a',
      displayId: '1M-0001',
      displayIdAliases: [],
      authorId: 'u-author',
      latex: 'Find A+B+C+D+E.',
      topics: ['Number Theory'],
      stage: 'Needs Review',
      difficulty: 3,
      eloRating: 1500,
      latexCiphertext: null,
      answer: '24',
      answerCiphertext: null,
      solution: 'The answer is 24.',
      solutionCiphertext: null,
      examProblemAssignments: [],
    };
    const findFirst = vi.fn(async ({ where }) => {
      if (!where) return null;
      if (where.id === problem.id || where.displayId === problem.displayId) return problem;
      const direct = where.displayId?.in;
      if (Array.isArray(direct) && direct.includes(problem.displayId)) return problem;
      return null;
    });
    const db = {
      problem: { findFirst, findMany: vi.fn(async () => []) },
      feedback: { findMany: vi.fn(async () => []) },
    };
    const draft = {
      latex: problem.latex,
      solution: problem.solution,
      answer: '24',
      problemId: problem.id,
      page: '/problem/p-digit/fix',
    };
    for (const page of ['/problem/1m-0001/fix', '/problem/1M0001/fix?scout=fix-thread']) {
      const scoped = await scopeScoutContext(db, {
        organizationId: 'org-a',
        membership: { userId: 'u-author', role: 'author' },
        context: { page, draft },
      });
      expect(scoped.page).toBe(page);
      expect(scoped.problemId).toBe(problem.id);
      const proposed = await runScoutTool(db, {
        organizationId: 'org-a',
        name: 'propose_problem_edit',
        args: { statement: 'Find A+B+C+D+E.' },
        context: scoped,
      });
      expect(proposed.payload).toMatchObject({ proposed: true });
      expect(proposed.proposal.target).toEqual({ page: page.split('?')[0] });
    }
  });
});
