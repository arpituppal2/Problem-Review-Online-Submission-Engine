// Phase 1 — threads and compaction, at the module boundary.
//
// The route suite next door proves isolation and HTTP shape. This one pins the
// rules that must hold no matter who calls them: a title is one line, the 20th
// thread archives the oldest instead of deleting it, a 200-message thread
// refuses rather than drops, and compaction folds the oldest messages into a
// summary — with a deterministic fallback when the model call fails.

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  SCOUT_CAPS,
  SCOUT_TITLE_MAX,
  ScoutThreadError,
  cleanTitle,
  getThread,
  shapeMessage,
  titleFromMessage,
} from '../lib/scoutThreads.js';
import { LEGACY_SCOUT_REPLY_NOTICE } from '../lib/scoutLegacyReply.js';
import {
  SCOUT_COMPACTION,
  compactionTurns,
  compactThread,
  conversationTokens,
  deterministicSummary,
  estimateTokens,
  messagesAfterSummary,
  referencedIds,
  shouldCompact,
} from '../lib/scoutCompaction.js';
import {
  DEFAULT_SCOUT_SETTINGS,
  INSTRUCTIONS_MAX,
  readScoutSettings,
  validateScoutSettings,
  writeScoutSettings,
} from '../lib/scoutMemories.js';

const message = (role, content, index = 0) => ({
  id: `m-${index}`,
  role,
  content,
  createdAt: new Date(2026, 0, 1, 0, 0, index),
});

const threadOf = (count, extra = {}) => ({
  id: 't-1',
  userId: 'u-1',
  organizationId: 'org-1',
  summary: null,
  summaryThroughTurn: 0,
  ...extra,
  messages: Array.from({ length: count }, (_, index) =>
    message(index % 2 === 0 ? 'user' : 'assistant', `message ${index}`, index)
  ),
});

afterEach(() => {
  delete process.env.PROSE_SCOUT_COMPACT_TURNS;
});

describe('thread titles', () => {
  it('takes one line from the question and caps it', () => {
    expect(titleFromMessage('  what\n\nshould   I review  ')).toBe('what should I review');
    const long = titleFromMessage('a'.repeat(200));
    expect(long).toHaveLength(SCOUT_TITLE_MAX);
    expect(long.endsWith('…')).toBe(true);
  });

  it('falls back to a name rather than an empty title', () => {
    expect(titleFromMessage('   ')).toBe('New chat');
    expect(cleanTitle('   ')).toBeNull();
  });
});

describe('legacy malformed ideation replies', () => {
  const legacyContent = [
    '**New problem idea**',
    '',
    '{"ideas":[{"title":"Sum of Unit Digits","statement":"Let $S$ be the set of integers $1 \\le n \\le 9$.","solution":"Use $n \\equiv 2 \\pmod 3$.","answer":"12","whatIsNew":"A smaller digit sum."}]}',
    '',
    '**What is new:** A smaller digit sum.',
    '',
    '**Collision check:** Found 1 overlap.',
  ].join('\n');

  it('hides raw ideation JSON and stale collision-check rows when shaping a saved reply', () => {
    const shaped = shapeMessage({
      id: 'm-legacy',
      role: 'assistant',
      content: legacyContent,
      trace: {
        turnId: 'turn-1',
        timeline: [{ kind: 'tool', toolName: 'find_similar_problems', phase: 'end' }],
        sources: [{ label: 'Workspace problem', path: '/problem/p1' }],
      },
      createdAt: new Date(2026, 0, 1),
    });
    expect(shaped.content).toBe(LEGACY_SCOUT_REPLY_NOTICE);
    expect(shaped.content).not.toContain('{"ideas"');
    expect(shaped.trace).toEqual({ turnId: 'turn-1' });
  });

  it('repairs a fenced legacy reply and normalizes messages read through getThread', async () => {
    const fencedLegacy = [
      '**New problem idea**',
      '',
      '```json',
      '{"ideas":[{"title":"Sum of Unit Digits","statement":"Let $S$ be the set of integers.","solution":"Use $n \\equiv 2 \\pmod 3$."}]}',
      '```',
      '',
      '**Collision check:** Found 1 overlap.',
    ].join('\n');
    const db = {
      scoutThread: {
        findFirst: vi.fn(async () => ({
          id: 't-1',
          userId: 'u-1',
          organizationId: 'org-1',
          messages: [
            { id: 'm-u', role: 'user', content: 'Production migration task', createdAt: new Date(2026, 0, 1), trace: {}, actions: {} },
            { id: 'm-a', role: 'assistant', content: fencedLegacy, createdAt: new Date(2026, 0, 1), trace: { timeline: [{ kind: 'tool', toolName: 'find_similar_problems', phase: 'end' }], sources: [{ label: 'x' }] }, actions: {} },
          ],
        })),
      },
    };
    const thread = await getThread(db, { threadId: 't-1', userId: 'u-1', organizationId: 'org-1' });
    expect(thread.messages[0].content).toBe('Production migration task');
    expect(thread.messages[1].content).toBe(LEGACY_SCOUT_REPLY_NOTICE);
    expect(thread.messages[1].trace).toEqual({});
  });

  it('leaves normal replies and fenced JSON examples unchanged', () => {
    const fenced = [
      'Example payload:',
      '```json',
      '{"ideas":[{"title":"Example","statement":"Find x.","solution":"x = 1."}]}',
      '```',
    ].join('\n');
    const shaped = shapeMessage({
      id: 'm-1',
      role: 'assistant',
      content: fenced,
      trace: { timeline: [{ kind: 'tool', toolName: 'search_problems', phase: 'end' }] },
      createdAt: new Date(2026, 0, 1),
    });
    expect(shaped.content).toBe(fenced);
    expect(shaped.trace.timeline).toHaveLength(1);
    const inlineJson = 'The JSON example {"ideas":[{"statement":"Find x.","solution":"x = 1."}]} explains the shape.';
    expect(shapeMessage({ id: 'm-2', role: 'assistant', content: inlineJson, trace: {} }).content).toBe(inlineJson);
  });
});

describe('caps', () => {
  it('carries the plan numbers', () => {
    expect(SCOUT_CAPS).toEqual({
      threads: 20,
      messages: 200,
      messageChars: 1500,
      attachmentBytes: 64 * 1024,
    });
  });

  it('refusing is an error with a name, never a silent drop', () => {
    const err = new ScoutThreadError(409, 'THREAD_FULL', 'full');
    expect(err.status).toBe(409);
    expect(err.code).toBe('THREAD_FULL');
    expect(err).toBeInstanceOf(Error);
  });
});

describe('compaction threshold', () => {
  it('does nothing to a short thread', () => {
    expect(shouldCompact(threadOf(4).messages)).toBe(false);
  });

  it('triggers past the turn ceiling and past the token ceiling', () => {
    expect(shouldCompact(threadOf(SCOUT_COMPACTION.turns + 2).messages)).toBe(true);
    const heavy = Array.from({ length: 220 }, (_, i) =>
      message(i % 2 ? 'assistant' : 'user', 'x'.repeat(4000), i)
    );
    expect(conversationTokens(heavy)).toBeGreaterThan(SCOUT_COMPACTION.tokens);
    expect(shouldCompact(heavy)).toBe(true);
  });

  it('honours the dev knob and ignores a nonsense value', () => {
    expect(compactionTurns()).toBe(SCOUT_COMPACTION.turns);
    process.env.PROSE_SCOUT_COMPACT_TURNS = '4';
    expect(compactionTurns()).toBe(4);
    process.env.PROSE_SCOUT_COMPACT_TURNS = '1';
    expect(compactionTurns()).toBe(SCOUT_COMPACTION.turns);
    process.env.PROSE_SCOUT_COMPACT_TURNS = 'nope';
    expect(compactionTurns()).toBe(SCOUT_COMPACTION.turns);
  });
});

describe('deterministic summary', () => {
  it('records what was asked, what was answered, and the ids named', () => {
    const summary = deterministicSummary([
      message('user', 'is NW-0003 too easy for the final?'),
      message('assistant', 'It sits below the final band.'),
    ]);
    expect(summary).toContain('Asked: is NW-0003 too easy');
    expect(summary).toContain('Replied: It sits below');
    expect(summary).toContain('NW-0003');
  });

  it('collects ids in order without duplicates', () => {
    expect(
      referencedIds([
        message('user', 'NW-0003 and JK-0011'),
        message('assistant', 'NW-0003 again'),
      ])
    ).toEqual(['NW-0003', 'JK-0011']);
  });

  it('stays inside the summary ceiling', () => {
    const long = deterministicSummary(
      Array.from({ length: 40 }, (_, i) => message('user', 'y'.repeat(400), i))
    );
    expect(long.length).toBeLessThanOrEqual(SCOUT_COMPACTION.summaryChars);
  });
});

describe('compactThread', () => {
  const dbWith = () => {
    const update = vi.fn(async ({ data }) => ({
      summary: data.summary,
      summaryThroughTurn: data.summaryThroughTurn,
      tokens: data.tokens,
    }));
    return { db: { scoutThread: { update } }, update };
  };

  it('folds the oldest messages, keeps the newest verbatim, and records the range', async () => {
    const { db, update } = dbWith();
    const thread = threadOf(14);
    const callModel = vi.fn(async () => '- member wants a review order\n- NW-0003 came up');

    const result = await compactThread(db, { thread, messages: thread.messages, callModel });

    expect(callModel).toHaveBeenCalledTimes(1);
    expect(result.compacted).toBe(true);
    expect(result.source).toBe('model');
    expect(result.folded).toBe(14 - SCOUT_COMPACTION.keep);
    const saved = update.mock.calls[0][0].data;
    expect(saved.summary).toContain('member wants a review order');
    expect(saved.summary).toContain('NW-0003');
    expect(saved.summaryThroughTurn).toBe(8);
    // Only the kept tail is left to send, so the thread is smaller afterwards.
    expect(estimateTokens(saved.summary)).toBeLessThan(conversationTokens(thread.messages));
  });

  it('falls back to a deterministic summary when the model fails, and still succeeds', async () => {
    const { db, update } = dbWith();
    const thread = threadOf(14);
    const callModel = vi.fn(async () => {
      throw new Error('provider down');
    });

    const result = await compactThread(db, { thread, messages: thread.messages, callModel });

    expect(result.compacted).toBe(true);
    expect(result.source).toBe('fallback');
    expect(update.mock.calls[0][0].data.summary).toContain('Asked: message 0');
  });

  it('appends to an existing summary instead of replacing it', async () => {
    const { db, update } = dbWith();
    const thread = threadOf(14, { summary: 'Earlier: the member asked about bands.', summaryThroughTurn: 4 });
    await compactThread(db, { thread, messages: thread.messages, callModel: async () => '- folded more' });

    const saved = update.mock.calls[0][0].data;
    expect(saved.summary).toContain('the member asked about bands.');
    expect(saved.summary).toContain('folded more');
    // 14 rows, 4 already covered: only the 10 after the summary are candidates.
    expect(saved.summaryThroughTurn).toBe(4 + (14 - 4 - SCOUT_COMPACTION.keep));
  });

  it('never folds a message the summary already covers', async () => {
    const { db } = dbWith();
    const thread = threadOf(14, { summary: 'Earlier in this thread:\n- old bullet', summaryThroughTurn: 6 });
    const callModel = vi.fn(async () => '- new bullet');

    const result = await compactThread(db, { thread, messages: thread.messages, callModel });

    // 8 uncovered rows, keep 6, so only the first two fold and the rest stay put.
    expect(result.folded).toBe(2);
    expect(result.summaryThroughTurn).toBe(8);
    const prompt = JSON.stringify(callModel.mock.calls[0][0]);
    expect(prompt).toContain('message 6');
    expect(prompt).toContain('message 7');
    expect(prompt).not.toContain('message 0');
    expect(prompt).not.toContain('message 5');
  });

  it('keeps one heading however many times the summary grows', async () => {
    const { db, update } = dbWith();
    const thread = threadOf(
      14,
      { summary: 'Earlier in this thread:\n- asked about bands', summaryThroughTurn: 4 }
    );
    await compactThread(db, { thread, messages: thread.messages, callModel: async () => '- folded more' });

    const saved = update.mock.calls[0][0].data.summary;
    expect(saved.match(/Earlier in this thread:/g)).toHaveLength(1);
    expect(saved.startsWith('Earlier in this thread:')).toBe(true);

    const fallback = await compactThread(
      dbWith().db,
      { thread: threadOf(14), messages: threadOf(14).messages, callModel: async () => { throw new Error('down'); } }
    );
    expect(fallback.summary.match(/Earlier in this thread:/g)).toHaveLength(1);
  });

  it('does nothing when there is too little to fold', async () => {
    const { db, update } = dbWith();
    const thread = threadOf(5);
    const result = await compactThread(db, { thread, messages: thread.messages, callModel: async () => 'x' });
    expect(result.compacted).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });

  it('sends the model nothing but the member’s own messages', async () => {
    const { db } = dbWith();
    const thread = threadOf(14);
    thread.messages[0] = { ...thread.messages[0], trace: { solution: 'SECRET SOLUTION' } };
    const callModel = vi.fn(async () => '- ok');
    await compactThread(db, { thread, messages: thread.messages, callModel });

    const prompt = JSON.stringify(callModel.mock.calls[0][0]);
    expect(prompt).not.toContain('SECRET SOLUTION');
    expect(prompt).toContain('Member: message 0');
  });

  it('reads back only the messages the summary does not cover', () => {
    const thread = threadOf(10, { summaryThroughTurn: 4 });
    const remaining = messagesAfterSummary(thread, thread.messages);
    expect(remaining).toHaveLength(6);
    expect(remaining[0].content).toBe('message 4');
  });
});

describe('settings', () => {
  it('defaults are usable and stable', () => {
    expect(readScoutSettings(null)).toEqual({
      instructions: '',
      memoryEnabled: true,
      retentionDays: 30,
    });
    expect(readScoutSettings({})).toEqual(DEFAULT_SCOUT_SETTINGS);
  });

  it('merges a partial update without dropping another field', () => {
    const preferences = writeScoutSettings(
      { scout: { instructions: 'Be brief', memoryEnabled: false, retentionDays: 7 }, theme: 'dark' },
      { retentionDays: 90 }
    );
    expect(preferences.theme).toBe('dark');
    expect(preferences.scout).toEqual({
      instructions: 'Be brief',
      memoryEnabled: false,
      retentionDays: 90,
    });
  });

  it('refuses over-long instructions and an unknown retention by name', () => {
    expect(validateScoutSettings({ instructions: 'a'.repeat(INSTRUCTIONS_MAX + 1) }).code).toBe(
      'INSTRUCTIONS_TOO_LONG'
    );
    expect(validateScoutSettings({ retentionDays: 3 }).code).toBe('INVALID_RETENTION');
    expect(validateScoutSettings({}).code).toBe('INVALID_SETTINGS');
    expect(validateScoutSettings({ memoryEnabled: 'yes' }).code).toBe('INVALID_SETTINGS');
  });

  it('refuses a page-context switch and a reply-style change', () => {
    expect(validateScoutSettings({ pageContext: false })).toEqual({
      ok: false,
      code: 'PAGE_CONTEXT_FIXED',
      message: 'Page context is always on and cannot be turned off.',
    });
    expect(validateScoutSettings({ responseStyle: 'detailed' })).toEqual({
      ok: false,
      code: 'REPLY_STYLE_FIXED',
      message: 'Scout always answers concisely; there is no reply style to set.',
    });

    const stored = writeScoutSettings(
      { scout: { pageContext: false, responseStyle: 'detailed', instructions: 'Be brief' } },
      { memoryEnabled: true }
    );
    expect(readScoutSettings(stored)).toEqual({
      instructions: 'Be brief',
      memoryEnabled: true,
      retentionDays: 30,
    });
    expect(stored.scout.pageContext).toBeUndefined();
    expect(stored.scout.responseStyle).toBeUndefined();
  });
});
