import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const { db, auth, policy, proposal, discord, createProblem } = vi.hoisted(() => {
  const auth = { userId: 'author-9', role: 'member' };
  const policy = { admin: false };
  const proposal = {
    proposedElo: 2050,
    confidence: 0.72,
    explanation: 'The solution is mid-AIME.',
    source: 'ai',
  };
  const discord = vi.fn();
  const createProblem = vi.fn();
  const db = {
    problem: { findFirst: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
    user: { findUnique: vi.fn() },
    scoutThread: { findMany: vi.fn() },
    scoutMessage: { update: vi.fn() },
    eloAppeal: {
      count: vi.fn(),
      create: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
  };
  return { db, auth, policy, proposal, discord, createProblem };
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
  ensureOrganizationTopics: vi.fn(async () => {}),
  canAdministerContent: () => policy.admin,
  hasFeatureAccess: () => true,
  hasPermission: () => true,
}));
vi.mock('../lib/managementPolicy.js', () => ({
  getOrganizationManagementPolicy: () => ({ statusRules: {} }),
}));
vi.mock('../lib/problemDisplayStatus.js', () => ({ computeDisplayStatus: () => 'Endorsed' }));
vi.mock('../lib/secureRecords.js', () => ({
  problemSecureData: (value) => value,
  serializeProblem: (value) => ({ ...value }),
}));
vi.mock('../lib/problemIds.js', () => ({
  problemLookupWhere: (id) => ({ id }),
  findProblemByLocator: async (client, id, query = {}) => {
    const { where, ...rest } = query;
    return client.problem.findFirst({ ...rest, where: { ...(where || {}), id } });
  },
  createProblemWithUniqueDisplayId: createProblem,
}));
vi.mock('../lib/problemAvailability.js', () => ({ ACTIVE_WORK_PROBLEM_WHERE: {} }));
vi.mock('../lib/problemDuplicates.js', () => ({ canonicalStatementHash: () => '' }));
vi.mock('../lib/problemBaselineRevision.js', () => ({
  CREATED_REVISION_KIND: 'created',
  recordCreatedRevision: vi.fn(async () => {}),
}));
vi.mock('../lib/searchIndex.js', () => ({ indexProblemSearch: vi.fn(async () => {}) }));
vi.mock('../lib/billing.js', () => ({ assertPlanAllows: vi.fn() }));
vi.mock('../lib/attachments.js', () => ({ checkAttachmentLimits: vi.fn() }));
vi.mock('../lib/archiveTags.js', () => ({ cleanArchiveTags: (value) => value }));
vi.mock('../lib/tierProgression.js', () => ({ maybePromoteToContributor: vi.fn() }));
vi.mock('../lib/staleReviewNotifier.js', () => ({ runStaleReviewSweep: vi.fn() }));
vi.mock('../lib/discord.js', () => ({ sendDiscordNotification: discord, DISCORD_COLORS: {} }));
vi.mock('../lib/eloEngine.js', () => ({ calculateInitialProblemElo: () => 1500 }));
vi.mock('../lib/eloAppeal.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, generateEloAppeal: vi.fn(async () => proposal) };
});

const { generateEloAppeal } = await import('../lib/eloAppeal.js');
const { default: router } = await import('../routes/problem.js');
const app = express().use(express.json()).use('/problems', router);

const REASON =
  'The statement needs two substitutions and a parity check, which places it with the mid-AIME problems rather than the current rating.';

const problem = () => ({
  id: 'p1',
  displayId: 'RV-0001',
  organizationId: 'org-1',
  authorId: 'author-9',
  latex: 'Find the minimum.',
  solution: 'Use AM-GM.',
  answer: '3/2',
  difficulty: '6',
  topics: ['Algebra'],
  stage: 'Endorsed',
  eloRating: 1938,
  eloConfidence: 0.65,
  author: { authorElo: 1700, solveCount: 3 },
  feedbacks: [],
});

beforeEach(() => {
  vi.clearAllMocks();
  auth.userId = 'author-9';
  auth.role = 'member';
  policy.admin = false;
  db.problem.findFirst.mockResolvedValue(problem());
  db.problem.updateMany.mockResolvedValue({ count: 1 });
  db.problem.findUnique.mockResolvedValue({ id: 'p1', eloRating: 2050, eloConfidence: 0.85 });
  db.eloAppeal.count.mockResolvedValue(0);
  db.eloAppeal.updateMany.mockResolvedValue({ count: 1 });
  db.eloAppeal.create.mockImplementation(async ({ data }) => ({
    id: 'appeal-1',
    createdAt: new Date('2026-11-26T10:00:00Z'),
    ...data,
  }));
  db.eloAppeal.findFirst.mockResolvedValue({
    id: 'appeal-1',
    problemId: 'p1',
    requestedById: 'author-9',
    status: 'pending',
    direction: 'higher',
    baseElo: 1938,
    proposedElo: 2050,
    confidence: 0.72,
    explanation: 'The solution is mid-AIME.',
  });
  db.eloAppeal.update.mockImplementation(async ({ data }) => ({
    id: 'appeal-1',
    problemId: 'p1',
    requestedById: 'author-9',
    direction: 'higher',
    baseElo: 1938,
    proposedElo: 2050,
    confidence: 0.72,
    explanation: 'The solution is mid-AIME.',
    ...data,
  }));
});

describe('POST /problems/:id/elo-appeals', () => {
  it('refuses a reason under 100 characters without generating anything', async () => {
    const res = await request(app)
      .post('/problems/p1/elo-appeals')
      .send({ direction: 'higher', reason: 'It feels too low.' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('ELO_APPEAL_REASON_TOO_SHORT');
    expect(generateEloAppeal).not.toHaveBeenCalled();
    expect(db.eloAppeal.create).not.toHaveBeenCalled();
  });

  it('stores the generated proposal without touching the problem rating', async () => {
    const res = await request(app)
      .post('/problems/p1/elo-appeals')
      .send({ direction: 'higher', reason: REASON });

    expect(res.status).toBe(201);
    expect(res.body.appeal).toMatchObject({
      id: 'appeal-1',
      proposedElo: 2050,
      confidence: 0.72,
      explanation: 'The solution is mid-AIME.',
      status: 'pending',
      baseElo: 1938,
    });
    expect(generateEloAppeal).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'p1', latex: 'Find the minimum.' }),
      expect.objectContaining({ direction: 'higher', currentElo: 1938 })
    );
    const { data } = db.eloAppeal.create.mock.calls[0][0];
    expect(data).toMatchObject({
      problemId: 'p1',
      requestedById: 'author-9',
      direction: 'higher',
      proposedElo: 2050,
      confidence: 0.72,
      baseElo: 1938,
    });
    expect(db.problem.updateMany).not.toHaveBeenCalled();
  });
});

describe('POST /problems/:id/elo-appeals/:appealId/decide', () => {
  it('approves the stored proposal and writes the rating', async () => {
    const res = await request(app)
      .post('/problems/p1/elo-appeals/appeal-1/decide')
      .send({ decision: 'approve' });

    expect(res.status).toBe(200);
    expect(res.body.problem).toMatchObject({ id: 'p1', eloRating: 2050, eloConfidence: 0.72 });
    expect(db.problem.updateMany).toHaveBeenCalledWith({
      where: { id: 'p1', eloRating: 1938 },
      data: { eloRating: 2050, eloConfidence: 0.72 },
    });
    expect(db.eloAppeal.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'appeal-1', status: 'pending' },
        data: expect.objectContaining({ status: 'approved', appliedElo: 2050 }),
      })
    );
  });

  it('rejects without writing the rating', async () => {
    const res = await request(app)
      .post('/problems/p1/elo-appeals/appeal-1/decide')
      .send({ decision: 'reject' });

    expect(res.status).toBe(200);
    expect(res.body.appeal.status).toBe('rejected');
    expect(db.problem.updateMany).not.toHaveBeenCalled();
    expect(db.eloAppeal.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'appeal-1' },
        data: expect.objectContaining({ status: 'rejected', decidedById: 'author-9' }),
      })
    );
  });

  it('refuses to apply a proposal generated against a different rating', async () => {
    db.problem.findFirst.mockResolvedValue({ ...problem(), eloRating: 1940 });

    const res = await request(app)
      .post('/problems/p1/elo-appeals/appeal-1/decide')
      .send({ decision: 'approve' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ELO_APPEAL_STALE');
    expect(db.problem.updateMany).not.toHaveBeenCalled();
    expect(db.eloAppeal.updateMany).toHaveBeenCalledWith({
      where: { id: 'appeal-1', status: 'pending' },
      data: { status: 'superseded' },
    });
  });
});

describe('POST /problems new problem Discord dispatch', () => {
  beforeEach(() => {
    discord.mockResolvedValue(undefined);
    createProblem.mockResolvedValue({ id: 'new-problem' });
    db.user.findUnique.mockResolvedValue({
      id: 'author-9',
      firstName: 'Ada',
      lastName: 'Lovelace',
      initials: 'AL',
      authorElo: 1500,
      solveCount: 0,
    });
    db.problem.findFirst.mockResolvedValue(null);
    db.scoutThread.findMany.mockResolvedValue([]);
    db.scoutMessage.update.mockResolvedValue({});
    db.problem.findUnique.mockResolvedValue({
      id: 'new-problem',
      displayId: 'AU-0085',
      organizationId: 'org-1',
      authorId: 'author-9',
      latex: 'Find x.',
      solution: 'CONFIDENTIAL_SOLUTION',
      answer: '42',
      difficulty: '5',
      topics: ['Algebra'],
      author: { firstName: 'Ada', lastName: 'Lovelace', initials: 'AL' },
    });
  });

  it('dispatches a metadata-only newProblems event after creating a problem', async () => {
    const res = await request(app).post('/problems').send({
      latex: 'Find x.',
      solution: 'CONFIDENTIAL_SOLUTION',
      answer: '42',
      difficulty: '5',
      topics: ['Algebra'],
    });

    expect(res.status).toBe(200);
    expect(discord).toHaveBeenCalledTimes(1);
    expect(discord).toHaveBeenCalledWith(
      db,
      'org-1',
      expect.objectContaining({
        event: 'newProblems',
        title: 'New Problem Proposed: [AU-0085]',
        fields: expect.arrayContaining([
          expect.objectContaining({ name: 'Difficulty', value: '5' }),
          expect.objectContaining({ name: 'Tags', value: 'Algebra' }),
        ]),
      })
    );
    const notification = discord.mock.calls[0][2];
    expect(JSON.stringify(notification)).not.toContain('Find x.');
    expect(JSON.stringify(notification)).not.toContain('CONFIDENTIAL_SOLUTION');
    expect(JSON.stringify(notification)).not.toContain('42');
  });

  it('moves Write Problem Scout questions to the new problem after publishing', async () => {
    db.scoutThread.findMany.mockResolvedValue([
      {
        id: 'thread-1',
        messages: [
          {
            id: 'question-1',
            trace: {
              context: {
                page: '/write',
                draft: { draftId: 'draft-9', latex: 'Old wording' },
              },
            },
          },
          {
            id: 'question-2',
            trace: { context: { page: '/write', draft: { draftId: 'other', latex: 'Other' } } },
          },
        ],
      },
    ]);

    const res = await request(app).post('/problems').send({
      latex: 'Find y.',
      solution: 'A different secret solution.',
      answer: '7',
      difficulty: '6',
      topics: ['Geometry'],
      sourceDraftKeys: ['draft-9'],
    });

    expect(res.status).toBe(200);
    expect(db.scoutThread.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'author-9', organizationId: 'org-1' },
    }));
    expect(db.scoutMessage.update).toHaveBeenCalledTimes(1);
    expect(db.scoutMessage.update).toHaveBeenCalledWith({
      where: { id: 'question-1' },
      data: {
        trace: {
          context: {
            page: '/problem/new-problem',
            problemId: 'new-problem',
            problemDisplayId: 'AU-0085',
            displayId: 'AU-0085',
          },
        },
      },
    });
  });
});
