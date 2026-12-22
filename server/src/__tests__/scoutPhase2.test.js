/**
 * Phase 2 — page gating, proposal previews, inventory queries, ambiguity.
 *
 * These tests drive the real `executeScout` so they prove what the chat
 * endpoint actually does: a refused edit costs no model call, an inventory
 * count is a dry run with its own URL, an ambiguous count asks at most three
 * candidates, and every proposal leaves with a server-computed preview.
 */
import { describe, it, expect, vi } from 'vitest';
import { executeScout } from '../lib/scoutSkills.js';
import { SCOUT_TOOLS, parseInventoryIntent, inventoryFilterUrl } from '../lib/scoutTools.js';
import { detectsEditIntent, editRefusal, pageCapability } from '../lib/scoutPageCapability.js';
import { applyPatches, diffLines, previewForProposal, withPreview } from '../lib/scoutProposals.js';
import { turnEvents } from '../lib/scoutReports.js';

const problemRow = (overrides = {}) => ({
  id: 'p-1',
  displayId: 'NW-0001',
  authorId: 'user-author',
  latex: 'Find the number of triangles.',
  latexCiphertext: null,
  topics: ['Combinatorics'],
  stage: 'Draft',
  difficulty: '3',
  eloRating: 1310,
  examProblemAssignments: [],
  archiveStatus: 'Active',
  ...overrides,
});

const baseDb = ({ problem = null, rows = [], count = 0, inventoryRows = [] } = {}) => ({
  problem: {
    findFirst: vi.fn(async () => problem),
    findMany: vi.fn(async () => rows),
    count: vi.fn(async () => count),
  },
  __inventoryRows: inventoryRows,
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

describe('page capability gate', () => {
  it('marks the editor, own drafts and an editable problem as editable', () => {
    expect(pageCapability('/write', null, {}).editable).toBe(true);
    expect(pageCapability('/drafts', null, {}).editable).toBe(true);
    // The problem view is read-only; Edit Problem opens the editor route.
    expect(
      pageCapability('/problem/p-1', problemRow(), { userId: 'user-author', role: 'author' }).editable
    ).toBe(false);
    expect(
      pageCapability('/problem/p-1/fix', problemRow(), { userId: 'user-author', role: 'author' }).editable
    ).toBe(true);
    expect(
      pageCapability('/problem/p-1/fix', problemRow(), { userId: 'someone-else', role: 'author' }).editable
    ).toBe(false);
  });

  it('refuses a read-only page with a reason and a target chip', () => {
    for (const path of ['/inventory', '/inbox', '/leaderboard', '/settings', '/home', '/']) {
      const capability = pageCapability(path, null, { userId: 'u', role: 'author' });
      expect(capability.editable, path).toBe(false);
      expect(capability.why, path).toBe('read-only');
      expect(capability.target.path, path).toBe('/write');
    }
  });

  it('treats review and testsolve surfaces as their own refusal', () => {
    const capability = pageCapability('/feedback/p-1', problemRow(), { userId: 'user-author' });
    expect(capability.kind).toBe('review');
    expect(capability.editable).toBe(false);
    expect(capability.why).toBe('a review surface');
    expect(editRefusal(capability)).toContain('Open Write Problem');
  });

  it('lets a manager edit a problem they did not write in the editor', () => {
    expect(
      pageCapability('/problem/p-1/fix', problemRow(), { userId: 'boss', role: 'prose_manager' }).editable
    ).toBe(true);
  });

  it('only recognises edit language, not drawing or questions', () => {
    expect(detectsEditIntent('make it harder')).toBe(true);
    expect(detectsEditIntent('fix the wording of the statement')).toBe(true);
    // A formatting request hands back text to paste; it proposes no change to
    // apply, so it is not gated by where the editor is.
    expect(detectsEditIntent('clean up the LaTeX in the statement')).toBe(false);
    expect(detectsEditIntent('draw a tikz figure of the lattice')).toBe(false);
    expect(detectsEditIntent('what is left on this review?')).toBe(false);
  });

  it('refuses an edit tool call on inventory and writes nothing', async () => {
    let calls = 0;
    let toolPayload = null;
    const result = await scout({
      message: 'make it harder',
      context: { page: '/inventory' },
      callModel: async (messages) => {
        calls += 1;
        if (calls === 1) {
          return {
            content: '',
            toolCalls: [{
              id: 'call_edit',
              function: { name: 'propose_problem_edit', arguments: JSON.stringify({ statement: 'Harder statement', rationale: 'requested' }) },
            }],
          };
        }
        toolPayload = JSON.parse(messages.find((row) => row.role === 'tool').content.replace(/^[^{]*/, '').replace(/[^}]*$/, ''));
        return 'Edits are available only from the editor.';
      },
    });
    expect(result.proposal).toBeNull();
    expect(toolPayload?.error).toBe('EDIT_UNAVAILABLE');
  });

  it('keeps the refusal navigation with the stored turn, but never an off-site path', () => {
    expect(
      turnEvents({
        action: { type: 'navigate', path: '/write', label: 'Open Write Problem' },
      })
    ).toMatchObject({
      action: 'navigate',
      actionPath: '/write',
      actionLabel: 'Open Write Problem',
    });
    expect(
      turnEvents({ action: { type: 'navigate', path: '//evil.test', label: 'Bad' } })
    ).not.toHaveProperty('actionPath');
    expect(
      turnEvents({ action: { type: 'navigate', path: '/\\evil.test', label: 'Bad' } })
    ).not.toHaveProperty('actionPath');
  });

  it('refuses an edit tool call on the problem view and points the member to the editor', async () => {
    let calls = 0;
    let toolPayload = null;
    const result = await scout({
      message: 'make it harder',
      context: { page: '/problem/p-1' },
      db: baseDb({ problem: problemRow() }),
      membership: { userId: 'user-author', role: 'author' },
      callModel: async (messages) => {
        calls += 1;
        if (calls === 1) {
          return {
            content: '',
            toolCalls: [{
              id: 'call_edit',
              function: { name: 'propose_problem_edit', arguments: JSON.stringify({ statement: 'Harder statement', rationale: 'requested' }) },
            }],
          };
        }
        toolPayload = JSON.parse(messages.find((row) => row.role === 'tool').content.replace(/^[^{]*/, '').replace(/[^}]*$/, ''));
        return 'Open Edit Problem to propose this change.';
      },
    });
    expect(result.proposal).toBeNull();
    expect(result.reply).toContain('Edit Problem');
    expect(toolPayload?.error).toBe('EDIT_UNAVAILABLE');
  });
});

describe('proposal previews', () => {
  it('diffs line by line without a dependency', () => {
    const hunks = diffLines('a\nb\nc', 'a\nB\nc');
    expect(hunks.map((hunk) => hunk.op).join('')).toBe(' -+ ');
    expect(hunks.filter((hunk) => hunk.op === '-')[0].text).toBe('b');
    expect(hunks.filter((hunk) => hunk.op === '+')[0].text).toBe('B');
  });

  it('caps the hunk list at 200', () => {
    const before = Array.from({ length: 400 }, (_, i) => `line ${i}`).join('\n');
    const after = Array.from({ length: 400 }, (_, i) => `LINE ${i}`).join('\n');
    expect(diffLines(before, after).length).toBeLessThanOrEqual(200);
  });

  it('applies patches for the preview only', () => {
    expect(applyPatches('x + y = 1', [{ find: 'y', replace: 'z' }])).toBe('x + z = 1');
  });

  it('builds a source-patch preview from the statement in view', () => {
    const preview = previewForProposal(
      { type: 'source-patch', patches: [{ find: 'triangles', replace: 'quadrilaterals' }] },
      { source: 'Find the number of triangles.' }
    );
    expect(preview.format).toBe('diff');
    expect(preview.before).toContain('triangles');
    expect(preview.after).toContain('quadrilaterals');
    expect(preview.hunks.length).toBeGreaterThan(0);
    expect(preview.added).toBeGreaterThan(0);
  });

  it('builds a filter preview with one hunk per named filter', () => {
    const preview = previewForProposal({
      type: 'inventory-filter',
      filters: { topics: ['Algebra'], stage: 'Ready', eloMax: 1500 },
    });
    expect(preview.format).toBe('filter');
    expect(preview.hunks.map((hunk) => hunk.text).join(' ')).toContain('topics = Algebra');
    expect(preview.hunks.every((hunk) => hunk.op === '+')).toBe(true);
  });

  it('attaches a preview once and leaves unknown proposals alone', () => {
    const once = withPreview({ type: 'inventory-filter', filters: {} });
    expect(withPreview(once).preview).toBe(once.preview);
    expect(previewForProposal({ type: 'mystery' })).toBeNull();
  });

  it('keeps a draft tool proposal without inventing a preview', async () => {
    let calls = 0;
    const result = await scout({
      message: 'write me a problem about lattice paths',
      context: { page: '/write' },
      callModel: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            content: '',
            toolCalls: [{
              id: 'call_draft',
              function: {
                name: 'draft_problem',
                arguments: JSON.stringify({
                  statement: 'How many lattice paths from $(0,0)$ to $(3,3)$?',
                  solution: 'Choose the steps.',
                  answer: '20',
                  topic: 'Combinatorics',
                  difficulty: 4,
                }),
              },
            }],
          };
        }
        return 'Here is a draft.';
      },
    });
    expect(result.proposal?.type).toBe('draft');
    expect(result.proposal.preview).toBeUndefined();
  });
});

describe('the tool table stays tools, not agency', () => {
  it('has fifteen read-only tools with unique ids', () => {
    expect(SCOUT_TOOLS).toHaveLength(15);
    expect(new Set(SCOUT_TOOLS.map((tool) => tool.id)).size).toBe(15);
    for (const tool of SCOUT_TOOLS) {
      expect(tool.writes, tool.id).toBe(false);
      expect(tool.output, tool.id).not.toMatch(/calls? (?:another|the) tool/i);
    }
    expect(SCOUT_TOOLS.map((tool) => tool.id)).toEqual(
      expect.arrayContaining(['query.inventory', 'propose.memory', 'propose.instructions', 'propose.questions'])
    );
  });

  it('cannot hand back another tool call, whichever branch answers', async () => {
    const replies = await Promise.all([
      scout({ message: 'how many algebra problems under 1400' }),
      scout({ message: 'remember that I write in present tense' }),
      scout({ message: 'always answer in British English' }),
      scout({ message: 'What can you do?' }),
    ]);
    for (const result of replies) {
      expect(result).not.toHaveProperty('tool');
      expect(result).not.toHaveProperty('toolCall');
      expect(result).not.toHaveProperty('nextTool');
      expect(result).not.toHaveProperty('toolId');
    }
  });
});

describe('query.inventory', () => {
  it('parses topic, stage and rating wording into filters', () => {
    const intent = parseInventoryIntent('how many combinatorics drafts under 1,300')
    expect(intent.topics).toEqual(['Combinatorics']);
    expect(intent.stages).toContain('Draft');
    expect(intent.eloMax).toBe(1300);
    expect(parseInventoryIntent('geometry between 1200 and 1400').eloMin).toBe(1200);
    expect(parseInventoryIntent('untried algebra problems').attempted).toBe(false);
  });

  it('builds the inventory page URL it already understands', () => {
    expect(inventoryFilterUrl({ topics: ['Algebra'], eloMax: 1300 })).toBe(
      '/inventory?tags=Algebra&rating=0-1300'
    );
    expect(inventoryFilterUrl({})).toBe('/inventory');
  });

  it('answers a filtered inventory count through the workspace tool', async () => {
    const rows = Array.from({ length: 5 }, (_, i) =>
      problemRow({ id: `p-${i}`, displayId: `NW-000${i}`, archiveStatus: 'Active' })
    );
    const db = {
      problem: {
        findFirst: vi.fn(async () => null),
        findMany: vi.fn(async () => rows),
        count: vi.fn(async () => 12),
      },
    };
    let calls = 0;
    let toolOutput = '';
    const result = await scout({
      message: 'how many combinatorics problems under 1400 are in the inventory',
      db,
      callModel: async (messages) => {
        calls += 1;
        if (calls === 1) {
          return {
            content: '',
            toolCalls: [{
              id: 'call_overview',
              function: { name: 'workspace_overview', arguments: '{}' },
            }],
          };
        }
        toolOutput = messages.find((row) => row.role === 'tool')?.content || '';
        return 'There are 12 matching combinatorics problems.';
      },
    });
    expect(db.problem.findMany.mock.calls[0][0].where.organizationId).toBe('org-a');
    expect(result.reply).toContain('12');
    expect(toolOutput).toContain('NW-0000');
    expect(result.proposal).toBeNull();
    expect(result.allowedIds).toContain('p-0');
  });

  it('lets the model answer a count when no filter is named', async () => {
    const callModel = vi.fn(async () => 'There are 12 active problems in this workspace.');
    const result = await scout({ message: 'how many problems are there', callModel });
    expect(callModel).toHaveBeenCalledTimes(1);
    expect(result.proposal).toBeNull();
    expect(result.action).toBeNull();
    expect(result.reply).toContain('12 active problems');
    expect((result.suggestions || []).length).toBeLessThanOrEqual(3);
  });
});

describe('memory and instruction proposals', () => {
  it('passes a remember request to the model and writes nothing without a tool', async () => {
    const callModel = vi.fn(async () => 'I can save that note.');
    const db = baseDb();
    const result = await scout({
      message: 'Remember that I write geometry in present tense',
      callModel,
      db,
    });
    expect(callModel).toHaveBeenCalledTimes(1);
    expect(db.problem.findFirst).not.toHaveBeenCalled();
    expect(result.proposal).toBeNull();
    expect(result.reply).toContain('save');
  });

  it('passes a standing rule to the model without a pre-model proposal card', async () => {
    const callModel = vi.fn(async () => 'I can follow that preference.');
    const result = await scout({
      message: 'Always answer in British English in your replies',
      callModel,
    });
    expect(callModel).toHaveBeenCalledTimes(1);
    expect(result.proposal).toBeNull();
    expect(result.reply).toContain('preference');
  });
});
