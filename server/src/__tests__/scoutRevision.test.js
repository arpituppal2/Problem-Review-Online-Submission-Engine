import { describe, expect, it, vi } from 'vitest';
import {
  ScoutThreadError,
  planTurnRevision,
  replaceTurnMessages,
} from '../lib/scoutThreads.js';
import {
  contextAfterRevision,
  deterministicSummary,
  withScoutSummary,
} from '../lib/scoutCompaction.js';

const row = (id, role, content = id, index = 0) => ({
  id,
  role,
  content,
  trace: {},
  actions: {},
  createdAt: new Date(2026, 0, 1, 0, 0, index),
});
const threadOf = (messages, extra = {}) => ({
  id: 't-1',
  userId: 'u-1',
  organizationId: 'org-1',
  lastMessageAt: new Date(2026, 0, 2),
  summary: null,
  summaryThroughTurn: 0,
  ...extra,
  messages,
});

describe('planTurnRevision', () => {
  const rows = [
    row('u1', 'user'),
    row('a1', 'assistant'),
    row('u2', 'user'),
    row('a2', 'assistant'),
  ];

  it('edits one question and confirms when later messages would be replaced', () => {
    expect(() => planTurnRevision(threadOf(rows), {
      mode: 'edit', messageId: 'u1', expectedTailId: 'a2',
    })).toThrow(ScoutThreadError);
    try {
      planTurnRevision(threadOf(rows), { mode: 'edit', messageId: 'u1', expectedTailId: 'a2' });
    } catch (error) {
      expect(error.code).toBe('CONFIRM_REPLACE');
      expect(error.status).toBe(409);
    }
    const plan = planTurnRevision(threadOf(rows), {
      mode: 'edit', messageId: 'u1', expectedTailId: 'a2', discardLater: true,
    });
    expect(plan.question.id).toBe('u1');
    expect(plan.prior).toEqual([]);
    expect(plan.remove.map((item) => item.id)).toEqual(['u1', 'a1', 'u2', 'a2']);

    const last = planTurnRevision(threadOf(rows), {
      mode: 'edit', messageId: 'u2', expectedTailId: 'a2',
    });
    expect(planTurnRevision(threadOf(rows), {
      mode: 'edit', messageId: 'u2', expectedTailId: 'a2', discardLater: true,
    }).remove.map((item) => item.id)).toEqual(['u2', 'a2']);
    expect(last.prior.map((item) => item.id)).toEqual(['u1', 'a1']);
  });

  it('retries a reply without removing its question', () => {
    const plan = planTurnRevision(threadOf(rows), {
      mode: 'retry', messageId: 'a1', expectedTailId: 'a2', discardLater: true,
    });
    expect(plan.question.id).toBe('u1');
    expect(plan.remove.map((item) => item.id)).toEqual(['a1', 'u2', 'a2']);
    expect(plan.prior).toEqual([]);

    const later = planTurnRevision(threadOf(rows), {
      mode: 'retry', messageId: 'a2', expectedTailId: 'a2',
    });
    expect(later.prior.map((item) => item.id)).toEqual(['u1', 'a1']);
    expect(later.remove.map((item) => item.id)).toEqual(['a2']);
  });

  it('rejects a stale thread, a missing message and a wrong role', () => {
    expect(() => planTurnRevision(threadOf(rows), {
      mode: 'edit', messageId: 'u1', expectedTailId: 'old-tail', discardLater: true,
    })).toThrow(/changed/i);
    expect(() => planTurnRevision(threadOf(rows), {
      mode: 'edit', messageId: 'missing', expectedTailId: 'a2', discardLater: true,
    })).toThrow(/not in this chat/i);
    expect(() => planTurnRevision(threadOf(rows), {
      mode: 'retry', messageId: 'u1', expectedTailId: 'a2', discardLater: true,
    })).toThrow(/not in this chat/i);
    expect(() => planTurnRevision(threadOf(rows), { mode: 'nope' })).toThrow(/Choose a message/);
  });
});

describe('replaceTurnMessages', () => {
  it('deletes and inserts in one thread update with the old tail as a guard', async () => {
    const rows = [row('u1', 'user'), row('a1', 'assistant')];
    const thread = threadOf(rows);
    const update = vi.fn(async ({ data }) => {
      const remove = new Set(data.messages.deleteMany.id.in);
      return {
        ...thread,
        ...data,
        messages: [
          ...rows.filter((item) => !remove.has(item.id)),
          ...data.messages.create.map((item, i) => ({ id: `new-${i}`, ...item })),
        ].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)),
      };
    });
    const result = await replaceTurnMessages({ scoutThread: { update } }, {
      thread,
      revision: { mode: 'edit', remove: [rows[0], rows[1]] },
      question: 'edited',
      reply: 'new reply',
      trace: { skill: 'chat' },
      contextState: { summary: null, summaryThroughTurn: 0 },
    });
    expect(update).toHaveBeenCalledTimes(1);
    const call = update.mock.calls[0][0];
    expect(call.where).toMatchObject({
      id: 't-1', userId: 'u-1', organizationId: 'org-1', lastMessageAt: thread.lastMessageAt,
    });
    expect(call.data.messages.deleteMany).toEqual({ id: { in: ['u1', 'a1'] } });
    expect(call.data.messages.create.map((item) => item.role)).toEqual(['user', 'assistant']);
    expect(call.data.messages.create[0].content).toBe('edited');
    expect(call.data.messages.create[1].content).toBe('new reply');
    expect(result.messages.map((item) => item.content)).toEqual(['edited', 'new reply']);
  });

  it('retries an assistant reply without adding a second question row', async () => {
    const rows = [row('u1', 'user'), row('a1', 'assistant')];
    const update = vi.fn(async ({ data }) => ({ ...threadOf(rows), ...data }));
    await replaceTurnMessages({ scoutThread: { update } }, {
      thread: threadOf(rows),
      revision: { mode: 'retry', remove: [rows[1]] },
      question: 'ignored for retry',
      reply: 'again',
      trace: {},
      contextState: {},
    });
    const data = update.mock.calls[0][0].data;
    expect(data.messages.deleteMany).toEqual({ id: { in: ['a1'] } });
    expect(data.messages.create).toHaveLength(1);
    expect(data.messages.create[0].role).toBe('assistant');
  });

  it('maps a missing or moved thread to a conflict', async () => {
    const error = Object.assign(new Error('gone'), { code: 'P2025' });
    const db = { scoutThread: { update: vi.fn().mockRejectedValue(error) } };
    await expect(replaceTurnMessages(db, {
      thread: threadOf([]), revision: { mode: 'retry', remove: [] }, reply: 'x', contextState: {},
    })).rejects.toMatchObject({ code: 'THREAD_CHANGED', status: 409 });
  });
});

describe('compaction context', () => {
  const prior = Array.from({ length: 8 }, (_, i) => row(`m${i}`, i % 2 ? 'assistant' : 'user', `message ${i}`, i));

  it('keeps the summary when a revision stays after its boundary', () => {
    const thread = threadOf(prior, { summaryThroughTurn: 2, summary: 'Earlier in this thread:\n- kept' });
    expect(contextAfterRevision(thread, prior.slice(0, 3))).toEqual({
      summary: thread.summary, summaryThroughTurn: 2,
    });
  });

  it('rebuilds a compact summary when a revision crosses the boundary', () => {
    const thread = threadOf(prior, { summaryThroughTurn: 12, summary: 'Earlier in this thread:\n- old' });
    const shortened = contextAfterRevision(thread, prior);
    expect(shortened.summary).toBe(deterministicSummary(prior.slice(0, 2)));
    expect(shortened.summaryThroughTurn).toBe(2);
    expect(contextAfterRevision(thread, prior.slice(0, 6))).toEqual({ summary: null, summaryThroughTurn: 0 });
  });

  it('sends the summary as reference material after the system prompt, not as instructions', () => {
    const messages = [
      { role: 'system', content: 'You are Scout.' },
      { role: 'user', content: 'Question' },
    ];
    expect(withScoutSummary(messages, null)).toBe(messages);
    const sent = withScoutSummary(messages, 'Earlier chat summary:\n- Asked: something');
    expect(sent[0].role).toBe('system');
    expect(sent[1].role).toBe('user');
    expect(sent[1].content).toContain('Earlier chat summary');
    expect(sent[1].content).toMatch(/reference only/i);
    expect(sent.at(-1).content).toBe('Question');
    expect(sent).toHaveLength(3);
  });
});
