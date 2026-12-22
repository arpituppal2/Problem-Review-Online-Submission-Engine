import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const { db, auth } = vi.hoisted(() => {
  const auth = { userId: 'reviewer-1', role: 'member' };
  const db = {
    feedback: { findUnique: vi.fn(), update: vi.fn() },
    problem: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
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
  return {
    ...actual,
    getOrganizationManagementPolicy: () => ({ statusRules: {} }),
  };
});

const { default: router } = await import('../routes/feedback.js');
const app = express().use(express.json()).use('/feedback', router);

const row = (overrides = {}) => ({
  id: 'f1',
  problemId: 'p1',
  userId: 'reviewer-1',
  feedback: 'The wording of part (b) is ambiguous.',
  answer: '42',
  issueTags: ['unclear-wording'],
  severity: 'minor',
  resolutionStatus: 'open',
  resolved: false,
  needsReview: true,
  isEndorsement: false,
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
  db.problem.findUnique.mockResolvedValue({
    id: 'p1',
    organizationId: 'org-1',
    authorId: 'author-1',
    stage: 'Needs Review',
    endorsements: 0,
    solveCount: 1,
    feedbacks: [],
  });
  db.problem.updateMany.mockResolvedValue({ count: 1 });
});

describe('PATCH /feedback/:id — amending a review', () => {
  it('lets the reviewer rewrite their own open review and stamps the edit', async () => {
    const res = await request(app)
      .patch('/feedback/f1')
      .send({ comment: 'Part (b) has two readings; the second is also true.' });

    expect(res.status).toBe(200);
    const { data } = db.feedback.update.mock.calls[0][0];
    expect(data.editedAt).toBeInstanceOf(Date);
    expect(res.body.editedAt).toBeTruthy();
    expect(res.body.userId).toBe('reviewer-1');
  });

  it('persists tags and severity alongside the text', async () => {
    await request(app)
      .patch('/feedback/f1')
      .send({ comment: 'Fixed the ambiguity.', issueTags: ['unclear-wording', 'missing-case'], severity: 'major' });

    const { data } = db.feedback.update.mock.calls[0][0];
    expect(data.issueTags).toEqual(['unclear-wording', 'missing-case']);
    expect(data.severity).toBe('major');
  });

  it('replaces the optional scores and keeps Scout’s assessment', async () => {
    db.feedback.findUnique.mockResolvedValue(
      row({
        ratings: { creativity: 3, quality: 4, difficulty: 5, scout: { verdict: 'correct' } },
      })
    );
    const res = await request(app)
      .patch('/feedback/f1')
      .send({ ratings: { creativity: 6, quality: 7, difficulty: 9 } });

    expect(res.status).toBe(200);
    const { data } = db.feedback.update.mock.calls[0][0];
    expect(data.ratings).toEqual({
      creativity: 6,
      quality: 7,
      difficulty: 9,
      scout: { verdict: 'correct' },
    });
  });

  it('can clear every optional score after filing', async () => {
    db.feedback.findUnique.mockResolvedValue(
      row({ ratings: { creativity: 3, quality: 4, difficulty: 5 } })
    );
    await request(app).patch('/feedback/f1').send({ ratings: {} });

    const { data } = db.feedback.update.mock.calls[0][0];
    expect(data.ratings).toEqual({});
  });

  it('strips the internal item marker from an edited note', async () => {
    db.feedback.findUnique.mockResolvedValue(
      row({ feedback: '[To do] Tighten the wording.' })
    );
    const res = await request(app)
      .patch('/feedback/f1')
      .send({ comment: '[To do] Tighten the wording and the key.' });

    expect(res.status).toBe(200);
    expect(res.body.feedback).toBe('Tighten the wording and the key.');
  });

  it('lets the reviewer amend a review after it has been resolved', async () => {
    db.feedback.findUnique.mockResolvedValue(row({ resolved: true }));
    const res = await request(app).patch('/feedback/f1').send({ comment: 'Let me reword this.' });

    expect(res.status).toBe(200);
    expect(db.feedback.update).toHaveBeenCalled();
    expect(db.feedback.update.mock.calls[0][0].data.editedAt).toBeInstanceOf(Date);
  });

  it('turns a needs-work review into an endorsement and back', async () => {
    const endorsed = await request(app).patch('/feedback/f1').send({ isEndorsement: true });
    expect(endorsed.status).toBe(200);
    expect(endorsed.body.isEndorsement).toBe(true);
    expect(endorsed.body.needsReview).toBe(false);
    expect(db.problem.update).toHaveBeenCalled();

    db.feedback.findUnique.mockResolvedValue(
      row({ isEndorsement: true, needsReview: false, revisionId: 'rev-1' })
    );
    const reopened = await request(app).patch('/feedback/f1').send({ isEndorsement: false });
    expect(reopened.status).toBe(200);
    expect(reopened.body.isEndorsement).toBe(false);
    expect(reopened.body.needsReview).toBe(true);
    expect(db.problem.updateMany).toHaveBeenCalled();
  });

  it("refuses another reviewer's review", async () => {
    auth.userId = 'reviewer-2';
    const res = await request(app).patch('/feedback/f1').send({ comment: 'Not mine to edit.' });

    expect(res.status).toBe(403);
    expect(res.body.error?.code).toBe('NOT_AUTHORIZED_TO_EDIT_THIS_FEEDBACK');
    expect(db.feedback.update).not.toHaveBeenCalled();
  });

  it('lets a manager amend a review they did not write', async () => {
    auth.userId = 'manager-1';
    auth.role = 'manager';
    const res = await request(app).patch('/feedback/f1').send({ comment: 'Moderated wording.' });
    expect(res.status).toBe(200);
    expect(db.feedback.update).toHaveBeenCalled();
  });

  it('hides a review from another workspace', async () => {
    db.feedback.findUnique.mockResolvedValue(
      row({ problem: { id: 'p1', organizationId: 'org-2', authorId: 'author-1' } })
    );
    const res = await request(app).patch('/feedback/f1').send({ comment: 'Other workspace.' });
    expect(res.status).toBe(404);
  });
});
