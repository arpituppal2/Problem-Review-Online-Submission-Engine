import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const { db, auth } = vi.hoisted(() => {
  const auth = { userId: 'reviewer-1', role: 'member' };
  const db = { feedback: { findMany: vi.fn() } };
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
  canAdministerContent: () => false,
  hasFeatureAccess: () => true,
  hasPermission: () => true,
}));
vi.mock('../lib/managementPolicy.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getOrganizationManagementPolicy: () => ({ statusRules: {} }),
  };
});

const { default: router } = await import('../routes/feedback.js');
const app = express().use(express.json()).use('/feedback', router);

const review = {
  id: 'f1',
  problemId: 'p1',
  userId: 'reviewer-1',
  feedback: 'The wording of part (b) is ambiguous.',
  answer: '',
  work: 'Reviewed the edge cases.',
  authorReply: null,
  previousComment: null,
  issueTags: ['unclear-wording'],
  severity: 'minor',
  resolutionStatus: 'open',
  resolved: true,
  needsReview: false,
  isEndorsement: false,
  rubric: null,
  createdAt: new Date('2026-11-01T10:00:00Z'),
  editedAt: null,
  problem: {
    id: 'p1',
    displayId: 'AL-0001',
    latex: 'Find the least prime divisor of $2^{16}+1$.',
    latexCiphertext: null,
    stage: 'Needs Review',
    endorsements: 0,
    feedbacks: [{ id: 'f1', resolved: true, isEndorsement: false }],
    officialPlacements: [],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  db.feedback.findMany.mockResolvedValue([review]);
});

describe('GET /feedback/my-feedback', () => {
  it("shows each reviewed problem's computed stage without its review thread", async () => {
    const res = await request(app).get('/feedback/my-feedback');

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].problem.displayId).toBe('AL-0001');
    expect(res.body[0].problem._displayStatus).toBe('Resolved');
    expect(res.body[0].problem.feedbacks).toBeUndefined();
    expect(res.body[0].problem.officialPlacements).toBeUndefined();
    expect(res.body[0].comment).toBe('The wording of part (b) is ambiguous.');
  });
});
