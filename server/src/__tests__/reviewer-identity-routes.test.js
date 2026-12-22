// Route-level proof that reviewer names are available on review surfaces while
// contact details and effort metrics remain private. The real serializers are
// used; only the database and unrelated subsystems are mocked.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const state = vi.hoisted(() => ({ discord: vi.fn(), reviewerLookup: vi.fn() }));
const db = vi.hoisted(() => ({
  problem: { findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  problemRevision: { findFirst: vi.fn().mockResolvedValue(null) },
  $transaction: vi.fn((arg) => (typeof arg === 'function' ? arg(db) : Promise.all(arg))),
  feedback: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), count: vi.fn() },
  reviewAttempt: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
  organizationMembership: { findFirst: vi.fn(), findMany: vi.fn() },
  examProblem: { count: vi.fn() },
  notification: { create: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn(), count: vi.fn() },
  user: { findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn() },
  problemComment: { findMany: vi.fn() },
}));

vi.mock('../lib/db.js', () => ({ default: db, privilegedDb: db }));
vi.mock('../middleware/auth.js', () => ({
  authenticate: (req, _res, next) => {
    req.userId = req.headers['x-test-user'] || 'author';
    req.activeMembership = { role: 'manager' };
    req.activeOrganization = { id: 'org-1' };
    next();
  },
}));
vi.mock('../lib/organization.js', () => ({
  getCurrentOrganization: async () => ({ id: 'org-1' }),
  canAdministerContent: () => true,
  hasFeatureAccess: () => true,
  hasPermission: () => true,
}));
vi.mock('../lib/managementPolicy.js', () => ({
  getOrganizationManagementPolicy: () => ({ statusRules: {}, leaderboardPoints: {} }),
}));
vi.mock('../lib/problemDisplayStatus.js', () => ({ computeDisplayStatus: () => 'Idea' }));
vi.mock('../lib/problemAvailability.js', () => ({
  ACTIVE_WORK_PROBLEM_WHERE: {},
  isActiveWorkProblem: () => true,
}));
vi.mock('../lib/problemIds.js', () => ({
  problemLookupWhere: (id) => ({ id }),
  findProblemByLocator: async (db, id, query = {}) => {
    const { where, ...rest } = query;
    return db.problem.findFirst({ ...rest, where: { ...(where || {}), id } });
  },
  createProblemWithUniqueDisplayId: vi.fn(),
  assignMissingDisplayIds: async (_db, { problems }) => problems,
}));
vi.mock('../lib/billing.js', () => ({ assertPlanAllows: vi.fn(), assertPlanAllowsExport: vi.fn() }));
vi.mock('../lib/attachments.js', () => ({ checkAttachmentLimits: vi.fn() }));
vi.mock('../lib/archiveTags.js', () => ({ cleanArchiveTags: (tags) => tags }));
vi.mock('../lib/tierProgression.js', () => ({ maybePromoteToContributor: vi.fn() }));
vi.mock('../lib/staleReviewNotifier.js', () => ({ runStaleReviewSweep: vi.fn() }));
vi.mock('../lib/discord.js', () => ({
  sendDiscordNotification: state.discord,
  DISCORD_COLORS: { EMERALD: 1, CYAN: 2, INDIGO: 3 },
}));
vi.mock('../lib/eloEngine.js', () => ({ calculateInitialProblemElo: () => 1500 }));
vi.mock('../lib/feedbackQueue.js', () => ({ pickNextWork: vi.fn() }));
vi.mock('../lib/rateLimit.js', () => ({ checkRate: () => ({ allowed: true, resetMs: 0 }) }));
vi.mock('../lib/feedbackFilters.js', () => ({
  parseReviewPreferences: () => ({}),
  matchesReviewPreferences: () => true,
}));
vi.mock('../lib/notificationInbox.js', async (importOriginal) => ({
  ...(await importOriginal()),
  notifyFeedbackReviewer: vi.fn(),
}));

const { default: feedbackRouter } = await import('../routes/feedback.js');
const { default: problemRouter } = await import('../routes/problem.js');
const { default: userRouter } = await import('../routes/user.js');

const app = express()
  .use(express.json())
  .use('/feedback', feedbackRouter)
  .use('/problems', problemRouter)
  .use('/users', userRouter);

const createdAt = new Date('2026-11-01T10:00:00.000Z');
const gradedAt = new Date('2026-11-01T10:05:00.000Z');

const feedbackRow = {
  id: 'f1',
  problemId: 'p1',
  userId: 'reviewer-1',
  feedback: 'Tighten the lemma wording.',
  answer: '42',
  work: 'I reduced the equation.',
  timeSpent: 25,
  attemptsCount: 2,
  hintsUsed: 1,
  severity: 'minor',
  resolutionStatus: 'open',
  resolved: false,
  isEndorsement: false,
  createdAt,
  updatedAt: createdAt,
  user: {
    id: 'reviewer-1',
    firstName: 'Rae',
    lastName: 'Viewer',
    email: 'rae@example.test',
    initials: 'RV',
  },
};

const attemptRow = {
  id: 'a1',
  problemId: 'p1',
  userId: 'reviewer-1',
  user: { id: 'reviewer-1', firstName: 'Rae', lastName: 'Viewer', email: 'rae@example.test' },
  organizationId: 'org-1',
  work: 'I reduced the equation.',
  answer: '42',
  summary: 'Correct answer.',
  score: 1,
  status: 'graded',
  appealedAt: gradedAt,
  gradedAt,
  createdAt,
  updatedAt: createdAt,
  problem: {
    id: 'p1',
    displayId: 'P-1',
    authorId: 'author',
    latex: 'Find x',
    solution: 'SECRET-SOLUTION',
    answer: '42',
  },
};

const problemRow = {
  id: 'p1',
  displayId: 'P-1',
  organizationId: 'org-1',
  authorId: 'author',
  latex: 'Find x',
  solution: 'SECRET-SOLUTION',
  answer: '42',
  notes: 'SECRET-NOTES',
  sourceNotes: 'SECRET-SOURCE',
  stage: 'Idea',
  difficulty: '5',
  topics: ['Algebra'],
  author: { id: 'author', firstName: 'Ada', lastName: 'Lovelace', initials: 'AL' },
  officialPlacements: [],
  feedbacks: [feedbackRow],
  createdAt,
  updatedAt: createdAt,
};

beforeEach(() => {
  vi.clearAllMocks();
  state.discord.mockResolvedValue();
  db.problem.findFirst.mockResolvedValue({ id: 'p1', displayId: 'P-1', authorId: 'author', organizationId: 'org-1', answer: '42', answerCiphertext: null, stage: 'Idea', archiveStatus: 'Active' });
  db.problem.findMany.mockResolvedValue([problemRow]);
  db.problem.findUnique.mockResolvedValue(problemRow);
  db.problem.update.mockResolvedValue(problemRow);
  db.feedback.findFirst.mockResolvedValue(null);
  db.feedback.findMany.mockResolvedValue([feedbackRow]);
  db.feedback.create.mockImplementation(async ({ data }) => ({
    id: 'f-new',
    ...data,
    createdAt,
    user: { id: 'reviewer-1', firstName: 'Rae', lastName: 'Viewer' },
  }));
  db.feedback.count.mockResolvedValue(0);
  db.reviewAttempt.findUnique.mockResolvedValue({ id: 'a1' });
  db.reviewAttempt.findFirst.mockResolvedValue(attemptRow);
  db.organizationMembership.findFirst.mockResolvedValue({ id: 'm1' });
  db.organizationMembership.findMany.mockResolvedValue([]);
  db.examProblem.count.mockResolvedValue(0);
  db.problemComment.findMany.mockResolvedValue([]);
  db.notification.deleteMany.mockResolvedValue({ count: 0 });
  db.notification.findMany.mockResolvedValue([]);
  db.notification.count.mockResolvedValue(0);
  db.user.findUnique.mockResolvedValue({
    id: 'reviewer-1',
    email: 'rae@example.test',
    firstName: 'Rae',
    lastName: 'Viewer',
    initials: 'RV',
    problems: [problemRow],
    feedbacks: [feedbackRow],
  });
  db.user.findFirst.mockResolvedValue({
    id: 'reviewer-1',
    email: 'rae@example.test',
    firstName: 'Rae',
    lastName: 'Viewer',
    initials: 'RV',
    problems: [problemRow],
    feedbacks: [feedbackRow],
  });
});

describe('review thread identity', () => {
  it('shows the author review content and reviewer name without contact details or effort metrics', async () => {
    const res = await request(app).get('/feedback/problem/p1');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toHaveLength(1);
    const row = res.body[0];
    expect(row.feedback).toBe('Tighten the lemma wording.');
    expect(row.answer).toBe('42');
    expect(row.userId).toBe('reviewer-1');
    expect(row.user).toMatchObject({ id: 'reviewer-1', firstName: 'Rae', lastName: 'Viewer' });
    expect(row.user).not.toHaveProperty('email');
    expect(row).not.toHaveProperty('timeSpent');
    expect(row).not.toHaveProperty('attemptsCount');
    expect(row).not.toHaveProperty('hintsUsed');
    expect(row.createdAt).toBe(createdAt.toISOString());
    expect(row).not.toHaveProperty('updatedAt');
    expect(row.reviewerAnonymous).toBeUndefined();
    expect(JSON.stringify(res.body)).toContain('Rae');
    expect(JSON.stringify(res.body)).not.toMatch(/anonymous/i);
  });

  it('keeps every reviewer identifiable in the review thread', async () => {
    db.feedback.findFirst.mockResolvedValue({ id: 'mine' });
    db.feedback.findMany.mockResolvedValue([
      { ...feedbackRow, id: 'f-other', userId: 'reviewer-1', user: { id: 'reviewer-1', firstName: 'Rae', lastName: 'Viewer' } },
      { ...feedbackRow, id: 'f-mine', userId: 'reviewer-2', user: { id: 'reviewer-2', firstName: 'Other', lastName: 'Person' } },
    ]);
    const res = await request(app)
      .get('/feedback/problem/p1')
      .set('x-test-user', 'reviewer-2');
    expect(res.status).toBe(200);
    expect(res.body[0].userId).toBe('reviewer-1');
    expect(res.body[0].user.firstName).toBe('Rae');
    expect(res.body[1].userId).toBe('reviewer-2');
    expect(res.body[1].user.firstName).toBe('Other');
    expect(JSON.stringify(res.body)).not.toMatch(/anonymous/i);
  });

  it('includes reviewer names in the bulk problem list', async () => {
    const res = await request(app).get('/problems');
    expect(res.status).toBe(200);
    const row = res.body[0];
    expect(row.feedbacks).toHaveLength(1);
    expect(row.feedbacks[0].isEndorsement).toBe(false);
    expect(row.feedbacks[0].resolved).toBe(false);
    expect(row.feedbacks[0].resolutionStatus).toBe('open');
    expect(row.feedbacks[0].userId).toBe('reviewer-1');
    expect(row.feedbacks[0].user.firstName).toBe('Rae');
    expect(row.feedbacks[0].user).not.toHaveProperty('email');
    expect(row.feedbacks[0]).not.toHaveProperty('feedback');
    expect(row.feedbacks[0]).not.toHaveProperty('createdAt');
    const listQuery = db.problem.findMany.mock.calls[0][0];
    expect(listQuery.include.feedbacks.select.resolutionStatus).toBe(true);
    expect(listQuery.include.feedbacks.select.user.select.firstName).toBe(true);
    expect(row.notes).toBeUndefined();
    expect(row.sourceNotes).toBeUndefined();
    expect(JSON.stringify(res.body)).toContain('Rae');
  });

  it('keeps answer keys, solutions, notes and review threads out of /problems/my', async () => {
    const res = await request(app).get('/problems/my');
    expect(res.status).toBe(200);
    const row = res.body[0];
    expect(row.solution).toBeUndefined();
    expect(row.answer).toBeUndefined();
    expect(row.notes).toBeUndefined();
    expect(row.sourceNotes).toBeUndefined();
    expect(row.feedbacks).toEqual([
      {
        id: 'f1',
        problemId: 'p1',
        userId: 'reviewer-1',
        user: { id: 'reviewer-1', firstName: 'Rae', lastName: 'Viewer', initials: 'RV' },
        isEndorsement: false,
        resolved: false,
        resolutionStatus: 'open',
      },
    ]);
    expect(JSON.stringify(res.body)).not.toContain('SECRET-');
    expect(JSON.stringify(res.body)).toContain('Rae');
  });
});

describe('attempt read identity', () => {
  it('gives the author the grade and reviewer name without effort or appeal timestamps', async () => {
    const res = await request(app).get('/feedback/attempts/a1').set('x-test-user', 'author');
    expect(res.status).toBe(200);
    expect(res.body.score).toBe(1);
    expect(res.body.summary).toBe('Correct answer.');
    expect(res.body.userId).toBe('reviewer-1');
    expect(res.body.user.firstName).toBe('Rae');
    expect(res.body.user).not.toHaveProperty('email');
    expect(res.body).not.toHaveProperty('createdAt');
    expect(res.body).not.toHaveProperty('gradedAt');
    expect(res.body).not.toHaveProperty('appealedAt');
    expect(res.body.appealed).toBe(true);
    expect(res.body.reviewerAnonymous).toBeUndefined();
    expect(res.body.userId).toBe('reviewer-1');
    expect(JSON.stringify(res.body)).toContain('Rae');
  });

  it('still gives the reviewer their own attempt', async () => {
    const res = await request(app).get('/feedback/attempts/a1').set('x-test-user', 'reviewer-1');
    expect(res.status).toBe(200);
    expect(res.body.userId).toBe('reviewer-1');
    expect(res.body.gradedAt).toBeTruthy();
  });
});

describe('profile and outbound notification identity', () => {
  it('publishes another member’s review history without the note or reviewer internals', async () => {
    const res = await request(app).get('/users/reviewer-1').set('x-test-user', 'author');
    expect(res.status).toBe(200);
    expect(res.body.feedbacks).toHaveLength(1);
    const row = res.body.feedbacks[0];
    expect(row.problemId).toBe('p1');
    expect(row.resolved).toBe(false);
    expect(row).not.toHaveProperty('feedback');
    expect(row).not.toHaveProperty('answer');
    expect(row).not.toHaveProperty('work');
    expect(row).not.toHaveProperty('userId');
    expect(row).not.toHaveProperty('user');
    expect(JSON.stringify(row)).not.toContain('Tighten the lemma');
  });

  it('excludes reviewed stale prompts from inbox aggregate counts', async () => {
    const res = await request(app).get('/users/notifications?inbox=true');
    expect(res.status).toBe(200);

    const hidesReviewedPrompts = (where) => where.AND?.some((clause) =>
      clause.OR?.some((condition) => condition.type?.not === 'stale_review_prompt') &&
      clause.OR?.some((condition) => condition.problem?.is?.feedbacks?.none)
    );
    const listWhere = db.notification.findMany.mock.calls[0][0].where;
    expect(hidesReviewedPrompts(listWhere)).toBe(true);

    const countQueries = db.notification.count.mock.calls.map(([args]) => args.where);
    expect(countQueries.length).toBeGreaterThan(0);
    expect(countQueries.every(hidesReviewedPrompts)).toBe(true);
  });

  it('keeps a member’s own review history for that member', async () => {
    const res = await request(app).get('/users/reviewer-1').set('x-test-user', 'reviewer-1');
    expect(res.status).toBe(200);
    expect(res.body.feedbacks).toHaveLength(1);
    expect(res.body.feedbacks[0].userId).toBe('reviewer-1');
  });

  it('names the reviewer but does not publish solve time to Discord', async () => {
    const res = await request(app)
      .post('/feedback')
      .set('x-test-user', 'reviewer-1')
      .send({
        problemId: 'p1',
        items: [{ text: 'Tighten the wording', type: 'To do' }],
        quality: 4,
        timeSpent: 25,
      });
    expect(res.status).toBe(200);
    expect(state.discord).toHaveBeenCalled();
    const payload = state.discord.mock.calls[0][2];
    const serialized = JSON.stringify(payload);
    expect(serialized).toContain('Rae Viewer');
    expect(serialized).not.toContain('Solve Time');
    expect(serialized).not.toContain('Anonymous reviewer');
  });
});
