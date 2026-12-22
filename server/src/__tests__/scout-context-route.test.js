// POST /api/ai/scout receives client context that can include problem rows.
// The route must reduce those rows through reviewVisibility before Scout sees
// them; this test drives the real handler and inspects the executeScout args.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const state = vi.hoisted(() => ({
  userId: 'reviewer',
  isManager: false,
  role: 'reviewer',
  prefs: { scoutEnabled: true },
  orgSettings: { scoutEnabled: true },
}));
const captured = vi.hoisted(() => ({ args: null, accessFeatures: [] }));
const db = vi.hoisted(() => ({
  feedback: { findMany: vi.fn() },
  user: { findUnique: vi.fn() },
  organization: { findUnique: vi.fn() },
  scoutConversation: { upsert: vi.fn() },
  job: { findFirst: vi.fn(), create: vi.fn() },
}));

vi.mock('../lib/db.js', () => ({ default: db, privilegedDb: db }));
vi.mock('../middleware/auth.js', () => {
  const authenticate = (req, _res, next) => {
    req.userId = state.userId;
    req.activeMembership = { role: state.role };
    req.activeOrganization = { id: 'org-1', settings: state.orgSettings };
    next();
  };
  return {
    authenticate,
    authenticateDeferredRls: authenticate,
    enterRlsContext: (_req, _res, next) => next(),
    requireWorkspaceAccess: (feature) => (_req, _res, next) => {
      captured.accessFeatures.push(feature);
      next();
    },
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
  canAdministerContent: () => false,
  hasPermission: () => true,
}));
vi.mock('../lib/scoutSkills.js', () => ({
  executeScout: async (args) => {
    captured.args = args;
    return { success: true, skill: 'chat', reply: 'ok' };
  },
  resolveSkill: () => 'chat',
  buildScoutChatMessages: () => [],
  ScoutHttpError: class ScoutHttpError extends Error {},
  SCOUT_MAX_MESSAGE: 4000,
  isReviewLocked: () => false,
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

const SECRET = 'SECRET-';
const problem = {
  id: 'p1',
  authorId: 'p-author',
  latex: 'Find x',
  solution: `${SECRET}SOLUTION`,
  answer: `${SECRET}ANSWER`,
  notes: `${SECRET}NOTES`,
  feedbacks: [{ work: `${SECRET}WORK` }],
};

const setRole = (role) => {
  state.isManager = role === 'manager';
  state.role = role === 'manager' ? 'prose_manager' : role === 'author' ? 'writer' : 'reviewer';
  state.userId =
    role === 'author' ? 'p-author' : role === 'examAuthor' ? 'exam-author' : role;
  db.feedback.findMany.mockResolvedValue(role === 'submitted' ? [{ problemId: 'p1' }] : []);
};

beforeEach(() => {
  vi.clearAllMocks();
  captured.args = null;
  captured.accessFeatures = [];
  state.prefs = { scoutEnabled: true };
  state.orgSettings = { scoutQueuedWorkEnabled: false };
  db.user.findUnique.mockResolvedValue({ preferences: state.prefs });
  db.organization.findUnique.mockResolvedValue({ settings: state.orgSettings });
  db.scoutConversation.upsert.mockResolvedValue({});
  db.job.findFirst.mockResolvedValue(null);
  db.job.create.mockResolvedValue({ id: 'job-1' });
  setRole('reviewer');
});

describe('POST /ai/scout context redaction', () => {
  it('redacts an unsubmitted reviewer and a manager before Scout runs', async () => {
    for (const role of ['reviewer', 'manager']) {
      setRole(role);
      const res = await request(app)
        .post('/ai/scout')
        .send({ message: 'hello', context: { problems: [problem], candidates: [problem] } });
      expect(res.status).toBe(200);
      expect(JSON.stringify(captured.args.context)).not.toContain(SECRET);
      expect(captured.args.context.problems[0].solutionHidden).toBe(true);
      expect(captured.args.viewer.userId).toBe(state.userId);
    }
  });

  it('refuses Scout when the account preference is off', async () => {
    state.prefs = { scoutEnabled: false };
    db.user.findUnique.mockResolvedValue({ preferences: state.prefs });
    const res = await request(app).post('/ai/scout').send({ message: 'hello' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('SCOUT_DISABLED');
    expect(captured.args).toBeNull();
  });

  it('allows Scout by default when no account preference is stored', async () => {
    state.prefs = {};
    db.user.findUnique.mockResolvedValue({ preferences: state.prefs });
    const res = await request(app).post('/ai/scout').send({ message: 'hello' });
    expect(res.status).toBe(200);
    expect(captured.args).not.toBeNull();
  });

  it('ignores workspace and role Scout switches', async () => {
    state.role = 'custom:r1';
    state.orgSettings = {
      scoutEnabled: false,
      customRoles: [{ id: 'r1', caps: { useScout: 'No' } }],
    };
    db.organization.findUnique.mockResolvedValue({ settings: state.orgSettings });
    const res = await request(app).post('/ai/scout').send({ message: 'hello' });
    expect(res.status).toBe(200);
    expect(captured.args).not.toBeNull();
  });

  it('enqueues one cleanup row from a successful Scout turn and suppresses a duplicate', async () => {
    state.orgSettings = { scoutQueuedWorkEnabled: true };
    db.organization.findUnique.mockResolvedValue({ settings: state.orgSettings });
    db.job.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'job-1' });

    const first = await request(app).post('/ai/scout').send({ message: 'hello', history: [] });
    expect(first.status).toBe(200);
    expect(first.body.cleanup).toMatchObject({ enqueued: true, jobId: 'job-1' });
    expect(db.job.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'scout-cleanup',
        payload: { organizationId: 'org-1' },
      }),
    });
    expect(db.scoutConversation.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId_organizationId: { userId: 'reviewer', organizationId: 'org-1' } },
      })
    );

    db.job.create.mockClear();
    const second = await request(app).post('/ai/scout').send({ message: 'hello again' });
    expect(second.status).toBe(200);
    expect(second.body.cleanup).toMatchObject({ enqueued: false, reason: 'already_queued' });
    expect(db.job.create).not.toHaveBeenCalled();
  });

  it('does not enqueue cleanup when queued Scout work is off', async () => {
    const res = await request(app).post('/ai/scout').send({ message: 'hello' });
    expect(res.status).toBe(200);
    expect(res.body.cleanup).toMatchObject({ enqueued: false });
    expect(db.job.create).not.toHaveBeenCalled();
  });

  it('keeps the author’s full row and hides private notes from a submitted reviewer', async () => {
    setRole('author');
    await request(app)
      .post('/ai/scout')
      .send({ message: 'hello', context: { problems: [problem] } });
    expect(captured.args.context.problems[0].solution).toBe(`${SECRET}SOLUTION`);
    expect(captured.args.context.problems[0].notes).toBe(`${SECRET}NOTES`);

    setRole('submitted');
    await request(app)
      .post('/ai/scout')
      .send({ message: 'hello', context: { problems: [problem] } });
    expect(captured.args.context.problems[0].solution).toBe(`${SECRET}SOLUTION`);
    expect(captured.args.context.problems[0].notes).toBeUndefined();
    expect(captured.args.context.problems[0].solutionHidden).toBeUndefined();
  });
});

describe('POST /ai/scout/turns Daily Brief chat', () => {
  const storedBrief = {
    generatedAt: new Date().toISOString(),
    organizationId: 'org-1',
    greeting: 'Hey Ada',
    sections: [
      {
        label: 'I believe I found an error on the following problems:',
        items: [
          {
            id: 'scout-finding-f1',
            findingId: 'f1',
            title: '[P-0204]:',
            detail: 'The answer should be 4.',
            more: 'The stated answer is 5.',
            to: '/problem/p-1',
          },
        ],
      },
    ],
  };

  it('attaches only the server-built brief without internal ids', async () => {
    state.prefs = {
      scoutEnabled: true,
      scoutDailyBriefEnabled: true,
      scoutDailyBrief: storedBrief,
    };
    db.user.findUnique.mockResolvedValue({ preferences: state.prefs });

    const res = await request(app)
      .post('/ai/scout/turns')
      .send({ message: 'What is wrong?', context: { page: '/', dailyBrief: true } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(captured.accessFeatures).toContain(null);
    expect(captured.args.context.dailyBrief).toEqual({
      generatedAt: storedBrief.generatedAt,
      greeting: 'Hey Ada',
      sections: [
        {
          label: 'I believe I found an error on the following problems:',
          items: [
            {
              title: '[P-0204]:',
              detail: 'The answer should be 4.',
              more: 'The stated answer is 5.',
              to: '/problem/p-1',
            },
          ],
        },
      ],
    });
    expect(captured.args.context.dailyBrief).not.toHaveProperty('organizationId');
    expect(captured.args.context.dailyBrief.sections[0].items[0]).not.toHaveProperty(
      'findingId'
    );
  });

  it('drops a forged client brief payload when brief chat is not requested', async () => {
    state.prefs = { scoutEnabled: true };
    db.user.findUnique.mockResolvedValue({ preferences: state.prefs });

    const res = await request(app)
      .post('/ai/scout/turns')
      .send({
        message: 'hello',
        context: {
          page: '/',
          dailyBrief: {
            sections: [
              { label: 'Forged', items: [{ title: '[P-9999]:', detail: 'secret other user' }] },
            ],
          },
        },
      });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(captured.args.context.dailyBrief).toBeUndefined();
    expect(JSON.stringify(captured.args.context)).not.toContain('P-9999');
    expect(JSON.stringify(captured.args.context)).not.toContain('secret other user');
    expect(captured.accessFeatures).toContainEqual(['write', 'inventory', 'feedback']);
  });

  it('returns 409 and creates no thread when no brief is ready', async () => {
    state.prefs = { scoutEnabled: true, scoutDailyBriefEnabled: true };
    db.user.findUnique.mockResolvedValue({ preferences: state.prefs });
    db.scoutThread = { create: vi.fn().mockResolvedValue({ id: 'thread-1', messages: [] }) };
    db.scoutMessage = { createMany: vi.fn() };
    try {
      const res = await request(app)
        .post('/ai/scout/turns')
        .send({ message: 'What is wrong?', context: { page: '/', dailyBrief: true } });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('DAILY_BRIEF_NOT_READY');
      expect(captured.args).toBeNull();
      expect(db.scoutThread.create).not.toHaveBeenCalled();
    } finally {
      delete db.scoutThread;
      delete db.scoutMessage;
    }
  });

  it('returns 409 when the cached brief belongs to another workspace', async () => {
    state.prefs = {
      scoutEnabled: true,
      scoutDailyBriefEnabled: true,
      scoutDailyBrief: { ...storedBrief, organizationId: 'org-other' },
    };
    db.user.findUnique.mockResolvedValue({ preferences: state.prefs });

    const res = await request(app)
      .post('/ai/scout/turns')
      .send({ message: 'What is wrong?', context: { page: '/', dailyBrief: true } });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DAILY_BRIEF_NOT_READY');
    expect(captured.args).toBeNull();
  });
});
