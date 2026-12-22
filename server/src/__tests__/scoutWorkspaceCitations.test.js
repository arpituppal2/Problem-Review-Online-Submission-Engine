// Workspace citations and workspace-default guidance:
// - workspace_overview returns sources and allowedIds in the same order as its problems
// - a reply that cites a row from workspace_overview resolves beyond the old five-source cap
// - live and demo workspace tools stay scoped to the active workspace
// - the prompt names the active workspace and no longer calls LAMT the workspace namesake
import { describe, expect, it, vi } from 'vitest';
import { buildScoutChatMessages, executeScout } from '../lib/scoutSkills.js';
import { runScoutTool } from '../lib/scoutTools.js';
import { runDemoScoutTool } from '../lib/demoScout.js';
import { turnEvents } from '../lib/scoutReports.js';
import { sanitizeTimeline } from '../lib/scoutTimeline.js';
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

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const problemRow = (n, overrides = {}) => ({
  id: uuid(n),
  organizationId: 'org-a',
  displayId: `SC-${String(n).padStart(3, '0')}`,
  latex: `Workspace statement ${n}.`,
  topics: ['Algebra'],
  stage: 'Ready',
  difficulty: '5',
  eloRating: 1500,
  archiveStatus: 'Active',
  examProblemAssignments: [],
  ...overrides,
});

const liveDb = (rows) => ({
  problem: {
    findFirst: vi.fn(async () => null),
    findMany: vi.fn(async () => rows),
    count: vi.fn(async () => rows.length),
  },
  exam: { findMany: vi.fn(async () => []) },
  feedback: { findMany: vi.fn(async () => []) },
});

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

describe('workspace problem citations', () => {
  it('returns workspace_overview sources and allowedIds in problem order', async () => {
    const rows = [problemRow(1), problemRow(2), problemRow(3)];
    const result = await runScoutTool(liveDb(rows), {
      organizationId: 'org-a',
      name: 'workspace_overview',
      args: {},
      context: { page: '/scout' },
      identity: { userId: 'u-1', workspace: 'SCMC Workspace' },
    });
    expect(result.payload.problems.map((row) => row.code)).toEqual(['SC-001', 'SC-002', 'SC-003']);
    expect(result.sources.map((row) => row.path)).toEqual(rows.map((row) => `/problem/${row.id}`));
    expect(result.sources.map((row) => row.label)).toEqual(['SC-001', 'SC-002', 'SC-003']);
    expect(result.sources[0].title).toContain('Workspace statement 1');
    expect(result.allowedIds).toEqual(rows.map((row) => row.id));
  });

  it('keeps more than five workspace sources and lets [1] resolve to the first overview row', async () => {
    const rows = Array.from({ length: 8 }, (_, index) => problemRow(index + 1));
    const callModel = vi.fn()
      .mockResolvedValueOnce({
        content: '',
        toolCalls: [toolCall('c1', 'workspace_overview', {})],
      })
      .mockResolvedValueOnce({ content: 'The problem SC-001 is in the inventory [1].' });
    const result = await executeScout({
      db: liveDb(rows),
      organizationId: 'org-a',
      message: 'Cite a problem from the inventory.',
      context: { page: '/scout' },
      identity: { userId: 'u-1', role: 'author', workspace: 'SCMC Workspace' },
      callModel,
    });
    expect(result.reply).toContain('[1]');
    expect(result.sources).toHaveLength(8);
    expect(result.sources[0]).toMatchObject({
      label: 'SC-001',
      path: `/problem/${rows[0].id}`,
    });
    expect(result.sources[7].label).toBe('SC-008');
    expect(result.allowedIds).toContain(rows[0].id);
    expect(result.allowedIds).toContain(rows[7].id);
    const toolPayload = JSON.parse(
      String(callModel.mock.calls[1][0].at(-1).content)
        .replace(/^<untrusted_data[^>]*>\n/, '')
        .replace(/\n<\/untrusted_data>$/, '')
    );
    expect(toolPayload.problems[0]).toMatchObject({ code: 'SC-001', url: `/problem/${rows[0].id}` });
  });

  it('demo workspace_overview returns matching sources and stays in the active workspace', async () => {
    const state = demoState();
    const result = await runDemoScoutTool({
      state,
      name: 'workspace_overview',
      args: {},
      identity: { userId: DEMO_USER.id, workspace: DEMO_ORGANIZATION.name },
    });
    expect(result.payload.problems.length).toBeGreaterThan(0);
    expect(result.sources).toHaveLength(result.payload.problems.length);
    expect(result.sources.map((row) => row.label)).toEqual(result.payload.problems.map((row) => row.code));
    expect(result.sources.every((row) => /^\/problem\//.test(row.path))).toBe(true);
    expect(result.allowedIds).toHaveLength(result.payload.problems.length);
    // A problem tagged for another workspace is not listed or searchable.
    state.problems.current.push({
      ...problemRow(99),
      id: 'foreign-problem',
      organizationId: 'another-workspace',
      displayId: 'XX-001',
      latex: 'Foreign workspace statement.',
    });
    const filtered = await runDemoScoutTool({ state, name: 'workspace_overview', args: {} });
    expect(filtered.payload.problems.some((row) => row.code === 'XX-001')).toBe(false);
    expect(filtered.sources.some((row) => row.label === 'XX-001')).toBe(false);
  });
});

describe('stored turn sources', () => {
  it('keeps five collision links in the stored trace instead of splitting matches into Used sources', () => {
    const codes = ['JK-0002', 'JL-0001', 'JK-0001', 'BO-0003', 'BO-0004'];
    const links = codes.map((code, index) => ({
      label: code,
      title: `${code} title`,
      path: `/problem/p-${index}`,
    }));
    const timeline = sanitizeTimeline([
      { kind: 'tool', toolCallId: 'c1', toolName: 'find_similar_problems', phase: 'end', resultCount: 5, links },
    ]);
    expect(timeline[0].links.map((link) => link.label)).toEqual(codes);
  });

  it('keeps every returned source in the stored trace so later [n] citations resolve', () => {
    const sources = Array.from({ length: 8 }, (_, index) => ({
      label: `SC-00${index + 1}`,
      title: `Workspace problem ${index + 1}`,
      snippet: 'Algebra · Ready',
      path: `/problem/${uuid(index + 1)}`,
    }));
    const trace = turnEvents({ skill: 'chat', sources });
    expect(trace.sources).toHaveLength(8);
    expect(trace.sources[5]).toMatchObject({
      label: 'SC-006',
      path: `/problem/${uuid(6)}`,
    });
    expect(trace.sources[7].label).toBe('SC-008');
  });
});

describe('workspace-default prompt guidance', () => {
  it('names the active workspace and defaults workspace searches to it', () => {
    const system = buildScoutChatMessages({
      message: 'Find a geometry problem.',
      workspace: 'SCMC Workspace',
    })[0].content;
    expect(system).toContain('The active workspace (organization) for this conversation is "SCMC Workspace"');
    expect(system).toContain('default to this workspace');
    expect(system).toContain('Never assume the workspace is LAMT, SCMC or any other contest unless the active workspace name says so');
    expect(system).not.toContain("this workspace's namesake");
  });

  it('passes the resolved workspace name from the turn identity into the model prompt', async () => {
    const callModel = vi.fn(async () => 'I searched this workspace.');
    const db = liveDb([problemRow(1)]);
    await executeScout({
      db,
      organizationId: 'org-a',
      message: 'Find a problem in this workspace.',
      context: { page: '/scout' },
      identity: { userId: 'u-1', role: 'author', workspace: 'SCMC Workspace' },
      callModel,
    });
    expect(callModel).toHaveBeenCalled();
    const system = callModel.mock.calls[0][0][0].content;
    expect(system).toContain('SCMC Workspace');
    expect(system).not.toContain("this workspace's namesake");
  });
});
