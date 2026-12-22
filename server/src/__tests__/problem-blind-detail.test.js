import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const { db, policy } = vi.hoisted(() => {
  const policy = { admin: true, editAny: true };
  const problem = {
    id: 'p1', displayId: 'P-1', organizationId: 'org-1', authorId: 'author',
    latex: 'Find x', solution: 'SECRET-SOLUTION', answer: 'SECRET-ANSWER',
    notes: 'SECRET-NOTES', stage: 'Idea', difficulty: 5,
    feedbacks: [{ id: 'f1', userId: 'other', feedback: 'SECRET-REVIEW', work: 'SECRET-WORK' }],
    officialPlacements: [], author: { firstName: 'Author' }, lastEditedBy: null,
  };
  const db = {
    problem: { findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
    feedback: { findFirst: vi.fn(), findMany: vi.fn() },
    reviewAttempt: { findFirst: vi.fn() },
    examProblem: { count: vi.fn(), findMany: vi.fn() },
    problemRevision: { findFirst: vi.fn(), create: vi.fn() },
    organizationMembership: { findMany: vi.fn() },
  };
  return { problem, db, policy };
});
vi.mock('../lib/db.js', () => ({ default: db, privilegedDb: db }));
vi.mock('../middleware/auth.js', () => ({ authenticate: (req, _res, next) => { req.userId = 'manager'; req.activeMembership = { role: 'manager' }; next(); } }));
vi.mock('../lib/organization.js', () => ({
  getCurrentOrganization: async () => ({ id: 'org-1' }),
  canAdministerContent: () => policy.admin,
  hasFeatureAccess: () => true,
  hasPermission: (_membership, _organization, key) =>
    key === 'content.editAny' ? policy.editAny : true,
}));
vi.mock('../lib/managementPolicy.js', () => ({ getOrganizationManagementPolicy: () => ({ statusRules: {} }) }));
vi.mock('../lib/problemDisplayStatus.js', () => ({ computeDisplayStatus: () => 'Idea' }));
vi.mock('../lib/secureRecords.js', () => ({ problemSecureData: (v) => v, serializeProblem: (v) => ({ ...v }) }));
vi.mock('../lib/problemIds.js', () => ({
  problemLookupWhere: (id) => ({ id }),
  findProblemByLocator: async (db, id, query = {}) => {
    const { where, ...rest } = query;
    return db.problem.findFirst({ ...rest, where: { ...(where || {}), id } });
  },
  createProblemWithUniqueDisplayId: vi.fn(),
}));
vi.mock('../lib/problemAvailability.js', () => ({ ACTIVE_WORK_PROBLEM_WHERE: {} }));
vi.mock('../lib/billing.js', () => ({ assertPlanAllows: vi.fn() }));
vi.mock('../lib/attachments.js', () => ({ checkAttachmentLimits: vi.fn() }));
vi.mock('../lib/archiveTags.js', () => ({ cleanArchiveTags: (v) => v }));
vi.mock('../lib/tierProgression.js', () => ({ maybePromoteToContributor: vi.fn() }));
vi.mock('../lib/staleReviewNotifier.js', () => ({ runStaleReviewSweep: vi.fn() }));
vi.mock('../lib/discord.js', () => ({ sendDiscordNotification: vi.fn(), DISCORD_COLORS: {} }));
vi.mock('../lib/eloEngine.js', () => ({ calculateInitialProblemElo: () => 1500 }));

const { default: router } = await import('../routes/problem.js');
const app = express().use(express.json()).use('/problems', router);

beforeEach(() => {
  vi.clearAllMocks();
  policy.admin = true;
  policy.editAny = true;
  db.problem.findFirst.mockImplementation(async () => ({
    id: 'p1', displayId: 'P-1', organizationId: 'org-1', authorId: 'author',
    latex: 'Find x', solution: 'SECRET-SOLUTION', answer: 'SECRET-ANSWER',
    notes: 'SECRET-NOTES', stage: 'Idea', difficulty: 5,
    feedbacks: [{ id: 'f1', userId: 'other', feedback: 'SECRET-REVIEW', work: 'SECRET-WORK' }],
    officialPlacements: [], author: { firstName: 'Author' }, lastEditedBy: null,
  }));
  db.feedback.findFirst.mockResolvedValue(null);
  db.reviewAttempt.findFirst.mockResolvedValue(null);
  db.problem.findUnique.mockResolvedValue({
    id: 'p1', displayId: 'P-1', organizationId: 'org-1', authorId: 'author',
    latex: 'Find x', solution: 'SECRET-SOLUTION', answer: 'SECRET-ANSWER',
    notes: 'SECRET-NOTES', stage: 'Idea', difficulty: 5,
    feedbacks: [{ id: 'f1', userId: 'other', feedback: 'SECRET-REVIEW', work: 'SECRET-WORK' }],
    officialPlacements: [], author: { firstName: 'Author' }, lastEditedBy: null,
  });
  db.problem.updateMany.mockResolvedValue({ count: 1 });
  db.problemRevision.create.mockResolvedValue({ id: 'rev-1', version: 1 });
  db.examProblem.count.mockResolvedValue(0);
  db.examProblem.findMany.mockResolvedValue([]);
  db.problemRevision.findFirst.mockResolvedValue(null);
  db.organizationMembership.findMany.mockResolvedValue([]);
});

describe('problem detail blind review', () => {
  it('lets a manager audit the review thread but not the solution or answer', async () => {
    const res = await request(app).get('/problems/p1');
    expect(res.status).toBe(200);
    expect(res.body.latex).toBe('Find x');
    expect(res.body.solution).toBeUndefined();
    expect(res.body.answer).toBeUndefined();
    expect(res.body._canSeeSolution).toBe(false);
    expect(res.body.feedbacks).toHaveLength(1);
    expect(res.body.feedbacks[0].feedback).toBe('SECRET-REVIEW');
    const payload = JSON.stringify(res.body);
    expect(payload).not.toContain('SECRET-SOLUTION');
    expect(payload).not.toContain('SECRET-ANSWER');
    expect(payload).not.toContain('SECRET-NOTES');
  });

  it('accepts content.editAny as thread access without the key', async () => {
    policy.admin = false;
    const res = await request(app).get('/problems/p1');
    expect(res.status).toBe(200);
    expect(res.body.feedbacks[0].feedback).toBe('SECRET-REVIEW');
    expect(res.body.solution).toBeUndefined();
    expect(res.body.answer).toBeUndefined();
  });

  it('marks the key readable after a manager review and returns it only on reveal', async () => {
    db.feedback.findFirst.mockResolvedValue({ id: 'mine' });
    const hidden = await request(app).get('/problems/p1');
    expect(hidden.status).toBe(200);
    expect(hidden.body.solution).toBeUndefined();
    expect(hidden.body._canReadKey).toBe(true);
    expect(hidden.body._canSeeSolution).toBe(false);

    const res = await request(app).get('/problems/p1?reveal=1&field=solution');
    expect(res.status).toBe(200);
    expect(res.body.solution).toBe('SECRET-SOLUTION');
    expect(res.body._canSeeSolution).toBe(true);
  });

  it('reveals the key on request after an attempt without exposing the review thread to an ordinary reviewer', async () => {
    policy.admin = false;
    policy.editAny = false;
    db.reviewAttempt.findFirst.mockResolvedValue({ id: 'attempt-1' });
    const res = await request(app).get('/problems/p1?reveal=1');
    expect(res.status).toBe(200);
    expect(res.body.solution).toBe('SECRET-SOLUTION');
    expect(res.body.answer).toBe('SECRET-ANSWER');
    expect(res.body.feedbacks).toEqual([]);
    expect(res.body._canSeeSolution).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain('SECRET-REVIEW');
  });

  it('hands the key to an ordinary reviewer who explicitly asks for it without the thread', async () => {
    policy.admin = false;
    policy.editAny = false;
    const res = await request(app).get('/problems/p1?reveal=1');
    expect(res.status).toBe(200);
    expect(res.body.answer).toBe('SECRET-ANSWER');
    expect(res.body.solution).toBe('SECRET-SOLUTION');
    expect(res.body.solutionHidden).toBe(false);
    // The review thread is still not part of that reveal.
    expect(res.body.feedbacks).toEqual([]);
    expect(JSON.stringify(res.body)).not.toContain('SECRET-REVIEW');
  });

  it('refuses a blind editor’s write to the answer or solution', async () => {
    const res = await request(app).put('/problems/p1').send({ solution: 'OVERWRITE' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('BLIND_REVIEW_FIELD_LOCKED');
    expect(db.problem.updateMany).not.toHaveBeenCalled();
  });

  it('accepts a statement-only save and keeps the hidden key out of the ack', async () => {
    const res = await request(app).put('/problems/p1').send({ latex: 'Find y' });
    expect(res.status).toBe(200);
    expect(db.problem.updateMany).toHaveBeenCalledTimes(1);
    const updateData = db.problem.updateMany.mock.calls[0][0].data;
    expect(updateData.latex).toBe('Find y');
    expect(updateData.solution).toBeUndefined();
    expect(res.body.solution).toBeUndefined();
    expect(res.body.answer).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('SECRET-SOLUTION');
  });

  it('lets an editor who has reviewed change the solution', async () => {
    db.feedback.findFirst.mockResolvedValue({ id: 'mine' });
    const res = await request(app).put('/problems/p1').send({ solution: 'NEW-KEY' });
    expect(res.status).toBe(200);
    expect(db.problem.updateMany.mock.calls[0][0].data.solution).toBe('NEW-KEY');
  });

  it('lets the author reveal their own problem without a review lookup', async () => {
    db.problem.findFirst.mockResolvedValue({
      id: 'p1', organizationId: 'org-1', authorId: 'manager', latex: 'Find x', solution: 'MY-SOLUTION', answer: 'MY-ANSWER',
      feedbacks: [], officialPlacements: [], stage: 'Idea', difficulty: 5,
    });
    const res = await request(app).get('/problems/p1?reveal=1&field=solution');
    expect(res.status).toBe(200);
    expect(res.body.solution).toBe('MY-SOLUTION');
    expect(db.feedback.findFirst).not.toHaveBeenCalled();
  });
});
