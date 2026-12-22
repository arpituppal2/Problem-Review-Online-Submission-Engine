// POST /ai/scout/reports: a report is a persisted log entry for the owner.
// It may only reference the caller's own turn, it is rate-limited, and it must
// never write to proposals, ratings or review/attempt state.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const state = vi.hoisted(() => ({
  userId: 'reviewer',
  role: 'reviewer',
  prefs: { scoutEnabled: true },
  orgSettings: {},
}));

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  organization: { findUnique: vi.fn() },
  scoutTurn: { findFirst: vi.fn(), create: vi.fn() },
  scoutReport: { findFirst: vi.fn(), count: vi.fn(), create: vi.fn() },
  problem: { update: vi.fn(), updateMany: vi.fn() },
  feedback: { update: vi.fn(), updateMany: vi.fn() },
  reviewAttempt: { update: vi.fn(), updateMany: vi.fn() },
  eloAppeal: { create: vi.fn(), update: vi.fn() },
}));

vi.mock('../lib/db.js', () => ({ default: db, privilegedDb: db }));
vi.mock('../middleware/auth.js', () => {
  const authenticateCaller = (req, _res, next) => {
    req.userId = state.userId;
    req.activeMembership = { role: state.role };
    req.activeOrganization = { id: 'org-1', settings: state.orgSettings };
    next();
  };
  return {
    authenticate: authenticateCaller,
    authenticateDeferredRls: authenticateCaller,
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
vi.mock('../lib/scoutSkills.js', () => ({
  executeScout: vi.fn(),
  SCOUT_MAX_MESSAGE: 4000,
  resolveSkill: () => 'chat',
  buildScoutChatMessages: () => [],
  ScoutHttpError: class ScoutHttpError extends Error {},
}));
vi.mock('../lib/nvidiaNimClient.js', () => ({ callNvidiaNim: vi.fn() }));
vi.mock('../lib/authorMemory.js', () => ({ buildAuthorDossier: vi.fn() }));
vi.mock('../lib/aiAuditLogger.js', () => ({ logAiPromptInteraction: vi.fn() }));
vi.mock('../lib/aiAbuseTracker.js', () => ({ applyStrike: vi.fn(), checkUserSuspension: () => ({ suspended: false }) }));
vi.mock('../lib/prompts/skepticEditor.js', () => ({
  buildSkepticPrompt: vi.fn(),
  isTrivialMathematicalContent: () => false,
}));

const { default: router } = await import('../routes/ai.js');
const app = express().use(express.json()).use('/ai', router);

const TURN = {
  id: 'turn-1',
  userId: 'reviewer',
  organizationId: 'org-1',
  problemId: 'p1',
  pageKind: 'problem',
  message: 'Clean up this TeX',
  reply: 'Use aligned and remove the duplicate ampersand.',
  refusalCode: null,
  events: { skill: 'chat', proposal: 'source-patch', action: null, refusal: null },
  createdAt: new Date(),
};

const report = (body = {}) =>
  request(app)
    .post('/ai/scout/reports')
    .send({ turnId: 'turn-1', reason: 'incorrect', note: 'The second line is wrong.', ...body });

beforeEach(() => {
  vi.clearAllMocks();
  state.userId = 'reviewer';
  state.role = 'reviewer';
  state.prefs = { scoutEnabled: true };
  state.orgSettings = {};
  db.user.findUnique.mockResolvedValue({ preferences: state.prefs });
  db.organization.findUnique.mockResolvedValue({ settings: state.orgSettings });
  db.scoutTurn.findFirst.mockResolvedValue(TURN);
  db.scoutReport.findFirst.mockResolvedValue(null);
  db.scoutReport.count.mockResolvedValue(0);
  db.scoutReport.create.mockResolvedValue({
    id: 'report-1',
    turnId: 'turn-1',
    createdAt: new Date('2026-11-27T12:00:00.000Z'),
  });
});

describe('POST /ai/scout/reports', () => {
  it('persists the caller’s own turn for owner review, with no hidden payload', async () => {
    const res = await report();

    expect(res.status).toBe(201);
    expect(res.body.report).toMatchObject({ id: 'report-1', turnId: 'turn-1' });
    expect(db.scoutTurn.findFirst).toHaveBeenCalledWith({
      where: { id: 'turn-1', userId: 'reviewer', organizationId: 'org-1' },
    });
    expect(db.scoutReport.create).toHaveBeenCalledTimes(1);

    const data = db.scoutReport.create.mock.calls[0][0].data;
    expect(Object.keys(data).sort()).toEqual([
      'events',
      'message',
      'note',
      'organizationId',
      'pageKind',
      'problemId',
      'reason',
      'refusalCode',
      'reply',
      'turnId',
      'userId',
    ]);
    expect(data).toMatchObject({
      turnId: 'turn-1',
      userId: 'reviewer',
      organizationId: 'org-1',
      problemId: 'p1',
      pageKind: 'problem',
      message: TURN.message,
      reply: TURN.reply,
      refusalCode: null,
      events: TURN.events,
      reason: 'incorrect',
      note: 'The second line is wrong.',
    });
    // A report is a log entry: it cannot approve, rate or grade anything.
    expect(db.problem.update).not.toHaveBeenCalled();
    expect(db.problem.updateMany).not.toHaveBeenCalled();
    expect(db.feedback.update).not.toHaveBeenCalled();
    expect(db.feedback.updateMany).not.toHaveBeenCalled();
    expect(db.reviewAttempt.update).not.toHaveBeenCalled();
    expect(db.reviewAttempt.updateMany).not.toHaveBeenCalled();
    expect(db.eloAppeal.create).not.toHaveBeenCalled();
    expect(db.eloAppeal.update).not.toHaveBeenCalled();
  });

  it('rejects a turn that belongs to another user', async () => {
    db.scoutTurn.findFirst.mockResolvedValue(null);

    const res = await report();

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('SCOUT_TURN_NOT_FOUND');
    expect(db.scoutTurn.findFirst).toHaveBeenCalledWith({
      where: { id: 'turn-1', userId: 'reviewer', organizationId: 'org-1' },
    });
    expect(db.scoutReport.create).not.toHaveBeenCalled();
  });

  it('rate-limits reports per user and workspace', async () => {
    db.scoutReport.count.mockResolvedValue(10);

    const res = await report();

    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('SCOUT_REPORT_RATE_LIMITED');
    expect(res.headers['retry-after']).toBe('3600');
    expect(db.scoutReport.count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        userId: 'reviewer',
        organizationId: 'org-1',
        createdAt: { gte: expect.any(Date) },
      }),
    });
    expect(db.scoutReport.create).not.toHaveBeenCalled();
  });

  it('refuses a note over 500 characters', async () => {
    const res = await report({ note: 'x'.repeat(501) });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('SCOUT_REPORT_NOTE_TOO_LONG');
    expect(db.scoutTurn.findFirst).not.toHaveBeenCalled();
    expect(db.scoutReport.create).not.toHaveBeenCalled();
  });

  it('refuses an unknown reason and a missing turn id', async () => {
    const badReason = await report({ reason: 'because' });
    expect(badReason.status).toBe(400);
    expect(badReason.body.error.code).toBe('SCOUT_REPORT_REASON_INVALID');

    const missing = await report({ turnId: '' });
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('SCOUT_REPORT_TURN_REQUIRED');
    expect(db.scoutReport.create).not.toHaveBeenCalled();
  });

  it('refuses a turn older than the saved history', async () => {
    db.scoutTurn.findFirst.mockResolvedValue({
      ...TURN,
      createdAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000),
    });

    const res = await report();

    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('SCOUT_TURN_EXPIRED');
    expect(db.scoutReport.create).not.toHaveBeenCalled();
  });

  it('refuses a second report for the same turn', async () => {
    db.scoutReport.findFirst.mockResolvedValue({ id: 'report-0', turnId: 'turn-1' });

    const res = await report();

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SCOUT_REPORT_DUPLICATE');
    expect(db.scoutReport.create).not.toHaveBeenCalled();
  });

  it('stays behind the account Scout switch only', async () => {
    state.prefs = { scoutEnabled: false };
    db.user.findUnique.mockResolvedValue({ preferences: state.prefs });

    const res = await report();

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('SCOUT_DISABLED');
    expect(db.scoutTurn.findFirst).not.toHaveBeenCalled();
    expect(db.scoutReport.create).not.toHaveBeenCalled();

    // Missing preference and workspace-level switches no longer disable Scout.
    state.prefs = {};
    state.orgSettings = { scoutEnabled: false };
    db.user.findUnique.mockResolvedValue({ preferences: state.prefs });
    db.organization.findUnique.mockResolvedValue({ settings: state.orgSettings });
    const allowed = await report();
    expect(allowed.status).toBe(201);
    expect(db.scoutReport.create).toHaveBeenCalledTimes(1);
  });
});
