// Scout's turn timeline: reply text and tool calls stay in the order they
// happened, and stored timelines keep only display-safe fields.
import { describe, expect, it, vi } from 'vitest';
import { runScoutAgentLoop } from '../lib/scoutAgent.js';
import { searchWorkspaceProblems } from '../lib/scoutTools.js';
import { compactToolInput, sanitizeTimeline, softenFalseCompletion } from '../lib/scoutTimeline.js';
import { executeScout } from '../lib/scoutSkills.js';
import { runDemoScoutTool, runDemoScoutTurn } from '../lib/demoScout.js';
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
  notifications: {
    current: DEMO_NOTIFICATIONS.map((row) => ({ ...row, organizationId: DEMO_ORGANIZATION.id })),
  },
});

const makeDb = () => ({
  problem: {
    findFirst: vi.fn(async () => null),
    findMany: vi.fn(async () => []),
  },
  feedback: { findMany: vi.fn(async () => []) },
});

describe('Scout turn timeline', () => {
  it('pages past 400 rows in search_problems', async () => {
    const rows = Array.from({ length: 520 }, (_, index) => ({
      id: `p-${index + 1}`,
      organizationId: 'org-a',
      displayId: `CP-${String(index + 1).padStart(4, '0')}`,
      latex: `Problem ${index + 1}.`,
      topics: ['Algebra'],
      stage: 'Ready',
      archiveStatus: 'Active',
      eloRating: 1500,
      difficulty: '5',
      examProblemAssignments: [],
    }));
    const db = {
      problem: {
        findMany: vi.fn(async (args = {}) => {
          const skip = Number(args.skip) || 0;
          const take = Number(args.take) || rows.length;
          return rows.slice(skip, skip + take);
        }),
      },
      feedback: { findMany: vi.fn(async () => []) },
    };
    const result = await searchWorkspaceProblems(db, {
      organizationId: 'org-a',
      query: 'Problem',
      offset: 510,
      limit: 8,
    });
    expect(result.count).toBe(520);
    expect(result.rows).toHaveLength(8);
    expect(result.rows[0].code).toBe('CP-0511');
    expect(result.rows.at(-1).code).toBe('CP-0518');
  });

  it('keeps intermediate text and tool calls in order and leaves the final reply out', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce({
        content: 'Dark mode is on.',
        toolCalls: [toolCall('c1', 'set_ui_theme', { preference: 'dark' })],
      })
      .mockResolvedValueOnce({
        content: 'The S&P value is not in the snippets.',
        toolCalls: [toolCall('c2', 'web_search', { query: 'S&P 500 today' })],
      })
      .mockResolvedValueOnce('All done.');
    const execute = vi.fn(async (name) => (
      name === 'set_ui_theme'
        ? { payload: { applied: true }, action: { type: 'set_ui_theme', preference: 'dark' } }
        : { payload: { results: [{ title: 'A' }, { title: 'B' }] } }
    ));
    const run = await runScoutAgentLoop({ messages: [], call, execute });
    expect(run.reply).toBe('All done.');
    expect(run.timeline).toEqual([
      { kind: 'text', text: 'Dark mode is on.' },
      { kind: 'tool', toolCallId: 'c1', toolName: 'set_ui_theme', input: { preference: 'dark' }, phase: 'end' },
      { kind: 'text', text: 'The S&P value is not in the snippets.' },
      { kind: 'tool', toolCallId: 'c2', toolName: 'web_search', input: { query: 'S&P 500 today' }, phase: 'end', resultCount: 2 },
    ]);
  });

  it('drops problem bodies and memory values from timeline inputs', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce({
        content: '',
        toolCalls: [toolCall('c1', 'draft_problem', {
          statement: 'secret statement', solution: 'secret solution', answer: '42',
          topic: 'Geometry', difficulty: 4,
        })],
      })
      .mockResolvedValueOnce({
        content: '',
        toolCalls: [toolCall('c2', 'propose_problem_edit', {
          statement: 'new secret statement', solution: 'new secret solution',
          difficulty: 5, rationale: 'secret rationale',
        })],
      })
      .mockResolvedValueOnce({
        content: '',
        toolCalls: [toolCall('c3', 'save_memory', { key: 'style', value: 'secret memory value' })],
      })
      .mockResolvedValueOnce('Drafted.');
    const run = await runScoutAgentLoop({
      messages: [],
      call,
      execute: vi.fn(async () => ({ payload: { proposed: true } })),
    });
    expect(run.timeline[0].input).toEqual({ topic: 'Geometry', difficulty: 4 });
    expect(run.timeline[1].input).toEqual({ difficulty: 5, fields: ['statement', 'solution', 'difficulty'] });
    expect(run.timeline[2].input).toEqual({ key: 'style' });
    const stored = JSON.stringify(run.timeline);
    expect(stored).not.toContain('secret statement');
    expect(stored).not.toContain('secret solution');
    expect(stored).not.toContain('secret rationale');
    expect(stored).not.toContain('secret memory value');
  });

  it('replaces raw snake_case memory keys in stored traces with readable labels', () => {
    expect(compactToolInput('save_memory', { key: 'preferred_nt_topic', value: 'secret' })).toEqual({
      key: 'Preferred NT topic',
    });
    expect(compactToolInput('delete_memory', { key: 'disliked_geom_style' })).toEqual({
      key: 'Disliked geometry style',
    });
    expect(compactToolInput('save_memory', { key: 'style', value: 'secret' })).toEqual({
      key: 'style',
    });
  });

  it('keeps only editable field names in a draft edit trace', () => {
    expect(compactToolInput('propose_problem_edit', {
      reference: 'AU-0085', statement: 'secret statement', difficulty: 4, rationale: 'secret rationale',
    }).fields).toEqual(['statement', 'difficulty']);
    expect(sanitizeTimeline([{
      kind: 'tool', toolCallId: 'e1', toolName: 'propose_problem_edit', phase: 'end',
      fields: ['reference', 'statement', 'difficulty'],
    }])[0].fields).toEqual(['statement', 'difficulty']);
  });

  it('marks a tool payload error as failed and reports it on the end event', async () => {
    const onToolEvent = vi.fn();
    const run = await runScoutAgentLoop({
      messages: [],
      call: vi.fn()
        .mockResolvedValueOnce({
          content: '',
          toolCalls: [toolCall('c1', 'web_search', { query: 'solution to NW-0001' })],
        })
        .mockResolvedValueOnce('I could not search for that.'),
      execute: vi.fn(async () => ({
        payload: { query: 'solution to NW-0001', results: [], error: 'Web search is limited to references.' },
      })),
      onToolEvent,
    });
    expect(run.timeline[0]).toMatchObject({
      toolName: 'web_search', phase: 'end', resultCount: 0,
      error: 'Web search is limited to references.',
    });
    expect(onToolEvent.mock.calls.at(-1)[0]).toMatchObject({
      phase: 'end', error: 'Web search is limited to references.',
    });
  });

  it('runs every tool call in a batch so no requested read is dropped', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce({
        content: '',
        toolCalls: [
          toolCall('c1', 'set_ui_theme', { preference: 'dark' }),
          toolCall('c2', 'get_problem', { reference: 'NW-0001' }),
        ],
      })
      .mockResolvedValueOnce('Done.');
    const execute = vi.fn(async (name) => (
      name === 'set_ui_theme' ? { payload: { applied: true } } : { payload: { found: false } }
    ));
    const run = await runScoutAgentLoop({ messages: [], call, execute });
    expect(run.timeline.map((item) => item.toolName || item.text)).toEqual([
      'set_ui_theme', 'get_problem',
    ]);
    expect(execute).toHaveBeenCalledTimes(2);
    const firstAssistant = call.mock.calls[1][0].filter((row) => row.role === 'assistant').at(-1);
    expect(firstAssistant.tool_calls).toHaveLength(2);
  });

  it('lets Scout page the demo archive in bulk', async () => {
    const archived = await runDemoScoutTool({
      state: demoState(),
      name: 'get_problems',
      args: { scope: 'archived', limit: 20 },
    });
    expect(archived.payload.scope).toBe('archived');
    expect(archived.payload.count).toBeGreaterThanOrEqual(DEMO_ARCHIVED.length);
    expect(archived.payload.problems).toHaveLength(archived.payload.count);
    expect(archived.payload.problems.every((problem) => problem.archived)).toBe(true);
    expect(archived.payload.problems.some((problem) => problem.archiveReason)).toBe(true);

    const active = await runDemoScoutTool({
      state: demoState(),
      name: 'get_problems',
      args: { limit: 20 },
    });
    expect(active.payload.scope).toBe('active');
    expect(active.payload.problems.every((problem) => !problem.archived)).toBe(true);
  });

  it('keeps more than 60 sources so combined bulk citations resolve', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce({ content: '', toolCalls: [toolCall('c1', 'get_problems', { limit: 20 })] })
      .mockResolvedValueOnce('Done.');
    const execute = vi.fn(async () => ({
      payload: { count: 70, problems: [] },
      sources: Array.from({ length: 70 }, (_, index) => ({
        label: `CP-${String(index + 1).padStart(4, '0')}`,
        title: `Problem ${index + 1}`,
        snippet: 'Combinatorics · Ready',
        path: `/problem/p-${index + 1}`,
      })),
    }));
    const run = await runScoutAgentLoop({ messages: [], call, execute });
    expect(run.sources).toHaveLength(70);
  });

  it('deduplicates repeated sources so citations keep their original positions', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce({ content: '', toolCalls: [toolCall('c1', 'get_problems', { limit: 2 })] })
      .mockResolvedValueOnce({ content: '', toolCalls: [toolCall('c2', 'get_problems', { limit: 2 })] })
      .mockResolvedValueOnce('Done.');
    const first = [
      { label: 'CP-0001', title: 'One', snippet: 'Algebra', path: '/problem/p-1' },
      { label: 'CP-0002', title: 'Two', snippet: 'Algebra', path: '/problem/p-2' },
    ];
    const execute = vi.fn()
      .mockResolvedValueOnce({ payload: { count: 2 }, sources: first })
      .mockResolvedValueOnce({ payload: { count: 2 }, sources: [first[0], first[1], { label: 'CP-0003', title: 'Three', snippet: 'Algebra', path: '/problem/p-3' }] });
    const run = await runScoutAgentLoop({ messages: [], call, execute });
    expect(run.sources.map((source) => source.label)).toEqual(['CP-0001', 'CP-0002', 'CP-0003']);
  });

  it('allows more than eight tool steps for long inventory reads', async () => {
    const call = vi.fn();
    for (let index = 0; index < 10; index += 1) {
      call.mockResolvedValueOnce({
        content: '',
        toolCalls: [toolCall(`c${index}`, 'get_problems', { offset: index * 20, limit: 20 })],
      });
    }
    call.mockResolvedValueOnce('Done.');
    const execute = vi.fn(async () => ({ payload: { count: 50, problems: [] } }));
    const run = await runScoutAgentLoop({ messages: [], call, execute });
    expect(execute).toHaveBeenCalledTimes(10);
    expect(run.reply).toBe('Done.');
  });

  it('replaces an all-steps-complete claim when a step was skipped or failed', () => {
    expect(softenFalseCompletion(
      'Light mode applied. Done — all steps completed.',
      [{ kind: 'text', text: "I can't give you the number. Step 4 wasn't done." }]
    )).toBe('Light mode applied. Done — not all steps were completed.');
    expect(softenFalseCompletion('All steps are complete.', [])).toBe('All steps are complete.');
  });

  it('stores a bounded, sanitized timeline in turn events', () => {
    const events = turnEvents({
      skill: 'chat',
      timeline: [
        { kind: 'text', text: 'Step one.' },
        { kind: 'tool', toolName: 'save_memory', input: { key: 'style', value: 'secret note' }, phase: 'end' },
        { kind: 'tool', toolName: 'web_search', input: { query: 'S&P 500' }, phase: 'end', resultCount: 3 },
        ...Array.from({ length: 30 }, (_, index) => ({ kind: 'text', text: `line ${index}` })),
      ],
    });
    expect(events.timeline).toHaveLength(24);
    expect(events.timeline[0]).toEqual({ kind: 'text', text: 'Step one.' });
    expect(events.timeline[1].input).toEqual({ key: 'style' });
    expect(events.timeline[2]).toMatchObject({
      toolName: 'web_search', input: { query: 'S&P 500' }, resultCount: 3,
    });
    expect(JSON.stringify(events.timeline)).not.toContain('secret note');
    expect(turnEvents({ skill: 'chat' })).not.toHaveProperty('timeline');
  });

  it('keeps the bounded seven-dimension scorecard with evidence in the timeline', async () => {
    const dimensions = [
      'Clarity', 'Novelty', 'Surprise', 'Solution quality',
      'Approachability', 'Difficulty fit', 'Contest balance',
    ].map((name, index) => ({
      id: `dim-${index}`,
      name,
      score: 4,
      maxScore: 5,
      evidence: `Statement "Find the number of ordered pairs." Solution "Write a=4x and b=4y." ${name} evidence.`,
    }));
    const call = vi.fn()
      .mockResolvedValueOnce({ content: '', toolCalls: [toolCall('q1', 'score_problem_quality', {})] })
      .mockResolvedValueOnce('Scored.');
    const execute = vi.fn(async () => ({
      payload: {
        overallScore: 3.4,
        overallMaxScore: 5,
        overallBand: 'promising draft with fixes',
        humanTestSolversNote: 'Difficulty and gettable quality are estimates and need human test-solvers.',
        dimensions,
        hidden: 'secret extra payload',
      },
    }));
    const run = await runScoutAgentLoop({ messages: [], call, execute });
    expect(run.timeline[0].scorecard.dimensions).toHaveLength(7);
    expect(run.timeline[0].scorecard.overallScore).toBe(3.4);
    expect(run.timeline[0].scorecard.dimensions[0].evidence).toContain('Statement "Find the number');
    expect(JSON.stringify(run.timeline)).not.toContain('secret extra payload');
    const events = turnEvents({ skill: 'chat', timeline: run.timeline });
    expect(events.timeline[0].scorecard.dimensions).toHaveLength(7);
    expect(events.timeline[0].scorecard.humanTestSolversNote).toContain('human test-solvers');
  });

  it('returns the timeline from executeScout and the demo turn', async () => {
    const callModel = vi.fn()
      .mockResolvedValueOnce({
        content: 'Checking the problem.',
        toolCalls: [toolCall('c1', 'get_problem', { reference: 'NW-0001' })],
      })
      .mockResolvedValueOnce('I could not find it.');
    const live = await executeScout({
      db: makeDb(),
      organizationId: 'org-a',
      message: 'check NW-0001',
      context: { page: '/scout' },
      identity: { userId: 'u-1', role: 'author' },
      callModel,
    });
    expect(live.timeline).toEqual([
      { kind: 'text', text: 'Checking the problem.' },
      { kind: 'tool', toolCallId: 'c1', toolName: 'get_problem', input: { reference: 'NW-0001' }, phase: 'end' },
    ]);
    const system = callModel.mock.calls[0][0].find((row) => row.role === 'system')?.content || '';
    expect(system).toContain('batch independent read-only calls in one assistant message');
    expect(system).toContain('Use get_problems to read many problems in one call');
    expect(system).toContain('never call every step complete');

    const demoCall = vi.fn()
      .mockResolvedValueOnce({
        content: 'Dark mode is on.',
        toolCalls: [toolCall('c2', 'set_ui_theme', { preference: 'dark' })],
      })
      .mockResolvedValueOnce('Done.');
    const demo = await runDemoScoutTurn({
      message: 'toggle dark mode',
      context: { page: '/scout' },
      state: demoState(),
      callModel: demoCall,
    });
    expect(demo.timeline).toEqual([
      { kind: 'text', text: 'Dark mode is on.' },
      { kind: 'tool', toolCallId: 'c2', toolName: 'set_ui_theme', input: { preference: 'dark' }, phase: 'end' },
    ]);
  });

  it('keeps tool-return source order and adds per-step links to the timeline', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce({ content: '', toolCalls: [toolCall('c1', 'search_problems', { query: 'geometry' })] })
      .mockResolvedValueOnce({ content: '', toolCalls: [toolCall('c2', 'web_search', { query: 'next.js image' })] })
      .mockResolvedValueOnce('Done.');
    const execute = vi.fn(async (name) => (
      name === 'search_problems'
        ? {
          payload: { rows: [{}, {}] },
          sources: [
            { label: 'W1', title: 'First problem', snippet: 'secret', path: '/problem/1' },
            { label: 'W2', title: 'Second problem', snippet: 'secret', path: '/problem/2' },
          ],
        }
        : {
          payload: { results: [{}, {}] },
          sources: [
            { label: 'nextjs.org', title: 'Next.js docs', snippet: 'secret', path: 'https://nextjs.org/1' },
            { label: 'bad', title: 'Unsafe', path: 'javascript:alert(1)' },
            { label: 'example.com', title: 'Example', path: 'https://example.com/2' },
          ],
        }
    ));
    const run = await runScoutAgentLoop({ messages: [], call, execute });
    // Global sources stay in tool-return order for inline citation numbers.
    expect(run.sources.map((source) => source.label)).toEqual(['W1', 'W2', 'nextjs.org', 'bad', 'example.com']);
    // Each timeline row carries its own bounded, safe links for the chain UI.
    expect(run.timeline[0].links).toEqual([
      { label: 'W1', title: 'First problem', path: '/problem/1' },
      { label: 'W2', title: 'Second problem', path: '/problem/2' },
    ]);
    expect(run.timeline[1].links).toEqual([
      { label: 'nextjs.org', title: 'Next.js docs', path: 'https://nextjs.org/1' },
      { label: 'example.com', title: 'Example', path: 'https://example.com/2' },
    ]);
    expect(JSON.stringify(run.timeline)).not.toContain('secret');
  });
});
