/**
 * Phase 1 — Scout threads.
 *
 * A thread is the unit a member names, pins and returns to. Everything here is
 * scoped by BOTH the caller's user id and the active organization id: the route
 * resolves the organization from the authenticated membership, and every query
 * below filters on it, so a caller can never widen scope by claiming another
 * workspace in the body.
 *
 * The caps are the plan's numbers and every one of them produces a notice. A
 * thread past the retained limit is archived (still readable, still listed);
 * a message past the ceiling refuses the turn by name. Nothing here deletes
 * history to make room.
 */

import { cleanLegacyScoutTrace, normalizeLegacyScoutMessage, repairLegacyScoutReply } from './scoutLegacyReply.js';

export const SCOUT_CAPS = Object.freeze({
  threads: 20,
  messages: 200,
  messageChars: 1500,
  attachmentBytes: 64 * 1024,
});

export const SCOUT_TITLE_MAX = 80;

export class ScoutThreadError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.name = 'ScoutThreadError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/** A thread title is one line taken from the first thing the member asked. */
export const titleFromMessage = (text = '') => {
  const line = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!line) return 'New chat';
  if (line.length <= SCOUT_TITLE_MAX) return line;
  return `${line.slice(0, SCOUT_TITLE_MAX - 1).trimEnd()}…`;
};

export const cleanTitle = (value) => {
  const line = String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!line) return null;
  return line.length > SCOUT_TITLE_MAX ? `${line.slice(0, SCOUT_TITLE_MAX - 1).trimEnd()}…` : line;
};

export const shapeThread = (thread) => ({
  id: thread.id,
  title: thread.title,
  kind: thread.kind,
  pinnedAt: thread.pinnedAt ? new Date(thread.pinnedAt).toISOString() : null,
  archivedAt: thread.archivedAt ? new Date(thread.archivedAt).toISOString() : null,
  lastMessageAt: thread.lastMessageAt ? new Date(thread.lastMessageAt).toISOString() : null,
  summaryThroughTurn: thread.summaryThroughTurn || 0,
  tokens: thread.tokens || 0,
  hasSummary: Boolean(thread.summary && thread.summary.trim()),
});

export const shapeMessage = (message) => {
  const shaped = normalizeLegacyScoutMessage(message);
  return {
    id: shaped.id,
    role: shaped.role,
    content: shaped.content,
    trace: shaped.trace && typeof shaped.trace === 'object' ? shaped.trace : {},
    actions: shaped.actions && typeof shaped.actions === 'object' ? shaped.actions : {},
    refusalCode: shaped.refusalCode || null,
    createdAt: shaped.createdAt ? new Date(shaped.createdAt).toISOString() : null,
  };
};

export const listThreads = async (db, { userId, organizationId, limit = 20, cursor = null }) => {
  if (!userId || !organizationId) {
    throw new ScoutThreadError(400, 'ORGANIZATION_REQUIRED', 'An active workspace is required.');
  }
  const take = Math.min(Math.max(Number(limit) || 20, 1), 50);
  const rows = await db.scoutThread.findMany({
    where: { userId, organizationId },
    // Pinned first, then most recent. `id` is the tie-breaker so the cursor is
    // stable when two threads share a millisecond.
    // `nulls: 'last'` matters: Postgres sorts NULLs first on DESC by default,
    // which would put every unpinned thread above the pinned ones.
    orderBy: [
      { pinnedAt: { sort: 'desc', nulls: 'last' } },
      { lastMessageAt: 'desc' },
      { id: 'desc' },
    ],
    take: take + 1,
    ...(cursor ? { cursor: { id: String(cursor) }, skip: 1 } : {}),
    select: {
      id: true, title: true, kind: true, pinnedAt: true, archivedAt: true,
      lastMessageAt: true, summaryThroughTurn: true, tokens: true, summary: true,
    },
  });
  const page = rows.slice(0, take);
  return {
    threads: page.map(shapeThread),
    nextCursor: rows.length > take ? page[page.length - 1].id : null,
  };
};

export const countThreads = (db, { userId, organizationId, archived = false }) =>
  db.scoutThread.count({
    where: {
      userId,
      organizationId,
      ...(archived ? {} : { archivedAt: null }),
    },
  });

export const createThread = async (db, { userId, organizationId, title = null, kind = 'chat' }) => {
  if (!userId || !organizationId) {
    throw new ScoutThreadError(400, 'ORGANIZATION_REQUIRED', 'An active workspace is required.');
  }
  return db.scoutThread.create({
    data: {
      userId,
      organizationId,
      title: cleanTitle(title) || 'New chat',
      kind: typeof kind === 'string' && kind.trim() ? kind.trim().slice(0, 24) : 'chat',
      lastMessageAt: new Date(),
    },
  });
};

/**
 * The one read every other route goes through. A thread that belongs to
 * another user or another workspace is indistinguishable from one that does
 * not exist: both answer `null`, and the caller turns that into a 404.
 */
export const getThread = async (db, { threadId, userId, organizationId, withMessages = true }) => {
  if (!threadId || !userId || !organizationId) return null;
  const thread = await db.scoutThread.findFirst({
    where: { id: String(threadId), userId, organizationId },
    ...(withMessages
      ? { include: { messages: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } } }
      : {}),
  });
  if (!thread) return null;
  if (!withMessages || !Array.isArray(thread.messages)) return thread;
  return { ...thread, messages: thread.messages.map(normalizeLegacyScoutMessage) };
};

export async function generateScoutTitle({ message = '', reply = '', callModel, fallback = '' } = {}) {
  const base = cleanTitle(fallback || titleFromMessage(message)) || 'New chat';
  if (typeof callModel !== 'function') return base;
  try {
    const response = await callModel({
      maxTokens: 64,
      temperature: 0.2,
      thinking: false,
      reasoningEffort: 'low',
      messages: [
        {
          role: 'system',
          content: 'Name this chat in 2 to 5 words like a chat history title (for example "Review blocker wording" or "HMMT 2025 rounds"). Use plain title case, no quotes, no bullet, no punctuation at the end. Reply with the title only.',
        },
        {
          role: 'user',
          content: `Member: ${String(message || '').slice(0, 500)}\nScout: ${String(reply || '').slice(0, 800)}`,
        },
      ],
    });
    const raw = typeof response === 'string' ? response : response?.content || '';
    const first = String(raw).split('\n').map((line) => line.trim()).find(Boolean) || '';
    if (!first || /^(?:[-•*]|scout\s*:)/i.test(first)) return base;
    const cleaned = cleanTitle(
      first.replace(/^["'“”`]+|["'“”`.!?]+$/g, '').replace(/^(?:title|chat title)\s*:\s*/i, '')
    );
    if (!cleaned || cleaned.length > 64 || cleaned.split(/\s+/).length > 8) return base;
    return cleaned;
  } catch {
    return base;
  }
}

export const patchThread = async (
  db,
  { threadId, userId, organizationId, title, pinned, archived }
) => {
  const thread = await getThread(db, { threadId, userId, organizationId, withMessages: false });
  if (!thread) return null;

  const data = {};
  if (title !== undefined) {
    const next = cleanTitle(title);
    if (!next) {
      throw new ScoutThreadError(400, 'INVALID_TITLE', 'A thread title cannot be empty.');
    }
    data.title = next;
  }
  if (pinned !== undefined) data.pinnedAt = pinned ? thread.pinnedAt || new Date() : null;
  if (archived !== undefined) data.archivedAt = archived ? thread.archivedAt || new Date() : null;
  if (!Object.keys(data).length) return thread;

  return db.scoutThread.update({ where: { id: thread.id }, data });
};

export const deleteThread = async (db, { threadId, userId, organizationId }) => {
  const thread = await getThread(db, { threadId, userId, organizationId, withMessages: false });
  if (!thread) return false;
  // Messages cascade; the memory rows are the member's own and are not tied to
  // a thread, so deleting a chat never removes something they asked Scout to
  // remember.
  await db.scoutThread.delete({ where: { id: thread.id } });
  return true;
};

/**
 * Keep the retained set at `SCOUT_CAPS.threads`. The oldest unpinned thread is
 * archived rather than deleted, and the call returns what moved so the route
 * can say so in its response.
 */
export const enforceThreadCap = async (db, { userId, organizationId }) => {
  const active = await db.scoutThread.findMany({
    where: { userId, organizationId, archivedAt: null },
    orderBy: [
      { pinnedAt: { sort: 'desc', nulls: 'last' } },
      { lastMessageAt: 'desc' },
      { id: 'desc' },
    ],
    select: { id: true, title: true, pinnedAt: true },
  });
  const overflow = active.slice(SCOUT_CAPS.threads);
  if (!overflow.length) return { archived: [], cap: SCOUT_CAPS.threads };

  const now = new Date();
  await db.scoutThread.updateMany({
    where: { id: { in: overflow.map((row) => row.id) } },
    data: { archivedAt: now },
  });
  return {
    archived: overflow.map((row) => ({ id: row.id, title: row.title })),
    cap: SCOUT_CAPS.threads,
  };
};

/**
 * Append the pair this turn produced. Over the message ceiling the turn is
 * refused by name (`THREAD_FULL`) instead of dropping the oldest row: the
 * member can start a new chat and keeps everything they already had.
 */
export const appendTurnMessages = async (
  db,
  { threadId, userId, organizationId, userMessage, assistantMessage, userTrace, assistantTrace, refusalCode }
) => {
  const thread = await getThread(db, { threadId, userId, organizationId, withMessages: false });
  if (!thread) {
    throw new ScoutThreadError(404, 'THREAD_NOT_FOUND', 'That conversation no longer exists.');
  }

  const existing = await db.scoutMessage.count({ where: { threadId: thread.id } });
  if (existing + 2 > SCOUT_CAPS.messages) {
    throw new ScoutThreadError(
      409,
      'THREAD_FULL',
      `This conversation has reached ${SCOUT_CAPS.messages} messages. Start a new chat to keep going.`,
      { cap: SCOUT_CAPS.messages, existing }
    );
  }

  const lastStamp = new Date(thread.lastMessageAt || 0).getTime();
  const now = Math.max(
    Date.now(),
    Number.isFinite(lastStamp) ? lastStamp + 1 : 0
  );
  const repairedAssistant = repairLegacyScoutReply(assistantMessage);
  const assistantTraceShape = assistantTrace && typeof assistantTrace === 'object' ? assistantTrace : {};
  const rows = [
    {
      threadId: thread.id,
      role: 'user',
      content: String(userMessage || ''),
      trace: userTrace && typeof userTrace === 'object' ? userTrace : {},
      actions: {},
      createdAt: new Date(now),
    },
    {
      threadId: thread.id,
      role: 'assistant',
      content: repairedAssistant ? repairedAssistant.content : String(assistantMessage || ''),
      trace: repairedAssistant ? cleanLegacyScoutTrace(assistantTraceShape) : assistantTraceShape,
      actions: {},
      refusalCode: refusalCode || null,
      createdAt: new Date(now + 1),
    },
  ];
  await db.scoutMessage.createMany({ data: rows });
  await db.scoutThread.update({
    where: { id: thread.id },
    data: { lastMessageAt: new Date(now + 1) },
  });
  return { thread, appended: rows.length };
};

export const touchThread = (db, threadId) =>
  db.scoutThread.update({ where: { id: threadId }, data: { lastMessageAt: new Date() } });


/** A retry keeps the question; an edit replaces it. Both discard downstream replies. */
export function planTurnRevision(thread, revision) {
  const rows = thread?.messages || [];
  const mode = revision?.mode;
  if (!['edit', 'retry', 'delete'].includes(mode) || typeof revision?.messageId !== 'string') {
    throw new ScoutThreadError(400, 'INVALID_REVISION', 'Choose a message to edit, retry or delete.');
  }
  const index = rows.findIndex((row) => row.id === revision.messageId);
  const questionIndex = mode === 'retry' ? index - 1 : index;
  if (index < 0 || rows[questionIndex]?.role !== 'user' || (mode === 'retry' && rows[index].role !== 'assistant')) {
    throw new ScoutThreadError(404, 'MESSAGE_NOT_FOUND', 'That message is not in this chat.');
  }
  if (revision.expectedTailId !== rows.at(-1)?.id) {
    throw new ScoutThreadError(409, 'THREAD_CHANGED', 'This chat changed. Reopen it and try again.');
  }
  if (rows.length > questionIndex + 2 && revision.discardLater !== true) {
    throw new ScoutThreadError(409, 'CONFIRM_REPLACE', 'This will replace later messages.');
  }
  const remove = rows.slice(mode === 'retry' ? index : questionIndex);
  return { mode, question: rows[questionIndex], prior: rows.slice(0, questionIndex), remove };
}

/** One nested Prisma write: a failed or stale replacement leaves every row intact. */
export async function replaceTurnMessages(db, { thread, revision, question, reply, trace, refusalCode, contextState, questionTrace = null }) {
  const now = Math.max(Date.now(), new Date(thread.lastMessageAt).getTime() + 1);
  const create = [];
  const safeQuestionTrace = questionTrace && typeof questionTrace === 'object' && Object.keys(questionTrace).length
    ? questionTrace
    : null;
  if (revision.mode === 'edit') {
    create.push({
      role: 'user',
      content: question,
      trace: safeQuestionTrace || {},
      actions: {},
      createdAt: new Date(now),
    });
  }
  const repairedReply = repairLegacyScoutReply(reply);
  const replyTraceShape = trace && typeof trace === 'object' ? trace : {};
  create.push({
    role: 'assistant',
    content: repairedReply ? repairedReply.content : reply,
    trace: repairedReply ? cleanLegacyScoutTrace(replyTraceShape) : replyTraceShape,
    actions: {},
    refusalCode: refusalCode || null,
    createdAt: new Date(now + 1),
  });
  // A retry keeps the original question row; backfill its trace when a legacy
  // row had no saved snapshot so later follow-ups keep the recovered context.
  const retryQuestionUpdate = revision.mode === 'retry' && safeQuestionTrace && revision.question?.id
    ? { where: { id: revision.question.id }, data: { trace: safeQuestionTrace } }
    : null;
  try {
    return await db.scoutThread.update({
      where: { id: thread.id, userId: thread.userId, organizationId: thread.organizationId, lastMessageAt: thread.lastMessageAt },
      data: {
        ...contextState,
        lastMessageAt: new Date(now + 1),
        messages: {
          deleteMany: { id: { in: revision.remove.map((row) => row.id) } },
          ...(retryQuestionUpdate ? { update: retryQuestionUpdate } : {}),
          create,
        },
      },
      include: { messages: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
    });
  } catch (error) {
    if (error?.code === 'P2025') {
      throw new ScoutThreadError(409, 'THREAD_CHANGED', 'This chat changed. Reopen it and try again.');
    }
    throw error;
  }
}

/** Delete a turn (its question and every later row) in one guarded write. */
export async function removeTurnMessages(db, { thread, revision, contextState = {} }) {
  const now = Math.max(Date.now(), new Date(thread.lastMessageAt).getTime() + 1);
  try {
    return await db.scoutThread.update({
      where: { id: thread.id, userId: thread.userId, organizationId: thread.organizationId, lastMessageAt: thread.lastMessageAt },
      data: {
        ...contextState,
        lastMessageAt: new Date(now),
        messages: { deleteMany: { id: { in: revision.remove.map((row) => row.id) } } },
      },
      include: { messages: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
    });
  } catch (error) {
    if (error?.code === 'P2025') {
      throw new ScoutThreadError(409, 'THREAD_CHANGED', 'This chat changed. Reopen it and try again.');
    }
    throw error;
  }
}
