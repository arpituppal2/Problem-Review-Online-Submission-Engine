/**
 * Phase 4 — a proposal decision is written once, and only by its owner.
 *
 * The route is driven end to end with a mocked Prisma: a foreign message is a
 * 404 (the query is scoped through the caller's own thread), a second decision
 * for the same proposal is a 409 that returns the stored map, and an accepted
 * memory is refused by name when memory is off.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const state = vi.hoisted(() => ({
  userId: 'user-1',
  message: null,
  prefs: { scout: { memoryEnabled: true } },
}));

const db = vi.hoisted(() => ({
  user: {
    findUnique: vi.fn(async () => ({ preferences: state.prefs })),
    update: vi.fn(async () => ({})),
  },
  scoutMessage: {
    findFirst: vi.fn(async () => state.message),
    update: vi.fn(async ({ data }) => {
      state.message = { ...state.message, actions: data.actions };
      return state.message;
    }),
    updateMany: vi.fn(async ({ where, data }) => {
      if (!state.message || state.message.id !== where.id) return { count: 0 };
      if (where.actions?.equals) {
        if (JSON.stringify(state.message.actions || {}) !== JSON.stringify(where.actions.equals)) {
          return { count: 0 };
        }
      }
      state.message = { ...state.message, actions: data.actions };
      return { count: 1 };
    }),
  },
  scoutMemory: {
    findUnique: vi.fn(async () => null),
    count: vi.fn(async () => 0),
    create: vi.fn(async ({ data }) => ({ id: 'mem-1', ...data })),
    update: vi.fn(async ({ data }) => ({ id: 'mem-1', ...data })),
  },
  problem: { findMany: vi.fn(async () => []), findFirst: vi.fn(async () => null) },
  feedback: { findMany: vi.fn(async () => []) },
}));

vi.mock('../lib/db.js', () => ({ default: db, privilegedDb: db }));
vi.mock('../middleware/auth.js', () => {
  const authenticate = (req, _res, next) => {
    req.userId = state.userId;
    req.activeMembership = { role: 'member' };
    req.activeOrganization = { id: 'org-1', settings: { scoutEnabled: true } };
    next();
  };
  return {
    authenticate,
    authenticateDeferredRls: authenticate,
    enterRlsContext: (_req, _res, next) => next(),
    requireWorkspaceAccess: () => (_req, _res, next) => next(),
  };
});
vi.mock('../middleware/aiRateLimiter.js', () => ({ aiRateLimiter: (_req, _res, next) => next() }));
vi.mock('../middleware/aiSecurityGuard.js', () => ({
  sanitizeAiOutput: (body) => body,
  scanInboundTOS: () => ({ violated: false }),
  stripVendorHeaders: (_req, _res, next) => next(),
}));
vi.mock('../lib/organization.js', () => ({
  getCurrentOrganization: async () => ({ id: 'org-1' }),
  hasFeatureAccess: () => true,
}));
vi.mock('../lib/v2/capabilities.js', () => ({
  /* The real account switch: on unless the preference says false. A blanket
     `() => true` here would hide the account-off rule these suites rely on. */
  scoutAccountOptedIn: (preferences) => preferences?.scoutEnabled !== false,
}));
vi.mock('../lib/scoutSkills.js', () => ({
  executeScout: async () => ({ skill: 'chat', reply: 'ok', problemId: null, pageKind: 'scout' }),
  SCOUT_MAX_MESSAGE: 4000,
  resolveSkill: () => 'chat',
  buildScoutChatMessages: () => [],
  ScoutHttpError: class ScoutHttpError extends Error {},
}));
vi.mock('../lib/nvidiaNimClient.js', () => ({ callNvidiaNim: vi.fn() }));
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
const app = express().use(express.json()).use('/ai', router);

beforeEach(() => {
  state.message = { id: 'm-1', actions: {} };
  state.prefs = { scout: { memoryEnabled: true } };
});

describe('proposal decisions', () => {
  it('stores the decision on the message', async () => {
    const res = await request(app)
      .patch('/ai/scout/messages/m-1/actions')
      .send({ proposalId: 'm-1:0', decision: 'accept' });
    expect(res.status).toBe(200);
    expect(res.body.actions['m-1:0'].decision).toBe('accept');
  });

  it('refuses a second decision for the same proposal', async () => {
    state.message = { id: 'm-1', actions: { 'm-1:0': { decision: 'accept' } } };
    const res = await request(app)
      .patch('/ai/scout/messages/m-1/actions')
      .send({ proposalId: 'm-1:0', decision: 'apply' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ALREADY_DECIDED');
  });

  it('is a 404 for a message that is not the caller’s', async () => {
    state.message = null;
    const res = await request(app)
      .patch('/ai/scout/messages/foreign/actions')
      .send({ proposalId: 'x:0', decision: 'reject' });
    expect(res.status).toBe(404);
    expect(db.scoutMessage.update).not.toHaveBeenCalled();
  });

  it('refuses a decision while Scout is turned off for the account', async () => {
    state.prefs = { scoutEnabled: false };
    const res = await request(app)
      .patch('/ai/scout/messages/m-1/actions')
      .send({ proposalId: 'm-1:0', decision: 'accept' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('SCOUT_DISABLED');
    expect(db.scoutMessage.updateMany).not.toHaveBeenCalled();
  });

  it('returns a conflict when another decision wins the guarded update', async () => {
    db.scoutMessage.updateMany.mockResolvedValueOnce({ count: 0 });
    const res = await request(app)
      .patch('/ai/scout/messages/m-1/actions')
      .send({ proposalId: 'm-1:0', decision: 'accept' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ALREADY_DECIDED');
  });

  it('rejects an unknown decision and a missing proposal', async () => {
    const bad = await request(app)
      .patch('/ai/scout/messages/m-1/actions')
      .send({ proposalId: 'm-1:0', decision: 'delete-everything' });
    expect(bad.status).toBe(400);
    const missing = await request(app).patch('/ai/scout/messages/m-1/actions').send({});
    expect(missing.status).toBe(400);
  });

  it('stores answers for a question card once', async () => {
    const questions = [
      { id: 'q1', question: 'Which tone?', options: ['Formal', 'Casual'] },
      { id: 'q2', question: 'Keep the title?', options: ['Yes', 'No'] },
    ];
    state.message = { id: 'm-1', actions: {}, trace: { payload: { type: 'questions', questions } } };
    const answers = [
      { questionId: 'q1', question: 'Which tone?', answer: 'Formal', other: false },
      { questionId: 'q2', question: 'Keep the title?', answer: 'Keep the short title', other: true },
    ];
    const res = await request(app)
      .patch('/ai/scout/messages/m-1/actions')
      .send({ proposalId: 'm-1:0', decision: 'answered', answers });
    expect(res.status).toBe(200);
    expect(res.body.actions['m-1:0']).toMatchObject({ decision: 'answered', answers });
    expect(res.body.actions['m-1:0'].at).toBeTruthy();
  });

  it('rejects invalid answers and answers sent to a non-question reply', async () => {
    const questions = [{ id: 'q1', question: 'Which tone?', options: ['Formal', 'Casual'] }];
    state.message = { id: 'm-1', actions: {}, trace: { payload: { type: 'questions', questions } } };
    const missing = await request(app)
      .patch('/ai/scout/messages/m-1/actions')
      .send({ proposalId: 'm-1:0', decision: 'answered' });
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('INVALID_ANSWERS');
    const notListed = await request(app)
      .patch('/ai/scout/messages/m-1/actions')
      .send({
        proposalId: 'm-1:0',
        decision: 'answered',
        answers: [{ questionId: 'q1', question: 'Which tone?', answer: 'Loud', other: false }],
      });
    expect(notListed.status).toBe(400);
    expect(notListed.body.error.code).toBe('INVALID_ANSWERS');
    state.message = { id: 'm-1', actions: {}, trace: { payload: { type: 'problem-edit', fields: { statement: 'x' } } } };
    const wrongCard = await request(app)
      .patch('/ai/scout/messages/m-1/actions')
      .send({
        proposalId: 'm-1:0',
        decision: 'answered',
        answers: [{ questionId: 'q1', question: 'Which tone?', answer: 'Formal', other: false }],
      });
    expect(wrongCard.status).toBe(400);
    expect(wrongCard.body.error.code).toBe('NOT_A_QUESTION_CARD');
  });
});

describe('accepting a memory', () => {
  it('creates one note from the card', async () => {
    const res = await request(app)
      .post('/ai/scout/memories')
      .send({ kind: 'about', key: 'present-tense', value: 'I write in present tense.' });
    expect(res.status).toBe(200);
    expect(db.scoutMemory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'user-1',
        organizationId: 'org-1',
        kind: 'about',
        key: 'present-tense',
        value: 'I write in present tense.',
      }),
    });
  });

  it('refuses to write when memory is off', async () => {
    state.prefs = { scout: { memoryEnabled: false } };
    const res = await request(app)
      .post('/ai/scout/memories')
      .send({ kind: 'about', key: 'k', value: 'v' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('MEMORY_DISABLED');
    expect(db.scoutMemory.create).not.toHaveBeenCalled();
  });
});
