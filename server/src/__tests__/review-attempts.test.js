import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const { db } = vi.hoisted(() => {
  const db = {
    problem: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    problemRevision: { findFirst: vi.fn().mockResolvedValue(null) },
    $transaction: vi.fn((arg) => (typeof arg === 'function' ? arg(db) : Promise.all(arg))),
    feedback: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), count: vi.fn() },
    reviewAttempt: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), deleteMany: vi.fn() },
    user: { findUnique: vi.fn() },
    examProblem: { count: vi.fn() },
    notification: { create: vi.fn() },
  };
  return { db };
});
vi.mock('../lib/db.js', () => ({ default: db, privilegedDb: db }));
vi.mock('../middleware/auth.js', () => ({
  authenticate: (req, _res, next) => { req.userId = 'reviewer'; req.activeMembership = { role: 'manager' }; next(); },
}));
vi.mock('../lib/organization.js', () => ({
  getCurrentOrganization: async () => ({ id: 'org-1' }),
  canAdministerContent: () => true,
  hasFeatureAccess: () => true,
}));
vi.mock('../lib/managementPolicy.js', () => ({ getOrganizationManagementPolicy: () => ({ statusRules: {} }) }));
vi.mock('../lib/problemDisplayStatus.js', () => ({ computeDisplayStatus: () => 'Idea' }));
vi.mock('../lib/problemAvailability.js', () => ({ ACTIVE_WORK_PROBLEM_WHERE: {}, isActiveWorkProblem: () => true }));
vi.mock('../lib/problemIds.js', () => ({
  problemLookupWhere: (id) => ({ id }),
  findProblemByLocator: async (db, id, query = {}) => {
    const { where, ...rest } = query;
    return db.problem.findFirst({ ...rest, where: { ...(where || {}), id } });
  },
}));
vi.mock('../lib/feedbackQueue.js', () => ({ pickNextWork: vi.fn() }));
vi.mock('../lib/tierProgression.js', () => ({ maybePromoteToContributor: vi.fn() }));
vi.mock('../lib/rateLimit.js', () => ({ checkRate: () => ({ allowed: true, resetMs: 0 }) }));
vi.mock('../lib/feedbackFilters.js', () => ({ parseReviewPreferences: () => ({}), matchesReviewPreferences: () => true }));
vi.mock('../lib/notificationInbox.js', () => ({ notifyFeedbackReviewer: vi.fn() }));
vi.mock('../lib/discord.js', () => ({ sendDiscordNotification: vi.fn().mockResolvedValue(), DISCORD_COLORS: {} }));
vi.mock('../lib/security.js', () => ({ readEncrypted: (row, field) => row?.[field] ?? '' }));
vi.mock('../lib/secureRecords.js', () => ({
  feedbackSecureData: (value) => value,
  reviewAttemptSecureData: (value) => value,
  serializeFeedback: (value) => ({ ...value }),
  serializeProblem: (value) => ({ ...value }),
  serializeReviewAttempt: (value) => ({ ...value }),
}));

const { default: router } = await import('../routes/feedback.js');
const app = express().use(express.json()).use('/feedback', router);

const problemRow = { id: 'p1', authorId: 'author', answer: '42', answerCiphertext: null };
const attemptRow = {
  id: 'a1', problemId: 'p1', userId: 'reviewer', organizationId: 'org-1',
  work: 'work', answer: '42', summary: 'Correct answer.', score: 1, status: 'graded',
  appealedAt: null, createdAt: new Date(), problem: { id: 'p1', authorId: 'author', latex: 'Q', solution: 'SECRET', answer: '42' },
};

beforeEach(() => {
  vi.clearAllMocks();
  db.problem.findFirst.mockResolvedValue(problemRow);
  db.problem.findUnique.mockResolvedValue({ ...problemRow, feedbacks: [], officialPlacements: [] });
  db.problem.update.mockResolvedValue(problemRow);
  db.feedback.findFirst.mockResolvedValue(null);
  db.feedback.findMany.mockResolvedValue([]);
  db.feedback.create.mockImplementation(async ({ data }) => ({ id: 'f1', ...data, createdAt: new Date() }));
  db.feedback.count.mockResolvedValue(0);
  db.reviewAttempt.findUnique.mockResolvedValue(null);
  db.reviewAttempt.findFirst.mockResolvedValue(null);
  db.reviewAttempt.create.mockImplementation(async ({ data }) => ({ id: 'a1', ...data }));
  db.reviewAttempt.update.mockImplementation(async ({ data }) => ({ ...attemptRow, ...data }));
  db.reviewAttempt.deleteMany.mockResolvedValue({ count: 1 });
  db.user.findUnique.mockResolvedValue({ firstName: 'Rev', lastName: 'Iewer', initials: 'RI' });
});

describe('POST review attempt', () => {
  it('records and grades one attempt', async () => {
    const res = await request(app)
      .post('/feedback/p1/attempt')
      .send({ work: 'because', answer: '$42$', images: [] });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ attemptId: 'a1', score: 1, status: 'graded' });
    expect(db.reviewAttempt.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ problemId: 'p1', userId: 'reviewer', organizationId: 'org-1', answer: '$42$', score: 1 }),
    });
  });

  it('rejects a second submission instead of overwriting', async () => {
    db.reviewAttempt.findUnique.mockResolvedValue({ id: 'a1' });
    const res = await request(app).post('/feedback/p1/attempt').send({ work: 'w', answer: '42' });
    expect(res.status).toBe(409);
    expect(res.body.attemptId).toBe('a1');
    expect(db.reviewAttempt.create).not.toHaveBeenCalled();
  });

  it('refuses authors reviewing their own problem', async () => {
    db.problem.findFirst.mockResolvedValue({ ...problemRow, authorId: 'reviewer' });
    const res = await request(app).post('/feedback/p1/attempt').send({ work: 'w', answer: '42' });
    expect(res.status).toBe(403);
    expect(db.reviewAttempt.create).not.toHaveBeenCalled();
  });
});

describe('GET review attempt', () => {
  it('returns the owner’s saved work and answer for reload recovery', async () => {
    db.reviewAttempt.findFirst.mockResolvedValue(attemptRow);
    const res = await request(app).get('/feedback/attempts/mine/p1');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ work: 'work', answer: '42', score: 1, summary: 'Correct answer.' });
  });

  it('returns the owner’s attempt with the solution', async () => {
    db.reviewAttempt.findFirst.mockResolvedValue(attemptRow);
    const res = await request(app).get('/feedback/attempts/a1');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.score).toBe(1);
    expect(res.body.problem.solution).toBe('SECRET');
  });

  it('requires a written justification from a manager and still hides the solution', async () => {
    db.reviewAttempt.findFirst.mockResolvedValue({ ...attemptRow, userId: 'someone-else' });
    const denied = await request(app).get('/feedback/attempts/a1');
    expect(denied.status).toBe(403);
    const allowed = await request(app)
      .get('/feedback/attempts/a1')
      .query({ justification: 'Investigating a grading complaint' });
    expect(allowed.status).toBe(200);
    expect(allowed.body.problem.solution).toBeUndefined();
    expect(allowed.body.problem.solutionHidden).toBe(true);
  });
});

describe('DELETE review attempt', () => {
  it('discards the reviewer’s own attempt when no review is filed', async () => {
    db.reviewAttempt.findFirst.mockResolvedValue({ id: 'a1', problemId: 'p1' });
    const res = await request(app).delete('/feedback/attempts/a1');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(db.reviewAttempt.findFirst).toHaveBeenCalledWith({
      where: { id: 'a1', userId: 'reviewer', organizationId: 'org-1' },
      select: { id: true, problemId: true },
    });
    expect(db.feedback.findFirst).toHaveBeenCalledWith({
      where: { problemId: 'p1', userId: 'reviewer' },
      select: { id: true },
    });
    expect(db.reviewAttempt.deleteMany).toHaveBeenCalledWith({
      where: { id: 'a1', userId: 'reviewer', organizationId: 'org-1' },
    });
  });

  it('keeps the attempt once a review is filed', async () => {
    db.reviewAttempt.findFirst.mockResolvedValue({ id: 'a1', problemId: 'p1' });
    db.feedback.findFirst.mockResolvedValue({ id: 'f1' });

    const res = await request(app).delete('/feedback/attempts/a1');

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('REVIEW_ALREADY_SUBMITTED');
    expect(db.reviewAttempt.deleteMany).not.toHaveBeenCalled();
  });

  it('will not discard another reviewer’s attempt', async () => {
    db.reviewAttempt.findFirst.mockResolvedValue(null);

    const res = await request(app).delete('/feedback/attempts/a1');

    expect(res.status).toBe(404);
    expect(db.reviewAttempt.deleteMany).not.toHaveBeenCalled();
  });
});

describe('POST review appeal', () => {
  it('re-grades once and rejects a second appeal', async () => {
    db.reviewAttempt.findFirst.mockResolvedValue({ ...attemptRow, problem: { ...attemptRow.problem, answer: '42' } });
    const first = await request(app).post('/feedback/attempts/a1/appeal').send({ reason: 'The answer was graded too strictly.' });
    expect(first.status).toBe(200);
    expect(first.body.summary).toMatch(/re-grade/i);

    db.reviewAttempt.findFirst.mockResolvedValue({ ...attemptRow, appealedAt: new Date() });
    const second = await request(app).post('/feedback/attempts/a1/appeal').send({ reason: 'Again, please.' });
    expect(second.status).toBe(409);
  });

  it('requires a reason', async () => {
    const res = await request(app).post('/feedback/attempts/a1/appeal').send({ reason: '' });
    expect(res.status).toBe(400);
  });
});

describe('POST review in the V2 items/quality shape', () => {
  it('refuses a review before an attempt exists', async () => {
    const res = await request(app)
      .post('/feedback')
      .send({ problemId: 'p1', items: [{ text: 'Tighten the wording', type: 'To do' }], quality: 4 });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ATTEMPT_REQUIRED');
  });

  it('stores the items and quality after an attempt', async () => {
    db.reviewAttempt.findUnique.mockResolvedValue({ id: 'a1' });
    const res = await request(app)
      .post('/feedback')
      .send({
        problemId: 'p1',
        items: [
          { text: 'Tighten the wording', type: 'To do' },
          { text: 'Nice idea', type: 'Endorse' },
        ],
        quality: 4,
      });
    expect(res.status).toBe(200);
    expect(db.feedback.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          // The marker lives in isEndorsement; storing it in the note made it
          // appear in review text and edit boxes.
          feedback: 'Tighten the wording\nNice idea',
          ratings: { quality: 4 },
          isEndorsement: false,
        }),
      })
    );
  });

  it('rejects an empty item list', async () => {
    db.reviewAttempt.findUnique.mockResolvedValue({ id: 'a1' });
    const res = await request(app).post('/feedback').send({ problemId: 'p1', items: [{ text: '  ' }], quality: 4 });
    expect(res.status).toBe(400);
    expect(db.feedback.create).not.toHaveBeenCalled();
  });

  it('rejects a missing problem id before any write', async () => {
    db.reviewAttempt.findUnique.mockResolvedValue({ id: 'a1' });
    const res = await request(app).post('/feedback').send({
      items: [{ text: 'Tighten the wording', type: 'To do' }],
      quality: 4,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('PROBLEM_REQUIRED');
    expect(db.feedback.create).not.toHaveBeenCalled();
  });

  it('returns no success payload when feedback persistence fails', async () => {
    db.reviewAttempt.findUnique.mockResolvedValue({ id: 'a1' });
    db.feedback.create.mockRejectedValue(new Error('database unavailable'));
    const res = await request(app).post('/feedback').send({
      problemId: 'p1',
      items: [{ text: 'Tighten the wording', type: 'To do' }],
      quality: 4,
    });
    expect(res.status).toBe(500);
    expect(res.body.id).toBeUndefined();
    expect(res.body.feedback).toBeUndefined();
  });
});

describe('review mutation failures', () => {
  it('returns no attempt id when the attempt cannot be recorded', async () => {
    db.reviewAttempt.create.mockRejectedValue(new Error('database unavailable'));
    const res = await request(app).post('/feedback/p1/attempt').send({ work: 'w', answer: '42' });
    expect(res.status).toBe(500);
    expect(res.body.attemptId).toBeUndefined();
    expect(res.body.score).toBeUndefined();
  });

  it('returns no re-grade when the appeal cannot be persisted', async () => {
    db.reviewAttempt.findFirst.mockResolvedValue({ ...attemptRow, problem: { ...attemptRow.problem, answer: '42' } });
    db.reviewAttempt.update.mockRejectedValue(new Error('database unavailable'));
    const res = await request(app).post('/feedback/attempts/a1/appeal').send({ reason: 'The answer was graded too strictly.' });
    expect(res.status).toBe(500);
    expect(res.body.score).toBeUndefined();
    expect(res.body.appealedAt).toBeUndefined();
  });
});
