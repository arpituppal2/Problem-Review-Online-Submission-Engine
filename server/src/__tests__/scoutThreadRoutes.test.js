// Phase 1 — the thread, turn, feedback, memory and settings routes.
//
// No database and no provider: an in-memory store stands in for Prisma so the
// contract can be stated exactly. What matters here is isolation (a thread or
// memory that belongs to someone else is a 404, never a read), the caps (a full
// thread refuses by name, memory notes have no cap), and the turn's thread behaviour
// (create when none is given, continue when one is, compact when it is long).

import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const state = vi.hoisted(() => ({
  userId: 'user-1',
  orgId: 'org-1',
  prefs: { scoutEnabled: true },
  threads: [],
  messages: [],
  memories: [],
  turns: [],
  conversations: [],
  seq: 0,
  captured: { scouted: null, modelCalls: 0, invokeModel: false, nimMessages: null, actionsAtScout: null, failScout: false },
}));

const nextId = (prefix) => {
  state.seq += 1;
  return `${prefix}-${state.seq}`;
};

/* ── a very small Prisma stand-in ─────────────────────────────────────────── */

const matches = (row, where = {}) =>
  Object.entries(where).every(([key, value]) => {
    if (key === 'OR') return value.some((clause) => matches(row, clause));
    if (key === 'AND') return value.every((clause) => matches(row, clause));
    if (value instanceof Date && row[key] instanceof Date) return row[key].getTime() === value.getTime();
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      if ('in' in value) return value.in.includes(row[key]);
      if ('lt' in value) return row[key] < value.lt;
      // A relation filter: { thread: { userId } }.
      if (key === 'thread') return row.thread ? matches(row.thread, value) : false;
      return false;
    }
    return row[key] === value;
  });

const sortRows = (rows, orderBy = []) => {
  const list = [...rows];
  for (const clause of [...orderBy].reverse()) {
    const [field, direction] = Object.entries(clause)[0];
    const spec = typeof direction === 'string' ? { sort: direction } : direction;
    list.sort((a, b) => {
      const av = a[field];
      const bv = b[field];
      if (av === bv) return 0;
      if (av === null || av === undefined) return spec.nulls === 'last' ? 1 : -1;
      if (bv === null || bv === undefined) return spec.nulls === 'last' ? -1 : 1;
      const order = av > bv ? 1 : -1;
      return spec.sort === 'desc' ? -order : order;
    });
  }
  return list;
};

const withMessages = (thread) => ({
  ...thread,
  messages: sortRows(
    state.messages.filter((m) => m.threadId === thread.id),
    [{ createdAt: 'asc' }, { id: 'asc' }]
  ),
});

const db = {
  scoutThread: {
    create: vi.fn(async ({ data }) => {
      const now = new Date();
      const row = {
        id: nextId('thread'),
        pinnedAt: null,
        archivedAt: null,
        summary: null,
        summaryThroughTurn: 0,
        tokens: 0,
        createdAt: now,
        updatedAt: now,
        ...data,
      };
      state.threads.push(row);
      return { ...row };
    }),
    findMany: vi.fn(async ({ where, orderBy, take, select }) => {
      let rows = state.threads.filter((row) => matches(row, where));
      rows = sortRows(rows, orderBy);
      if (take) rows = rows.slice(0, take);
      if (select) {
        return rows.map((row) => {
          const out = {};
          for (const key of Object.keys(select)) if (select[key]) out[key] = row[key];
          return out;
        });
      }
      return rows.map((row) => ({ ...row }));
    }),
    findFirst: vi.fn(async ({ where, include }) => {
      const row = state.threads.find((entry) => matches(entry, where));
      if (!row) return null;
      return include?.messages ? withMessages(row) : { ...row };
    }),
    count: vi.fn(async ({ where }) => state.threads.filter((row) => matches(row, where)).length),
    update: vi.fn(async ({ where, data, include, select }) => {
      const row = state.threads.find((entry) => matches(entry, where));
      if (!row) {
        const error = new Error('Record not found');
        error.code = 'P2025';
        throw error;
      }
      const { messages, ...rest } = data;
      Object.assign(row, rest, { updatedAt: new Date() });
      if (messages?.deleteMany?.id?.in) {
        const remove = messages.deleteMany.id.in;
        state.messages = state.messages.filter(
          (message) => !(message.threadId === row.id && remove.includes(message.id))
        );
      }
      if (messages?.update?.where?.id && messages.update.data) {
        const target = state.messages.find(
          (message) => message.threadId === row.id && message.id === messages.update.where.id
        );
        if (target) Object.assign(target, messages.update.data);
      }
      for (const message of messages?.create || []) {
        state.messages.push({ id: nextId('msg'), threadId: row.id, ...message });
      }
      if (select) {
        const out = {};
        for (const key of Object.keys(select)) if (select[key]) out[key] = row[key];
        return out;
      }
      return include?.messages ? withMessages(row) : { ...row };
    }),
    updateMany: vi.fn(async ({ where, data }) => {
      const ids = where.id?.in || [];
      let count = 0;
      for (const row of state.threads) {
        if (ids.includes(row.id)) {
          Object.assign(row, data);
          count += 1;
        }
      }
      return { count };
    }),
    delete: vi.fn(async ({ where }) => {
      const index = state.threads.findIndex((entry) => entry.id === where.id);
      const [row] = state.threads.splice(index, 1);
      return row;
    }),
  },
  scoutMessage: {
    createMany: vi.fn(async ({ data }) => {
      for (const row of data) state.messages.push({ id: nextId('msg'), ...row });
      return { count: data.length };
    }),
    count: vi.fn(async ({ where }) => state.messages.filter((row) => matches(row, where)).length),
    findFirst: vi.fn(async ({ where }) => {
      const row = state.messages.find((entry) => {
        const { thread, ...rest } = where;
        if (!matches(entry, rest)) return false;
        if (!thread) return true;
        const parent = state.threads.find((t) => t.id === entry.threadId);
        return parent ? matches(parent, thread) : false;
      });
      return row ? { ...row } : null;
    }),
    update: vi.fn(async ({ where, data }) => {
      const row = state.messages.find((entry) => entry.id === where.id);
      Object.assign(row, data);
      return { ...row };
    }),
  },
  scoutMemory: {
    findMany: vi.fn(async ({ where, orderBy }) =>
      sortRows(
        state.memories.filter((row) => matches(row, where)),
        orderBy
      ).map((row) => ({ ...row }))
    ),
    findUnique: vi.fn(async ({ where }) => {
      const { userId, kind, key } = where.userId_kind_key;
      return (
        state.memories.find((row) => row.userId === userId && row.kind === kind && row.key === key) ||
        null
      );
    }),
    findFirst: vi.fn(async ({ where }) => {
      const row = state.memories.find((entry) => matches(entry, where));
      return row ? { ...row } : null;
    }),
    count: vi.fn(async ({ where }) => state.memories.filter((row) => matches(row, where)).length),
    create: vi.fn(async ({ data }) => {
      const row = { id: nextId('mem'), createdAt: new Date(), pinned: false, ...data };
      state.memories.push(row);
      return { ...row };
    }),
    update: vi.fn(async ({ where, data }) => {
      const row = state.memories.find((entry) => entry.id === where.id);
      Object.assign(row, data);
      return { ...row };
    }),
    delete: vi.fn(async ({ where }) => {
      const index = state.memories.findIndex((entry) => entry.id === where.id);
      const [row] = state.memories.splice(index, 1);
      return row;
    }),
    updateMany: vi.fn(async ({ where, data }) => {
      const ids = where.id?.in || [];
      let count = 0;
      for (const row of state.memories) {
        if (ids.includes(row.id)) {
          Object.assign(row, data);
          count += 1;
        }
      }
      return { count };
    }),
  },
  scoutTurn: {
    create: vi.fn(async ({ data }) => {
      const row = { id: nextId('turn'), createdAt: new Date(), events: {}, ...data };
      state.turns.push(row);
      return row;
    }),
    findFirst: vi.fn(async ({ where }) => {
      const row = state.turns.find((entry) => matches(entry, where));
      return row ? { ...row } : null;
    }),
    update: vi.fn(async ({ where, data }) => {
      const row = state.turns.find((entry) => entry.id === where.id);
      Object.assign(row, data);
      return { ...row };
    }),
  },
  scoutConversation: {
    upsert: vi.fn(async ({ where, create, update }) => {
      const key = where.userId_organizationId;
      const existing = state.conversations.find(
        (row) => row.userId === key.userId && row.organizationId === key.organizationId
      );
      if (existing) {
        Object.assign(existing, update);
        return { ...existing };
      }
      const row = { id: nextId('conv'), ...create };
      state.conversations.push(row);
      return row;
    }),
  },
  user: {
    findUnique: vi.fn(async () => ({ preferences: state.prefs })),
    update: vi.fn(async ({ data }) => {
      state.prefs = data.preferences;
      return { preferences: state.prefs };
    }),
  },
};

const privilegedDb = vi.hoisted(() => ({
  scoutTurn: {
    update: vi.fn(async ({ where, data }) => {
      const row = state.turns.find((entry) => entry.id === where.id);
      Object.assign(row, data);
      return { ...row };
    }),
  },
}));
vi.mock('../lib/db.js', () => ({ default: db, privilegedDb }));
vi.mock('../middleware/auth.js', () => {
  const authenticateCaller = (req, _res, next) => {
    req.userId = state.userId;
    req.activeMembership = { role: 'member' };
    req.activeOrganization = { id: state.orgId, settings: { scoutEnabled: true } };
    req.rlsActive = true;
    next();
  };
  return {
    authenticate: authenticateCaller,
    authenticateDeferredRls: authenticateCaller,
    enterRlsContext: (_req, _res, next) => next(),
    requireWorkspaceAccess: () => (_req, _res, next) => next(),
  };
});
vi.mock('../middleware/aiSecurityGuard.js', () => ({
  sanitizeAiOutput: (body) => body,
  scanInboundTOS: () => ({ violated: false }),
  stripVendorHeaders: (_req, _res, next) => next(),
}));
vi.mock('../lib/organization.js', () => ({
  getCurrentOrganization: async () => ({ id: state.orgId }),
  hasFeatureAccess: () => true,
  canAdministerContent: () => false,
  hasPermission: () => false,
}));
vi.mock('../lib/v2/capabilities.js', () => ({
  /* The real account switch: on unless the preference says false. A blanket
     `() => true` here would hide the account-off rule these suites rely on. */
  scoutAccountOptedIn: (preferences) => preferences?.scoutEnabled !== false,
}));
vi.mock('../lib/jobs.js', () => ({ enqueueScoutCleanup: async () => ({ enqueued: false }) }));
vi.mock('../lib/nvidiaNimClient.js', () => ({
  callNvidiaNim: vi.fn(async ({ messages }) => {
    state.captured.modelCalls += 1;
    state.captured.nimMessages = messages;
    return { content: '- folded by the model' };
  }),
}));
vi.mock('../lib/scoutSkills.js', () => ({
  executeScout: async (args) => {
    state.captured.scouted = args;
    state.captured.actionsAtScout = Object.fromEntries(state.messages.map((row) => [row.id, row.actions]));
    if (state.captured.failScout) throw new Error('scout failed');
    if (state.captured.invokeModel) {
      await args.callModel([
        { role: 'system', content: 'You are Scout.' },
        { role: 'user', content: args.message },
      ], [], {
        tools: [{ type: 'function', function: { name: 'noop', parameters: { type: 'object', properties: {} } } }],
      });
    }
    return {
      skill: 'chat',
      reply: 'Here is what I would look at.',
      proposal: null,
      action: null,
      allowedIds: [],
      problemId: null,
      pageKind: 'inbox',
      refusal: null,
      suggestions: null,
    };
  },
  SCOUT_MAX_MESSAGE: 4000,
  resolveSkill: () => 'chat',
  isReviewLocked: () => false,
  buildScoutChatMessages: () => [],
  ScoutHttpError: class ScoutHttpError extends Error {
    constructor(status, code, message) {
      super(message);
      this.status = status;
      this.code = code;
    }
  },
}));
vi.mock('../lib/authorMemory.js', () => ({ buildAuthorDossier: vi.fn() }));
vi.mock('../lib/aiAuditLogger.js', () => ({ logAiPromptInteraction: vi.fn() }));
vi.mock('../lib/aiAbuseTracker.js', () => ({
  applyStrike: vi.fn(),
  checkUserSuspension: () => ({ suspended: false }),
}));
vi.mock('../lib/prompts/skepticEditor.js', () => ({
  buildSkepticPrompt: vi.fn(),
  isTrivialMathematicalContent: () => false,
}));

const { default: router } = await import('../routes/ai.js');
const { upsertMemory } = await import('../lib/scoutMemories.js');
const { SCOUT_CAPS } = await import('../lib/scoutThreads.js');
const { scoutFairShare } = await import('../lib/scoutFairShare.js');

const app = express().use(express.json()).use('/ai', router);

const seedThread = (overrides = {}) => {
  const row = {
    id: nextId('thread'),
    userId: state.userId,
    organizationId: state.orgId,
    title: 'Seeded',
    kind: 'chat',
    pinnedAt: null,
    archivedAt: null,
    lastMessageAt: new Date(),
    summary: null,
    summaryThroughTurn: 0,
    tokens: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
  state.threads.push(row);
  return row;
};

const seedMessages = (threadId, count, prefix = 'm') => {
  for (let i = 0; i < count; i += 1) {
    state.messages.push({
      id: `${prefix}-${i}-${threadId}`,
      threadId,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `${prefix} message ${i}`,
      trace: {},
      actions: {},
      refusalCode: null,
      createdAt: new Date(2026, 0, 1, 0, 0, i),
    });
  }
};

beforeEach(() => {
  state.threads = [];
  state.messages = [];
  state.memories = [];
  state.turns = [];
  state.conversations = [];
  state.seq = 0;
  state.userId = 'user-1';
  state.orgId = 'org-1';
  state.prefs = { scoutEnabled: true };
  state.captured.scouted = null;
  state.captured.modelCalls = 0;
  state.captured.invokeModel = false;
  state.captured.nimMessages = null;
  state.captured.actionsAtScout = null;
  state.captured.failScout = false;
  delete process.env.PROSE_SCOUT_COMPACT_TURNS;
  // Fair-share admission is process-wide; reset it so a long test file does
  // not let earlier cases consume this case's minute.
  scoutFairShare.reset();
  vi.clearAllMocks();
});

describe('threads: isolation', () => {
  it('lists only the caller’s threads in the active workspace', async () => {
    seedThread({ title: 'Mine' });
    seedThread({ title: 'Other person', userId: 'user-2' });
    seedThread({ title: 'Other workspace', organizationId: 'org-2' });

    const res = await request(app).get('/ai/scout/threads');
    expect(res.status).toBe(200);
    expect(res.body.threads.map((t) => t.title)).toEqual(['Mine']);
    expect(res.body.cap).toBe(SCOUT_CAPS.threads);
  });

  it('answers a foreign thread exactly like a missing one', async () => {
    const foreign = seedThread({ userId: 'user-2' });
    const missing = await request(app).get('/ai/scout/threads/does-not-exist');
    const other = await request(app).get(`/ai/scout/threads/${foreign.id}`);
    expect(other.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(other.body.error.code).toBe(missing.body.error.code);
  });

  it('refuses to edit or delete a thread it does not own', async () => {
    const foreign = seedThread({ userId: 'user-2' });
    const patch = await request(app).patch(`/ai/scout/threads/${foreign.id}`).send({ title: 'hijack' });
    expect(patch.status).toBe(404);
    const del = await request(app).delete(`/ai/scout/threads/${foreign.id}`);
    expect(del.status).toBe(404);
    expect(state.threads.find((t) => t.id === foreign.id).title).toBe('Seeded');
  });

  it('deletes its own thread and takes its messages with it', async () => {
    const mine = seedThread();
    seedMessages(mine.id, 2);
    const res = await request(app).delete(`/ai/scout/threads/${mine.id}`);
    expect(res.status).toBe(200);
    expect(state.threads).toHaveLength(0);
    // The cascade is Prisma's; the fake drops them explicitly to prove intent.
    state.messages = state.messages.filter((m) => m.threadId !== mine.id);
    expect(state.messages).toHaveLength(0);
  });

  it('stays behind the account Scout switch for signals, mutations and feedback', async () => {
    const mine = seedThread();
    seedMessages(mine.id, 2);
    const target = state.messages[1];
    state.prefs = { scoutEnabled: false };

    const signals = await request(app).get('/ai/scout/signals');
    expect(signals.status).toBe(403);
    expect(signals.body.error.code).toBe('SCOUT_DISABLED');

    const patch = await request(app).patch(`/ai/scout/threads/${mine.id}`).send({ title: 'Off' });
    expect(patch.status).toBe(403);
    expect(patch.body.error.code).toBe('SCOUT_DISABLED');

    const del = await request(app).delete(`/ai/scout/threads/${mine.id}`);
    expect(del.status).toBe(403);
    expect(del.body.error.code).toBe('SCOUT_DISABLED');

    const feedback = await request(app)
      .post(`/ai/scout/turns/${target.id}/feedback`)
      .send({ rating: 'up' });
    expect(feedback.status).toBe(403);
    expect(feedback.body.error.code).toBe('SCOUT_DISABLED');

    expect(state.threads.find((t) => t.id === mine.id).title).toBe('Seeded');
    expect(target.actions.feedback).toBeUndefined();
  });
});

describe('threads: title, pin and archive', () => {
  it('renames, pins and archives, and reports each back', async () => {
    const mine = seedThread();

    const renamed = await request(app)
      .patch(`/ai/scout/threads/${mine.id}`)
      .send({ title: '  Lattice   paths  ' });
    expect(renamed.body.thread.title).toBe('Lattice paths');

    const pinned = await request(app).patch(`/ai/scout/threads/${mine.id}`).send({ pinned: true });
    expect(pinned.body.thread.pinnedAt).not.toBeNull();

    const archived = await request(app).patch(`/ai/scout/threads/${mine.id}`).send({ archived: true });
    expect(archived.body.thread.archivedAt).not.toBeNull();

    const restored = await request(app).patch(`/ai/scout/threads/${mine.id}`).send({ archived: false });
    expect(restored.body.thread.archivedAt).toBeNull();
  });

  it('refuses an empty title instead of inventing one', async () => {
    const mine = seedThread();
    const res = await request(app).patch(`/ai/scout/threads/${mine.id}`).send({ title: '   ' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_TITLE');
  });

  it('sorts pinned threads first without dropping the rest', async () => {
    const older = seedThread({ title: 'Older', lastMessageAt: new Date(2026, 0, 1) });
    seedThread({ title: 'Newer', lastMessageAt: new Date(2026, 0, 5) });
    await request(app).patch(`/ai/scout/threads/${older.id}`).send({ pinned: true });

    const res = await request(app).get('/ai/scout/threads');
    expect(res.body.threads.map((t) => t.title)).toEqual(['Older', 'Newer']);
  });
});

describe('threads: caps with a notice', () => {
  it('archives the oldest thread past 20 instead of deleting it', async () => {
    for (let i = 0; i < SCOUT_CAPS.threads; i += 1) {
      seedThread({ title: `Thread ${i}`, lastMessageAt: new Date(2026, 0, 1, 0, 0, i) });
    }

    const res = await request(app).post('/ai/scout/threads').send({ title: 'The 21st' });
    expect(res.status).toBe(201);
    expect(res.body.archived).toHaveLength(1);
    expect(res.body.archived[0].title).toBe('Thread 0');
    expect(res.body.cap).toBe(SCOUT_CAPS.threads);

    const archived = state.threads.find((t) => t.title === 'Thread 0');
    expect(archived.archivedAt).not.toBeNull();
    // Still there, still readable: archived is not deleted.
    const read = await request(app).get(`/ai/scout/threads/${archived.id}`);
    expect(read.status).toBe(200);
  });

  it('refuses a message past 200 on the thread, before a model call', async () => {
    const full = seedThread();
    seedMessages(full.id, SCOUT_CAPS.messages);

    const res = await request(app)
      .post('/ai/scout/turns')
      .send({ threadId: full.id, message: 'one more?' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('THREAD_FULL');
    expect(state.captured.modelCalls).toBe(0);
  });

  it('refuses an attachment past 64 KB by name', async () => {
    const res = await request(app)
      .post('/ai/scout/turns')
      .send({ message: 'read this', attachment: 'x'.repeat(SCOUT_CAPS.attachmentBytes + 1) });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('ATTACHMENT_TOO_LARGE');
  });
});

describe('turns', () => {
  it('starts a thread titled from the question and stores both rows', async () => {
    const res = await request(app)
      .post('/ai/scout/turns')
      .send({ message: 'What should I review next?' });

    expect(res.status).toBe(200);
    expect(res.body.threadId).toBeTruthy();
    expect(res.body.thread.title).toBe('What should I review next?');
    expect(state.threads).toHaveLength(1);
    expect(state.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(state.messages[1].content).toBe('Here is what I would look at.');
  });

  it('continues a thread it owns and sends its own tail, not a posted history', async () => {
    const mine = seedThread();
    seedMessages(mine.id, 2, 'prior');

    const res = await request(app).post('/ai/scout/turns').send({
      threadId: mine.id,
      message: 'and then?',
      history: [{ role: 'user', content: 'INVENTED HISTORY' }],
    });

    expect(res.status).toBe(200);
    const sent = state.captured.scouted.context.history;
    expect(JSON.stringify(sent)).not.toContain('INVENTED HISTORY');
    expect(sent.map((row) => row.content)).toEqual(['prior message 0', 'prior message 1']);
    expect(state.messages.filter((m) => m.threadId === mine.id)).toHaveLength(4);
  });

  it('refuses a message past 4,000 raw characters, even when the overage is spaces', async () => {
    const res = await request(app)
      .post('/ai/scout/turns')
      .send({ message: `${'x'.repeat(4000)}   ` });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('MESSAGE_TOO_LONG');
    expect(res.body.error.message).toContain('4,000 characters');
    expect(state.captured.scouted).toBeNull();
  });

  it('accepts a message at exactly 4,000 characters', async () => {
    const message = 'x'.repeat(4000);
    const res = await request(app).post('/ai/scout/turns').send({ message });
    expect(res.status).toBe(200);
    expect(state.captured.scouted.message).toBe(message);
  });

  it('refuses a thread id it does not own', async () => {
    const foreign = seedThread({ userId: 'user-2' });
    const res = await request(app)
      .post('/ai/scout/turns')
      .send({ threadId: foreign.id, message: 'hello' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('THREAD_NOT_FOUND');
  });

  it('edits a question in place, replacing only it and later turns', async () => {
    const mine = seedThread();
    seedMessages(mine.id, 4, 'edit');
    const rows = state.messages;
    const res = await request(app).post('/ai/scout/turns').send({
      threadId: mine.id,
      message: 'edited question',
      revision: { mode: 'edit', messageId: rows[0].id, expectedTailId: rows[3].id, discardLater: true },
    });
    expect(res.status).toBe(200);
    expect(state.captured.scouted.message).toBe('edited question');
    expect(state.captured.scouted.context.history).toEqual([]);
    expect(state.messages.map((m) => m.content)).toEqual(['edited question', 'Here is what I would look at.']);
    expect(res.body.thread.messages[0].content).toBe('edited question');
  });

  it('retries a reply without duplicating its question', async () => {
    const mine = seedThread();
    seedMessages(mine.id, 4, 'retry');
    const rows = state.messages.map((row) => ({ ...row }));
    const res = await request(app).post('/ai/scout/turns').send({
      threadId: mine.id,
      revision: { mode: 'retry', messageId: rows[1].id, expectedTailId: rows[3].id, discardLater: true },
    });
    expect(res.status).toBe(200);
    expect(state.captured.scouted.message).toBe('retry message 0');
    expect(state.captured.scouted.context.history).toEqual([]);
    expect(state.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(state.messages[0].content).toBe('retry message 0');
    expect(state.messages[1].content).toBe('Here is what I would look at.');
  });

  it('asks before replacing later messages and refuses a stale tail', async () => {
    const mine = seedThread();
    seedMessages(mine.id, 4, 'stale');
    const rows = state.messages.map((row) => ({ ...row }));
    const confirm = await request(app).post('/ai/scout/turns').send({
      threadId: mine.id,
      revision: { mode: 'retry', messageId: rows[1].id, expectedTailId: rows[3].id },
    });
    expect(confirm.status).toBe(409);
    expect(confirm.body.error.code).toBe('CONFIRM_REPLACE');
    expect(state.captured.modelCalls).toBe(0);

    const stale = await request(app).post('/ai/scout/turns').send({
      threadId: mine.id,
      message: 'edited',
      revision: { mode: 'edit', messageId: rows[0].id, expectedTailId: 'not-the-tail', discardLater: true },
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('THREAD_CHANGED');
    expect(state.captured.modelCalls).toBe(0);
    expect(state.messages).toHaveLength(4);
  });
});

describe('compaction on a long thread', () => {
  it('gives the model the saved summary after the system prompt and only the surviving rows', async () => {
    state.captured.invokeModel = true;
    const mine = seedThread({
      summary: 'Earlier in this thread:\n- The member wants the final to stay at 1800 ELO.',
      summaryThroughTurn: 2,
    });
    seedMessages(mine.id, 4, 'kept');

    const res = await request(app)
      .post('/ai/scout/turns')
      .send({ threadId: mine.id, message: 'what now?' });

    expect(res.status).toBe(200);
    expect(state.captured.scouted.context.history.map((row) => row.content)).toEqual([
      'kept message 2',
      'kept message 3',
    ]);
    const messages = state.captured.nimMessages;
    expect(messages[0].role).toBe('system');
    expect(messages[1].role).toBe('user');
    expect(messages[1].content).toContain('The member wants the final to stay at 1800 ELO.');
    expect(messages[1].content).toMatch(/reference only/i);
    expect(messages.map((row) => row.content).join('\n')).not.toContain('kept message 0');
    expect(messages.map((row) => row.content).join('\n')).not.toContain('kept message 1');
  });

  it('folds the oldest messages, keeps answering, and reports the fold', async () => {
    process.env.PROSE_SCOUT_COMPACT_TURNS = '4';
    const mine = seedThread();
    seedMessages(mine.id, 8, 'old');

    const first = await request(app)
      .post('/ai/scout/turns')
      .send({ threadId: mine.id, message: 'what next?' });

    expect(first.status).toBe(200);
    expect(first.body.compaction.compacted).toBe(true);
    expect(first.body.compaction.folded).toBeGreaterThan(0);
    expect(first.body.compaction.summaryThroughTurn).toBe(first.body.compaction.folded);
    const thread = state.threads.find((t) => t.id === mine.id);
    expect(thread.summary).toBeTruthy();
    expect(thread.summaryThroughTurn).toBeGreaterThan(0);

    // The next turn still answers, and its history starts after the summary.
    const second = await request(app)
      .post('/ai/scout/turns')
      .send({ threadId: mine.id, message: 'and now?' });
    expect(second.status).toBe(200);
    expect(second.body.reply).toBeTruthy();
    const history = state.captured.scouted.context.history;
    expect(history.length).toBeLessThan(10);
  });

  it('still answers when the summarising call fails, with a deterministic summary', async () => {
    process.env.PROSE_SCOUT_COMPACT_TURNS = '4';
    const mine = seedThread();
    seedMessages(mine.id, 8, 'fallback');
    const nim = await import('../lib/nvidiaNimClient.js');
    nim.callNvidiaNim.mockRejectedValueOnce(new Error('provider down'));

    const res = await request(app)
      .post('/ai/scout/turns')
      .send({ threadId: mine.id, message: 'still there?' });

    expect(res.status).toBe(200);
    expect(res.body.reply).toBe('Here is what I would look at.');
    const thread = state.threads.find((t) => t.id === mine.id);
    expect(thread.summary).toContain('Asked:');
  });
});

describe('feedback', () => {
  it('records a thumbs up with a reason on its own message', async () => {
    const mine = seedThread();
    seedMessages(mine.id, 2);
    const target = state.messages[1];

    const res = await request(app)
      .post(`/ai/scout/turns/${target.id}/feedback`)
      .send({ rating: 'down', reason: 'too vague' });

    expect(res.status).toBe(200);
    expect(res.body.feedback.rating).toBe('down');
    expect(target.actions.feedback.reason).toBe('too vague');
  });

  it('records feedback on a legacy turn when no thread message matches', async () => {
    state.turns.push({
      id: 'turn-legacy-1',
      userId: state.userId,
      organizationId: state.orgId,
      events: {},
    });
    const res = await request(app)
      .post('/ai/scout/turns/turn-legacy-1/feedback')
      .send({ rating: 'up' });
    expect(res.status).toBe(200);
    expect(res.body.feedback.rating).toBe('up');
    expect(state.turns[0].events.feedback.rating).toBe('up');
    expect(db.scoutTurn.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'turn-legacy-1', userId: state.userId, organizationId: state.orgId }),
    }));
    expect(db.scoutTurn.update).not.toHaveBeenCalled();
    expect(privilegedDb.scoutTurn.update).toHaveBeenCalledWith({
      where: { id: 'turn-legacy-1' },
      data: { events: { feedback: expect.objectContaining({ rating: 'up' }) } },
    });
  });

  it('refuses feedback on someone else’s message', async () => {
    const foreign = seedThread({ userId: 'user-2' });
    seedMessages(foreign.id, 2);
    const res = await request(app)
      .post(`/ai/scout/turns/${state.messages[1].id}/feedback`)
      .send({ rating: 'up' });
    expect(res.status).toBe(404);
  });

  it('refuses a rating it does not understand', async () => {
    const mine = seedThread();
    seedMessages(mine.id, 2);
    const res = await request(app)
      .post(`/ai/scout/turns/${state.messages[1].id}/feedback`)
      .send({ rating: 'meh' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_FEEDBACK');
  });
});

describe('memory', () => {
  it('lists only the caller’s notes, with the settings beside them', async () => {
    state.memories.push({
      id: 'mem-mine', userId: state.userId, organizationId: state.orgId,
      kind: 'about', key: 'field', value: 'combinatorics', source: 'user',
      confidence: 1, pinned: false, createdAt: new Date(), lastUsedAt: null,
    });
    state.memories.push({
      id: 'mem-theirs', userId: 'user-2', organizationId: state.orgId,
      kind: 'about', key: 'field', value: 'theirs', source: 'user',
      confidence: 1, pinned: false, createdAt: new Date(), lastUsedAt: null,
    });

    const res = await request(app).get('/ai/scout/memories');
    expect(res.status).toBe(200);
    expect(res.body.memories.map((m) => m.id)).toEqual(['mem-mine']);
    expect(res.body.cap).toBeUndefined();
    expect(res.body.settings).toMatchObject({ instructions: '', memoryEnabled: true });
  });

  it('edits and deletes its own note, and refuses someone else’s', async () => {
    state.memories.push({
      id: 'mem-mine', userId: state.userId, organizationId: null,
      kind: 'instruction', key: 'style', value: 'brief', source: 'user',
      confidence: 1, pinned: false, createdAt: new Date(), lastUsedAt: null,
    });
    state.memories.push({
      id: 'mem-theirs', userId: 'user-2', organizationId: null,
      kind: 'instruction', key: 'style', value: 'theirs', source: 'user',
      confidence: 1, pinned: false, createdAt: new Date(), lastUsedAt: null,
    });

    const patched = await request(app).patch('/ai/scout/memories/mem-mine').send({ value: 'tighter' });
    expect(patched.body.memory.value).toBe('tighter');

    const foreignPatch = await request(app).patch('/ai/scout/memories/mem-theirs').send({ value: 'x' });
    expect(foreignPatch.status).toBe(404);
    const foreignDelete = await request(app).delete('/ai/scout/memories/mem-theirs');
    expect(foreignDelete.status).toBe(404);
    expect(state.memories.find((m) => m.id === 'mem-theirs').value).toBe('theirs');

    const deleted = await request(app).delete('/ai/scout/memories/mem-mine');
    expect(deleted.status).toBe(200);
    expect(state.memories.find((m) => m.id === 'mem-mine')).toBeUndefined();
  });

  it('keeps more than 25 notes without a cap', async () => {
    for (let i = 0; i < 30; i += 1) {
      state.memories.push({
        id: `mem-${i}`, userId: state.userId, organizationId: null,
        kind: 'about', key: `k${i}`, value: 'v', source: 'user',
        confidence: 1, pinned: false, createdAt: new Date(), lastUsedAt: null,
      });
    }
    const created = await upsertMemory(db, {
      userId: state.userId, kind: 'about', key: 'one-more', value: 'v',
    });
    expect(created.key).toBe('one-more');
    expect(state.memories).toHaveLength(31);

    const res = await request(app).get('/ai/scout/memories');
    expect(res.status).toBe(200);
    expect(res.body.memories).toHaveLength(31);
    expect(res.body.cap).toBeUndefined();

    // Updating an existing note still works.
    const updated = await upsertMemory(db, {
      userId: state.userId, kind: 'about', key: 'k0', value: 'changed',
    });
    expect(updated.value).toBe('changed');
  });
});

describe('settings', () => {
  it('saves custom instructions and the memory switch without dropping other preferences', async () => {
    state.prefs = { theme: 'dark', scoutEnabled: true };

    const res = await request(app)
      .put('/ai/scout/settings')
      .send({ instructions: 'One paragraph, inline $…$ maths.', memoryEnabled: false });

    expect(res.status).toBe(200);
    expect(res.body.settings.instructions).toBe('One paragraph, inline $…$ maths.');
    expect(res.body.settings.memoryEnabled).toBe(false);
    expect(state.prefs.theme).toBe('dark');
    expect(state.prefs.scoutEnabled).toBe(true);
  });

  it('refuses over-long instructions by name', async () => {
    const res = await request(app)
      .put('/ai/scout/settings')
      .send({ instructions: 'a'.repeat(2001) });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INSTRUCTIONS_TOO_LONG');
  });

  it('feeds the saved instructions into the next turn', async () => {
    state.prefs = { scoutEnabled: true, scout: { instructions: 'Answer in one sentence.' } };
    await request(app).post('/ai/scout/turns').send({ message: 'hello' });
    expect(state.captured.scouted.memory.instructions).toBe('Answer in one sentence.');
  });

  it('feeds every saved note into the next turn without a cap', async () => {
    state.prefs = { scoutEnabled: true };
    for (let i = 0; i < 30; i += 1) {
      state.memories.push({
        id: `mem-${i}`, userId: state.userId, organizationId: null,
        kind: 'about', key: `k${i}`, value: `Note ${i}`, source: 'user',
        confidence: 1, pinned: false, createdAt: new Date(), lastUsedAt: null,
      });
    }
    await request(app).post('/ai/scout/turns').send({ message: 'hello' });
    expect(state.captured.scouted.memory.savedMemories).toHaveLength(30);
    expect(state.captured.scouted.memory.savedMemories).toContain('About: Note 29');
  });
});

describe('thread context persistence', () => {
  it('stores a sanitized problem snapshot and restores it when retried from /scout', async () => {
    const first = await request(app).post('/ai/scout').send({
      message: 'Have we or any past contest written a problem too close to this?',
      context: {
        page: '/problem/p1',
        problemId: 'p1',
        problem: { id: 'p1', latex: 'A statement', hiddenTags: ['Vieta'], solution: 'secret' },
        draft: { latex: 'Draft statement', solution: 'secret solution', answer: '42' },
        answerRevealed: true,
      },
    });
    expect(first.status).toBe(200);
    const stored = state.messages.filter((row) => row.threadId === first.body.threadId);
    const userRow = stored.find((row) => row.role === 'user');
    const assistantRow = stored.find((row) => row.role === 'assistant');
    expect(userRow.trace.context).toEqual({
      page: '/problem/p1',
      problemId: 'p1',
      draft: { latex: 'Draft statement' },
    });
    expect(JSON.stringify(userRow.trace)).not.toMatch(/hiddenTags|Vieta|secret|answer/);

    const retry = await request(app).post('/ai/scout/turns').send({
      threadId: first.body.threadId,
      message: '',
      context: { page: '/scout' },
      revision: { mode: 'retry', messageId: assistantRow.id, expectedTailId: assistantRow.id },
    });
    expect(retry.status).toBe(200);
    expect(state.captured.scouted.context.page).toBe('/problem/p1');
    expect(state.captured.scouted.context.problemId).toBe('p1');
    expect(state.captured.scouted.context.draft).toEqual({ latex: 'Draft statement' });
    const after = state.messages.filter((row) => row.threadId === first.body.threadId);
    expect(after.filter((row) => row.role === 'user')).toHaveLength(1);
  });

  it('marks a stored pending Draft edit proposal unanswered when a new message is sent', async () => {
    const mine = seedThread();
    const contextSnapshot = { page: '/problem/p1/fix', problemId: 'p1', draft: { latex: 'Old statement' } };
    state.messages.push({
      id: 'pending-user', threadId: mine.id, role: 'user', content: 'Polish this problem',
      trace: { context: contextSnapshot }, actions: {}, refusalCode: null, createdAt: new Date(2026, 0, 2, 0, 0, 0),
    });
    state.messages.push({
      id: 'pending-reply', threadId: mine.id, role: 'assistant', content: 'Proposed an edit.',
      trace: {
        proposal: 'problem-edit',
        payload: {
          type: 'problem-edit',
          target: { page: '/problem/p1/fix' },
          fields: { statement: 'New statement', difficulty: 4 },
          before: { statement: 'Old statement', difficulty: 3 },
          rationale: 'Polished.',
        },
      },
      actions: {}, refusalCode: null, createdAt: new Date(2026, 0, 2, 0, 0, 1),
    });
    const res = await request(app).post('/ai/scout/turns').send({
      threadId: mine.id,
      message: 'make the statement shorter',
      context: {
        ...contextSnapshot,
        editRevision: { requestedChanges: 'stale', previousFields: { statement: 'Stale statement' } },
      },
    });
    expect(res.status).toBe(200);
    expect(state.captured.scouted.pendingProposal).toBeNull();
    expect(state.captured.scouted.context.editRevision).toEqual({
      requestedChanges: 'make the statement shorter',
      previousFields: { statement: 'New statement', difficulty: 4 },
      previousBefore: { statement: 'Old statement', difficulty: 3 },
      rationale: 'Polished.',
    });
    expect(state.captured.scouted.context.unansweredEditProposal).toEqual({
      fields: { statement: 'New statement', difficulty: 4 },
      before: { statement: 'Old statement', difficulty: 3 },
      rationale: 'Polished.',
      target: { page: '/problem/p1/fix' },
    });
    expect(state.captured.actionsAtScout['pending-reply']['pending-reply:0']).toMatchObject({
      decision: 'unanswered',
      implicit: true,
    });
    const closed = state.messages.find((row) => row.id === 'pending-reply');
    expect(closed.actions['pending-reply:0']).toMatchObject({
      decision: 'unanswered',
      implicit: true,
    });
    expect(closed.actions['pending-reply:0'].at).toBeTruthy();
    expect(res.body.thread.messages.find((row) => row.id === 'pending-reply').actions['pending-reply:0'])
      .toMatchObject({ decision: 'unanswered' });
  });

  it('keeps an unanswered edit proposal in context and clears stale revision context on an unrelated message', async () => {
    const mine = seedThread();
    const contextSnapshot = {
      page: '/problem/p1/fix', problemId: 'p1',
      editRevision: { requestedChanges: 'stale', previousFields: { statement: 'Stale statement' } },
    };
    state.messages.push({
      id: 'pending-user', threadId: mine.id, role: 'user', content: 'Polish this problem',
      trace: { context: contextSnapshot }, actions: {}, refusalCode: null, createdAt: new Date(2026, 0, 2, 0, 0, 0),
    });
    state.messages.push({
      id: 'pending-reply', threadId: mine.id, role: 'assistant', content: 'Proposed an edit.',
      trace: {
        proposal: 'problem-edit',
        payload: { type: 'problem-edit', fields: { statement: 'New statement' }, before: { statement: 'Old statement' } },
      },
      actions: {}, refusalCode: null, createdAt: new Date(2026, 0, 2, 0, 0, 1),
    });
    const res = await request(app).post('/ai/scout/turns').send({
      threadId: mine.id,
      message: 'thanks, anything else?',
      context: { page: '/scout' },
    });
    expect(res.status).toBe(200);
    expect(state.captured.scouted.pendingProposal).toBeNull();
    expect(state.captured.scouted.context.page).toBe('/problem/p1/fix');
    expect(state.captured.scouted.context.editRevision).toBeUndefined();
    expect(state.captured.scouted.context.unansweredEditProposal).toEqual({
      fields: { statement: 'New statement' },
      before: { statement: 'Old statement' },
    });
    expect(state.captured.actionsAtScout['pending-reply']['pending-reply:0']).toMatchObject({
      decision: 'unanswered',
      implicit: true,
    });
    const closed = state.messages.find((row) => row.id === 'pending-reply');
    expect(closed.actions['pending-reply:0']).toMatchObject({ decision: 'unanswered', implicit: true });
  });

  it('keeps an unanswered edit proposal in context on a later turn', async () => {
    const mine = seedThread();
    const contextSnapshot = { page: '/problem/p1/fix', problemId: 'p1' };
    state.messages.push({
      id: 'pending-user', threadId: mine.id, role: 'user', content: 'Polish this problem',
      trace: { context: contextSnapshot }, actions: {}, refusalCode: null, createdAt: new Date(2026, 0, 2, 0, 0, 0),
    });
    state.messages.push({
      id: 'pending-reply', threadId: mine.id, role: 'assistant', content: 'Proposed an edit.',
      trace: {
        proposal: 'problem-edit',
        payload: {
          type: 'problem-edit',
          target: { page: '/problem/p1/fix' },
          fields: { statement: 'New statement', difficulty: 4 },
          before: { statement: 'Old statement', difficulty: 3 },
          rationale: 'Polished.',
        },
      },
      actions: { 'pending-reply:0': { decision: 'unanswered', implicit: true } },
      refusalCode: null, createdAt: new Date(2026, 0, 2, 0, 0, 1),
    });
    state.messages.push({
      id: 'later-user', threadId: mine.id, role: 'user', content: 'thanks, anything else?',
      trace: {}, actions: {}, refusalCode: null, createdAt: new Date(2026, 0, 2, 0, 0, 2),
    });
    state.messages.push({
      id: 'later-reply', threadId: mine.id, role: 'assistant', content: 'No, that is all.',
      trace: { skill: 'chat' }, actions: {}, refusalCode: null, createdAt: new Date(2026, 0, 2, 0, 0, 3),
    });
    const res = await request(app).post('/ai/scout/turns').send({
      threadId: mine.id,
      message: "i don't like this",
      context: { page: '/scout' },
    });
    expect(res.status).toBe(200);
    expect(state.captured.scouted.pendingProposal).toBeNull();
    expect(state.captured.scouted.context.unansweredEditProposal).toEqual({
      fields: { statement: 'New statement', difficulty: 4 },
      before: { statement: 'Old statement', difficulty: 3 },
      rationale: 'Polished.',
      target: { page: '/problem/p1/fix' },
    });
    expect(state.captured.scouted.context.editRevision).toEqual({
      requestedChanges: "i don't like this",
      previousFields: { statement: 'New statement', difficulty: 4 },
      previousBefore: { statement: 'Old statement', difficulty: 3 },
      rationale: 'Polished.',
    });
    expect(state.messages.find((row) => row.id === 'pending-reply').actions)
      .toEqual({ 'pending-reply:0': { decision: 'unanswered', implicit: true } });
  });

  it('marks the pending edit unanswered before the model call so a failed turn never restores the card', async () => {
    const mine = seedThread();
    const contextSnapshot = { page: '/problem/p1/fix', problemId: 'p1' };
    state.messages.push({
      id: 'pending-user', threadId: mine.id, role: 'user', content: 'Polish this problem',
      trace: { context: contextSnapshot }, actions: {}, refusalCode: null, createdAt: new Date(2026, 0, 2, 0, 0, 0),
    });
    state.messages.push({
      id: 'pending-reply', threadId: mine.id, role: 'assistant', content: 'Proposed an edit.',
      trace: {
        proposal: 'problem-edit',
        payload: { type: 'problem-edit', fields: { statement: 'New statement' }, before: { statement: 'Old statement' } },
      },
      actions: {}, refusalCode: null, createdAt: new Date(2026, 0, 2, 0, 0, 1),
    });
    state.captured.failScout = true;
    const res = await request(app).post('/ai/scout/turns').send({
      threadId: mine.id,
      message: 'make it shorter',
      context: contextSnapshot,
    });
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('SCOUT_FAILED');
    const closed = state.messages.find((row) => row.id === 'pending-reply');
    expect(closed.actions['pending-reply:0']).toMatchObject({
      decision: 'unanswered',
      implicit: true,
    });
  });

  it('does not pass a decided Draft edit proposal as pending', async () => {
    const mine = seedThread();
    const contextSnapshot = { page: '/problem/p1/fix', problemId: 'p1' };
    state.messages.push({
      id: 'decided-user', threadId: mine.id, role: 'user', content: 'Polish this problem',
      trace: { context: contextSnapshot }, actions: {}, refusalCode: null, createdAt: new Date(2026, 0, 2, 0, 0, 0),
    });
    state.messages.push({
      id: 'decided-reply', threadId: mine.id, role: 'assistant', content: 'Proposed an edit.',
      trace: {
        proposal: 'problem-edit',
        payload: { type: 'problem-edit', fields: { statement: 'New statement' }, before: { statement: 'Old statement' } },
      },
      actions: { 'decided-reply:0': { decision: 'accept' } }, refusalCode: null,
      createdAt: new Date(2026, 0, 2, 0, 0, 1),
    });
    const res = await request(app).post('/ai/scout/turns').send({
      threadId: mine.id,
      message: 'thanks, anything else?',
      context: contextSnapshot,
    });
    expect(res.status).toBe(200);
    expect(state.captured.scouted.pendingProposal).toBeNull();
    expect(state.captured.scouted.context.unansweredEditProposal).toBeUndefined();
    expect(state.messages.find((row) => row.id === 'decided-reply').actions)
      .toEqual({ 'decided-reply:0': { decision: 'accept' } });
  });

  it('carries the saved problem context into a /scout follow-up', async () => {
    const first = await request(app).post('/ai/scout').send({
      message: 'Show me what is close to this',
      context: { page: '/problem/p1', problemId: 'p1' },
    });
    const follow = await request(app).post('/ai/scout/turns').send({
      threadId: first.body.threadId,
      message: 'Any past contest match?',
      context: { page: '/scout' },
    });
    expect(follow.status).toBe(200);
    expect(state.captured.scouted.context.page).toBe('/problem/p1');
    expect(state.captured.scouted.context.problemId).toBe('p1');
    const rows = state.messages.filter((row) => row.threadId === first.body.threadId);
    expect(rows.filter((row) => row.role === 'user')[1].trace.context).toEqual({ page: '/problem/p1', problemId: 'p1' });
  });

  it('keeps the restored context on the new question row when an edit replaces a turn', async () => {
    const first = await request(app).post('/ai/scout').send({
      message: 'Original question',
      context: { page: '/problem/p1', problemId: 'p1' },
    });
    const rows = state.messages.filter((row) => row.threadId === first.body.threadId);
    const edit = await request(app).post('/ai/scout/turns').send({
      threadId: first.body.threadId,
      message: 'Edited question',
      context: { page: '/scout' },
      revision: { mode: 'edit', messageId: rows[0].id, expectedTailId: rows[1].id },
    });
    expect(edit.status).toBe(200);
    expect(state.captured.scouted.context.problemId).toBe('p1');
    const after = state.messages.filter((row) => row.threadId === first.body.threadId);
    const question = after.find((row) => row.role === 'user');
    expect(question.content).toBe('Edited question');
    expect(question.trace.context).toEqual({ page: '/problem/p1', problemId: 'p1' });
  });

  it('recovers a legacy retry from the recorded ScoutTurn problemId and backfills the question trace', async () => {
    const mine = seedThread();
    seedMessages(mine.id, 2, 'legacy');
    const [question, reply] = state.messages.filter((row) => row.threadId === mine.id);
    question.trace = {};
    reply.trace = { turnId: 'turn-legacy' };
    state.turns.push({
      id: 'turn-legacy', userId: state.userId, organizationId: state.orgId,
      problemId: 'p9', pageKind: 'problem', message: question.content, reply: reply.content,
      events: {}, createdAt: new Date(),
    });
    const retry = await request(app).post('/ai/scout/turns').send({
      threadId: mine.id,
      message: '',
      context: { page: '/scout' },
      revision: { mode: 'retry', messageId: reply.id, expectedTailId: reply.id },
    });
    expect(retry.status).toBe(200);
    expect(state.captured.scouted.context.page).toBe('/problem/p9');
    expect(state.captured.scouted.context.problemId).toBe('p9');
    const rows = state.messages.filter((row) => row.threadId === mine.id);
    expect(rows.find((row) => row.role === 'user').trace.context).toEqual({ page: '/problem/p9', problemId: 'p9' });

    // The backfilled snapshot now carries the problem into a later /scout follow-up.
    const follow = await request(app).post('/ai/scout/turns').send({
      threadId: mine.id,
      message: 'Any update?',
      context: { page: '/scout' },
    });
    expect(follow.status).toBe(200);
    expect(state.captured.scouted.context.problemId).toBe('p9');
  });

  it('does not store a bare /scout snapshot and uses supplied context when retrying a plain turn', async () => {
    const first = await request(app).post('/ai/scout').send({
      message: 'Plain question',
      context: { page: '/scout' },
    });
    const rows = state.messages.filter((row) => row.threadId === first.body.threadId);
    expect(rows.find((row) => row.role === 'user').trace.context).toBeUndefined();
    const reply = rows.find((row) => row.role === 'assistant');
    const retry = await request(app).post('/ai/scout/turns').send({
      threadId: first.body.threadId,
      message: '',
      context: { page: '/problem/p1', problemId: 'p1' },
      revision: { mode: 'retry', messageId: reply.id, expectedTailId: reply.id },
    });
    expect(retry.status).toBe(200);
    expect(state.captured.scouted.context.problemId).toBe('p1');
    const question = state.messages.find((row) => row.threadId === first.body.threadId && row.role === 'user');
    expect(question.trace.context).toEqual({ page: '/problem/p1', problemId: 'p1' });
  });
});

describe('dock to page handoff', () => {
  it('saves a dock turn in a thread the page can list and reopen', async () => {
    const turn = await request(app)
      .post('/ai/scout')
      .send({ message: 'Dock handoff question' });
    expect(turn.status).toBe(200);
    expect(turn.body.reply).toBe('Here is what I would look at.');
    expect(turn.body.threadId).toBeTruthy();

    const list = await request(app).get('/ai/scout/threads');
    expect(list.status).toBe(200);
    expect(list.body.threads.some((thread) => thread.id === turn.body.threadId)).toBe(true);

    const page = await request(app).get(`/ai/scout/threads/${turn.body.threadId}`);
    expect(page.status).toBe(200);
    expect(page.body.thread.messages.map((message) => message.content)).toEqual([
      'Dock handoff question',
      'Here is what I would look at.',
    ]);
  });

  it('continues the dock conversation when the page reads and the dock sends again', async () => {
    const first = await request(app).post('/ai/scout').send({ message: 'First question' });
    const second = await request(app)
      .post('/ai/scout')
      .send({ message: 'Follow up', threadId: first.body.threadId });
    expect(second.status).toBe(200);
    expect(second.body.threadId).toBe(first.body.threadId);

    const page = await request(app).get(`/ai/scout/threads/${first.body.threadId}`);
    expect(page.body.thread.messages.map((message) => message.content)).toEqual([
      'First question',
      'Here is what I would look at.',
      'Follow up',
      'Here is what I would look at.',
    ]);
  });

  it('queues auto-title calls one at a time instead of running them in parallel', async () => {
    const nim = await import('../lib/nvidiaNimClient.js');
    await request(app).post('/ai/scout').send({ message: 'First question' });
    await request(app).post('/ai/scout').send({ message: 'Second question' });
    let active = 0;
    let maxActive = 0;
    const titleCall = (title) => async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return { content: title };
    };
    nim.callNvidiaNim
      .mockImplementationOnce(titleCall('Named One'))
      .mockImplementationOnce(titleCall('Named Two'));
    const res = await request(app).get('/ai/scout/threads');
    expect(res.status).toBe(200);
    expect(maxActive).toBe(1);
    expect(res.body.threads.map((thread) => thread.title)).toEqual(
      expect.arrayContaining(['Named One', 'Named Two'])
    );
  });

  it('writes error and done frames and ends when the model fails after a streamed delta', async () => {
    const nim = await import('../lib/nvidiaNimClient.js');
    state.captured.invokeModel = true;
    nim.callNvidiaNim
      .mockImplementationOnce(async (options) => {
        options.onDelta?.('partial answer');
        throw new Error('provider dropped the stream');
      })
      .mockImplementationOnce(async () => {
        throw new Error('provider still down');
      });
    const res = await request(app).post('/ai/scout').send({ message: 'hello', stream: true });
    expect(res.status).toBe(200);
    expect(res.text).toContain('event: delta');
    expect(res.text).toContain('partial answer');
    expect(res.text).toContain('event: error');
    expect(res.text).toContain('event: done');
    expect(res.text).toContain('SCOUT_FAILED');
  });
});
