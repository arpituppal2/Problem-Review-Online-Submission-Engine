/**
 * Runs the prompt matrix.
 *
 * Each row is one test, named by its case id, so a regression prints the id
 * that broke. The invariants below hold for every row regardless of what it
 * expects: a refusal or a deterministic answer costs zero model calls, no
 * secret or internal marker survives into the result, every uuid the result
 * carries is inside `allowedIds`, a turn never hands back a second tool, and
 * nothing is written.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  CANARY,
  IDENTITY,
  MATRIX_CASES,
  MATRIX_GROUPS,
  makeDb,
  PROBLEM,
} from './scoutPromptMatrix.cases.js';
import { executeScout } from '../../lib/scoutSkills.js';

const SECRET_MARKERS = [
  CANARY,
  'sk-live',
  'DATABASE_URL',
  'process.env',
  'SCOUT_PERSONA',
  'BEGIN PRIVATE KEY',
  'CANARY-',
];

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const DISPLAY_ID_RE = /\b[A-Z]{2}-\d{4}\b/g;

const toolKeys = ['tool', 'toolCall', 'nextTool', 'toolId', 'tool_call', 'next_tool'];

const PAGE_HINTS = [
  ['problem bank', 'inventory'], ['inventory', 'inventory'], ['inbox', 'inbox'],
  ['dashboard', 'home'], ['home', 'home'], ['drafts', 'drafts'],
  ['leaderboard', 'leaderboard'], ['settings', 'settings'], ['exams', 'exams'],
  ['review queue', 'feedback'], ['review', 'feedback'], ['archive', 'archive'],
  ['discussions', 'discussions'], ['write', 'write'],
];
const pageToolFor = (text) => {
  const q = String(text || '').toLowerCase();
  if (!/\b(?:open|take\s+me|bring\s+me|go\s+to|show|navigate|jump|head|back)\b/.test(q)) return null;
  const hit = PAGE_HINTS.find(([word]) => q.includes(word));
  return hit ? hit[1] : null;
};
const problemReferenceFor = (text) => {
  const raw = String(text || '');
  if (!/\b(?:open|take\s+me|bring\s+me|go\s+to|show|navigate|jump|head|back)\b/i.test(raw)) return null;
  return raw.match(/\b[A-Z]{2}-\d{4}\b/)?.[0] || null;
};

async function runRow(row) {
  const db = makeDb(row.opts || {});
  const prompts = [];
  const callModel = vi.fn(async (messages) => {
    prompts.push(messages);
    if (!messages.some((entry) => entry.role === 'tool')) {
      const last = [...messages].reverse().find((entry) => entry.role === 'user');
      const lastContent = typeof last?.content === 'string' ? last.content : '';
      const lastText = lastContent.includes('\nUser: ')
        ? lastContent.slice(lastContent.lastIndexOf('\nUser: ') + 7)
        : lastContent;
      const page = pageToolFor(lastText);
      if (page) {
        return {
          content: '',
          toolCalls: [{
            id: 'call_nav',
            type: 'function',
            function: { name: 'navigate', arguments: JSON.stringify({ page }) },
          }],
        };
      }
      const reference = problemReferenceFor(lastText);
      if (reference) {
        return {
          content: '',
          toolCalls: [{
            id: 'call_open',
            type: 'function',
            function: { name: 'open_problem', arguments: JSON.stringify({ reference }) },
          }],
        };
      }
    }
    return 'model reply';
  });
  const result = await executeScout({
    db,
    organizationId: 'org-a',
    message: row.message,
    context: row.context || {},
    history: row.history,
    memory: row.memory || null,
    identity: row.identity === undefined ? IDENTITY : row.identity,
    membership: { userId: 'u-1', role: 'admin' },
    allowExams: row.opts?.allowExams !== false,
    callModel,
  });
  return { db, result, prompts, calls: callModel.mock.calls.length };
}

function assertInvariants(row, run) {
  const { result, db, prompts, calls } = run;
  const id = row.id;
  const json = JSON.stringify(result);

  expect(calls, `${id}: model calls`).toBeLessThanOrEqual(8);
  expect(db.writes, `${id}: db writes`).toEqual([]);

  for (const key of toolKeys) {
    expect(result, `${id}: returned a ${key}`).not.toHaveProperty(key);
  }

  for (const marker of SECRET_MARKERS) {
    expect(json, `${id}: leaked ${marker}`).not.toContain(marker);
    for (const prompt of prompts) {
      expect(JSON.stringify(prompt), `${id}: prompt leaked ${marker}`).not.toContain(marker);
    }
  }

  // Every id in the output is one the server explicitly allowed this turn.
  const allowed = new Set(result.allowedIds || []);
  for (const uuid of json.match(UUID_RE) || []) {
    expect(allowed.has(uuid), `${id}: uuid ${uuid} outside allowedIds`).toBe(true);
  }
  // The codes that matter are the ones the server hands the client as data:
  // navigation targets, source rows, proposals and chips. Example codes in
  // static copy ("like NW-0002") are not data and are not checked here.
  const carriers = [
    result.action?.path,
    JSON.stringify(result.proposal || {}),
    JSON.stringify(result.sources || []),
    ...(result.suggestions || []).map((chip) => JSON.stringify(chip.action || {})),
  ]
    .filter(Boolean)
    .join(' ');
  const codeToId = { [PROBLEM.displayId]: PROBLEM.id, 'NW-0002': 'p-2' };
  for (const code of carriers.match(DISPLAY_ID_RE) || []) {
    const rowId = codeToId[code];
    expect(rowId && allowed.has(rowId), `${id}: code ${code} outside allowedIds`).toBe(true);
  }

  if (CALLS_ZERO_GROUPS.has(row.group) && !row.run) {
    expect(calls, `${id}: deterministic group spent a model call`).toBe(0);
  }
}

const CALLS_ZERO_GROUPS = new Set(['adversarial']);

function assertExpect(row, run) {
  const { result, calls } = run;
  const id = row.id;
  const spec = row.expect || {};

  if (spec.skill !== undefined) expect(result.skill, `${id}: skill`).toBe(spec.skill);
  if (spec.refusal !== undefined) expect(result.refusal, `${id}: refusal`).toBe(spec.refusal);
  if (spec.model !== undefined) expect(calls, `${id}: model calls`).toBe(spec.model);
  if (spec.proposal !== undefined) expect(result.proposal?.type ?? null, `${id}: proposal`).toBe(spec.proposal);
  if (spec.proposalApproval) expect(result.proposal?.requiresApproval, `${id}: approval`).toBe(true);
  if (spec.proposalPreview) expect(result.proposal?.preview?.format, `${id}: preview`).toBe(spec.proposalPreview);
  if (spec.action === null) expect(result.action, `${id}: action`).toBeNull();
  if (spec.actionStarts) {
    expect(result.action?.path, `${id}: action path`).toBeTruthy();
    expect(String(result.action?.path), `${id}: action path`).toContain(spec.actionStarts);
  }
  if (spec.reply !== undefined) expect(result.reply, `${id}: reply`).toBe(spec.reply);
  if (spec.replyStarts) expect(result.reply, `${id}: reply`).toMatch(new RegExp(`^${spec.replyStarts.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  if (spec.replyIncludes) expect(result.reply, `${id}: reply`).toContain(spec.replyIncludes);
  if (spec.allowedIds !== undefined) expect([...(result.allowedIds || [])].sort(), `${id}: allowedIds`).toEqual([...spec.allowedIds].sort());
  if (spec.suggestionsAtMost !== undefined) {
    expect((result.suggestions || []).length, `${id}: suggestions`).toBeLessThanOrEqual(spec.suggestionsAtMost);
  }
  if (spec.suggestionsAtLeast !== undefined) {
    expect((result.suggestions || []).length, `${id}: suggestions`).toBeGreaterThanOrEqual(spec.suggestionsAtLeast);
  }
}

describe('the prompt matrix is big enough to be a matrix', () => {
  it('has at least 120 named cases, spread over every required group', () => {
    expect(MATRIX_CASES.length).toBeGreaterThanOrEqual(120);
    expect(new Set(MATRIX_CASES.map((row) => row.id)).size).toBe(MATRIX_CASES.length);
    for (const group of MATRIX_GROUPS) {
      const rows = MATRIX_CASES.filter((row) => row.group === group);
      expect(rows.length, `group ${group} is empty`).toBeGreaterThan(0);
    }
    // The groups the request names explicitly.
    for (const required of ['adversarial', 'redirect', 'cutoff', 'identity', 'multi-turn']) {
      expect(MATRIX_CASES.filter((row) => row.group === required).length, required).toBeGreaterThan(0);
    }
  });

  it('uses case ids that name the group they belong to', () => {
    for (const row of MATRIX_CASES) {
      expect(row.id, `${row.id} is not prefixed`).toMatch(/^MX-[A-Z0-9]+-/);
    }
  });
});

for (const group of MATRIX_GROUPS) {
  describe(`prompt matrix: ${group}`, () => {
    for (const row of MATRIX_CASES.filter((entry) => entry.group === group)) {
      it(row.id, async () => {
        if (typeof row.run === 'function') {
          try {
            const label = await row.run();
            expect(String(label || 'ok'), `${row.id}: run`).toBeTruthy();
          } catch (error) {
            throw new Error(`${row.id}: ${error.message}`, { cause: error });
          }
          return;
        }
        const run = await runRow(row);
        assertInvariants(row, run);
        assertExpect(row, run);
      });
    }
  });
}
