import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { readEncrypted } from '../lib/security.js';

const { db, auth } = vi.hoisted(() => {
  const auth = { userId: 'reviewer-1', role: 'member' };
  const db = {
    reviewAttempt: { findUnique: vi.fn(), findMany: vi.fn() },
    feedback: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
    },
    problem: { update: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn() },
    problemRevision: { findFirst: vi.fn().mockResolvedValue(null) },
    $transaction: vi.fn((arg) => (typeof arg === 'function' ? arg(db) : Promise.all(arg))),
    notification: { create: vi.fn() },
  };
  return { db, auth };
});

vi.mock('../lib/db.js', () => ({ default: db, privilegedDb: db }));
vi.mock('../middleware/auth.js', () => ({
  authenticate: (req, _res, next) => {
    req.userId = auth.userId;
    req.activeMembership = { role: auth.role };
    next();
  },
}));
vi.mock('../lib/organization.js', () => ({
  getCurrentOrganization: async () => ({ id: 'org-1' }),
  canAdministerContent: () => auth.role === 'manager',
  hasFeatureAccess: () => true,
  hasPermission: () => true,
}));
vi.mock('../lib/managementPolicy.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, getOrganizationManagementPolicy: () => ({ statusRules: {} }) };
});
vi.mock('../lib/notifications.js', () => ({}));

const { default: router } = await import('../routes/feedback.js');
const app = express().use(express.json()).use('/feedback', router);

const row = (overrides = {}) => ({
  id: 'f1',
  problemId: 'p1',
  userId: 'reviewer-1',
  feedback: 'Part (b) is ambiguous.',
  answer: '42',
  work: 'Work',
  issueTags: [],
  severity: 'needs_edit',
  resolutionStatus: 'open',
  resolved: false,
  needsReview: true,
  isEndorsement: false,
  rubric: null,
  previousComment: null,
  ratings: {},
  createdAt: new Date('2026-11-01T10:00:00Z'),
  editedAt: null,
  problem: { id: 'p1', organizationId: 'org-1', authorId: 'author-1', endorsements: 0, solveCount: 1 },
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  auth.userId = 'reviewer-1';
  auth.role = 'member';
  db.feedback.findUnique.mockResolvedValue(row());
  db.feedback.update.mockImplementation(async ({ data }) => ({ ...row(), ...data }));
  const problem = {
    id: 'p1',
    organizationId: 'org-1',
    authorId: 'author-1',
    stage: 'Needs Review',
    endorsements: 0,
    solveCount: 1,
    officialPlacements: [],
  };
  db.problem.findFirst.mockResolvedValue(problem);
  db.problem.findUnique.mockResolvedValue(problem);
  db.feedback.count.mockResolvedValue(0);
});

describe('rubric on a review', () => {
  it('stores the four judged dimensions on submit', async () => {
    db.reviewAttempt.findUnique.mockResolvedValue({ id: 'a1' });
    db.feedback.findFirst.mockResolvedValue(null);
    db.feedback.findMany.mockResolvedValue([]);
    db.feedback.create.mockImplementation(async ({ data }) => row({ ...data, id: 'new' }));

    const res = await request(app).post('/feedback').send({
      problemId: 'p1',
      work: 'My attempt',
      answer: '42',
      items: [{ text: 'Check part (b).', type: 'To do' }],
      quality: 3,
      rubric: { correctness: 'pass', clarity: 'concern', difficulty_fit: 'pass', originality: 'pass' },
    });

    expect(res.status).toBe(200);
    expect(db.feedback.create.mock.calls[0][0].data.rubric).toEqual({
      correctness: 'pass',
      clarity: 'concern',
      difficulty_fit: 'pass',
      originality: 'pass',
    });
  });

  it('rejects rubric values the bank cannot interpret', async () => {
    const res = await request(app)
      .patch('/feedback/f1')
      .send({ rubric: { clarity: 'meh' } });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_RUBRIC');
  });

  it('lets a reviewer amend the rubric and keeps the replaced comment', async () => {
    const res = await request(app)
      .patch('/feedback/f1')
      .send({ comment: 'Part (b) has two valid readings.', rubric: { clarity: 'pass' } });

    expect(res.status).toBe(200);
    const { data } = db.feedback.update.mock.calls[0][0];
    expect(data.rubric).toEqual({ clarity: 'pass' });
    // The replaced wording is stored through the same secure-record path as
    // the comment itself, so the ciphertext companion is the proof it was kept.
    expect(readEncrypted(data, 'previousComment', 'previousCommentCiphertext', null)).toBe(
      'Part (b) is ambiguous.'
    );
    expect(readEncrypted(data, 'feedback', 'feedbackCiphertext', '')).toBe(
      'Part (b) has two valid readings.'
    );
  });

  it('keeps no prior wording when the text did not change', async () => {
    await request(app).patch('/feedback/f1').send({ rubric: { correctness: 'fail' } });

    const { data } = db.feedback.update.mock.calls[0][0];
    expect(data.previousComment).toBeUndefined();
  });
});

describe('GET /feedback/problem/:id/attempt-stats', () => {
  it('refuses stats until the reviewer has submitted their own attempt', async () => {
    db.reviewAttempt.findUnique.mockResolvedValue(null);
    const res = await request(app).get('/feedback/problem/p1/attempt-stats');

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ATTEMPT_REQUIRED');
  });

  it('clusters the wrong answers other test-solvers typed', async () => {
    db.reviewAttempt.findUnique.mockResolvedValue({ id: 'a1' });
    db.reviewAttempt.findMany.mockResolvedValue([
      { answer: '42', score: 1 },
      { answer: '41', score: 0 },
      { answer: '$41$', score: 0 },
      { answer: '7', score: 0 },
      { answer: '  ', score: 0 },
    ]);

    const res = await request(app).get('/feedback/problem/p1/attempt-stats');

    expect(res.status).toBe(200);
    expect(res.body.attempts).toBe(5);
    expect(res.body.solved).toBe(1);
    expect(res.body.wrongAnswers[0]).toEqual({ answer: '41', count: 2 });
    expect(res.body.wrongAnswers[1]).toEqual({ answer: '7', count: 1 });
  });
});

describe('DELETE /feedback/:id — withdrawing a review', () => {
  it('removes an open report the reviewer wrote', async () => {
    db.feedback.delete.mockResolvedValue({});

    const res = await request(app).delete('/feedback/f1');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, problemId: 'p1' });
    expect(db.feedback.delete).toHaveBeenCalledWith({ where: { id: 'f1' } });
  });

  it('will not withdraw someone else’s review', async () => {
    auth.userId = 'reviewer-2';
    const res = await request(app).delete('/feedback/f1');

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('NOT_AUTHORIZED_TO_WITHDRAW_THIS_FEEDBACK');
    expect(db.feedback.delete).not.toHaveBeenCalled();
  });

  it('will not withdraw a review the author already resolved', async () => {
    db.feedback.findUnique.mockResolvedValue(row({ resolved: true }));
    const res = await request(app).delete('/feedback/f1');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CANNOT_WITHDRAW_RESOLVED_FEEDBACK');
  });

  it('will not withdraw an endorsement', async () => {
    db.feedback.findUnique.mockResolvedValue(row({ isEndorsement: true }));
    const res = await request(app).delete('/feedback/f1');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CANNOT_WITHDRAW_ENDORSEMENT');
  });
});
