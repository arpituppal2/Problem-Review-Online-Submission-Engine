import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const { db, auth } = vi.hoisted(() => {
  const auth = { userId: 'reviewer-1', role: 'member', access: true };
  const db = { problem: { findFirst: vi.fn() } };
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
  hasFeatureAccess: (_membership, _org, key) =>
    auth.access && (key === 'feedback' || key === 'inventory'),
  hasPermission: () => true,
}));
vi.mock('../lib/managementPolicy.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getOrganizationManagementPolicy: () => ({ statusRules: { endorsementThreshold: 1 } }),
  };
});
vi.mock('../lib/problemIds.js', () => ({
  problemLookupWhere: (id) => ({ OR: [{ id }, { displayId: id }] }),
  findProblemByLocator: async (db, id, query = {}) => {
    const { where, ...rest } = query;
    return db.problem.findFirst({ ...rest, where: { ...(where || {}), id } });
  },
  createProblemWithUniqueDisplayId: vi.fn(),
}));
vi.mock('../lib/problemAvailability.js', () => ({ ACTIVE_WORK_PROBLEM_WHERE: {} }));
vi.mock('../lib/secureRecords.js', () => ({ problemSecureData: (v) => v, serializeProblem: (v) => v }));
vi.mock('../lib/billing.js', () => ({ assertPlanAllows: vi.fn() }));
vi.mock('../lib/attachments.js', () => ({ checkAttachmentLimits: vi.fn() }));
vi.mock('../lib/archiveTags.js', () => ({ cleanArchiveTags: (v) => v }));
vi.mock('../lib/tierProgression.js', () => ({ maybePromoteToContributor: vi.fn() }));
vi.mock('../lib/staleReviewNotifier.js', () => ({ runStaleReviewSweep: vi.fn() }));
vi.mock('../lib/discord.js', () => ({ sendDiscordNotification: vi.fn(), DISCORD_COLORS: {} }));
vi.mock('../lib/eloEngine.js', () => ({ calculateInitialProblemElo: () => 1500 }));

const { default: router } = await import('../routes/problem.js');
const app = express().use(express.json()).use('/problems', router);

const problemRow = (overrides = {}) => ({
  id: 'p1',
  authorId: 'author-1',
  stage: 'Idea',
  endorsements: 0,
  archiveStatus: 'Active',
  archiveReason: null,
  feedbacks: [],
  officialPlacements: [],
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  auth.userId = 'reviewer-1';
  auth.role = 'member';
});

describe('GET /problems/:id/transitions', () => {
  it('gives a reviewer the review edge and no archive edge', async () => {
    db.problem.findFirst.mockResolvedValue(problemRow({ feedbacks: [{ resolved: true, isEndorsement: false }] }));
    const res = await request(app).get('/problems/p1/transitions');
    expect(res.status).toBe(200);
    expect(res.body.stage).toBe('Resolved');
    expect(res.body.role).toBe('reviewer');
    expect(res.body.allowed).toEqual(['feedback.leave', 'feedback.endorse']);
    expect(res.body.requirement).toBe('Needs 1 more endorsement (threshold 1).');
  });

  it('gives the author the resolve edge on their own reported problem', async () => {
    auth.userId = 'author-1';
    db.problem.findFirst.mockResolvedValue(problemRow({ feedbacks: [{ resolved: false, isEndorsement: false }] }));
    const res = await request(app).get('/problems/p1/transitions');
    expect(res.status).toBe(200);
    expect(res.body.stage).toBe('Needs Review');
    expect(res.body.role).toBe('author');
    expect(res.body.allowed).toEqual(['feedback.resolve', 'problem.archive']);
    expect(res.body.blockers).toEqual(['1 unresolved report']);
  });

  it('does not offer a manager the review edge on their own problem', async () => {
    auth.userId = 'author-1';
    auth.role = 'manager';
    db.problem.findFirst.mockResolvedValue(
      problemRow({
        stage: 'Endorsed',
        endorsements: 1,
        feedbacks: [{ resolved: true, isEndorsement: true }],
      })
    );
    const res = await request(app).get('/problems/p1/transitions');
    expect(res.status).toBe(200);
    expect(res.body.role).toBe('director');
    expect(res.body.allowed).not.toContain('feedback.leave');
  });

  it('gives a manager every edge that is open in the current state', async () => {
    auth.userId = 'manager-1';
    auth.role = 'manager';
    db.problem.findFirst.mockResolvedValue(problemRow({ stage: 'Archived', archiveStatus: 'Archived' }));
    const res = await request(app).get('/problems/p1/transitions');
    expect(res.status).toBe(200);
    expect(res.body.role).toBe('director');
    expect(res.body.allowed).toEqual(['problem.restore', 'problem.placement']);
    expect(res.body.stage).toBe('Archived');
  });

  it('404s an unknown problem', async () => {
    db.problem.findFirst.mockResolvedValue(null);
    expect((await request(app).get('/problems/nope/transitions')).status).toBe(404);
  });

  it('403s a caller with no bank access', async () => {
    auth.userId = 'stranger';
    auth.access = false;
    db.problem.findFirst.mockResolvedValue(problemRow());
    const res = await request(app).get('/problems/p1/transitions');
    expect(res.status).toBe(403);
    expect(res.body.role).toBeUndefined();
    auth.access = true;
  });
});
