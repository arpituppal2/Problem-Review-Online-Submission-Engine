import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const { db, row } = vi.hoisted(() => {
  const row = {
    id: 'p1', displayId: 'P-1', organizationId: 'org-1', authorId: 'author',
    latex: 'Find x', solution: 'SECRET-SOLUTION', answer: 'SECRET-ANSWER',
    notes: 'SECRET-NOTES', sourceNotes: 'SECRET-SOURCE',
    subtasks: [{ hint: 'SECRET-HINT', answer: 'SECRET-SUBTASK' }],
    topics: ['Algebra'], difficulty: '5', stage: 'Idea', createdAt: new Date(), updatedAt: new Date(),
    revisions: [{ id: 'rev-2', version: 2, createdAt: new Date('2026-02-01T00:00:00.000Z') }],
    feedbacks: [{ id: 'f1', userId: 'other', feedback: 'SECRET-REVIEW', work: 'SECRET-WORK', isEndorsement: true, resolved: false }],
    officialPlacements: [], author: { firstName: 'Author' },
  };
  return {
    row,
    db: {
      problem: { findMany: vi.fn(), findFirst: vi.fn() },
      problemRevision: { findFirst: vi.fn(), findMany: vi.fn() },
      reviewAttempt: { findUnique: vi.fn() },
      feedback: { findMany: vi.fn(), findFirst: vi.fn() },
    },
  };
});
vi.mock('../lib/db.js', () => ({ default: db, privilegedDb: db }));
vi.mock('../middleware/auth.js', () => ({ authenticate: (req, _res, next) => { req.userId = 'reviewer'; req.activeMembership = { role: 'manager' }; next(); } }));
vi.mock('../lib/organization.js', () => ({ getCurrentOrganization: async () => ({ id: 'org-1' }), canAdministerContent: () => true }));
vi.mock('../lib/notificationInbox.js', () => ({ notifyFeedbackReviewer: vi.fn() }));
vi.mock('../lib/discord.js', () => ({ sendDiscordNotification: vi.fn(), DISCORD_COLORS: {} }));

const { default: router } = await import('../routes/feedback.js');
const app = express().use(express.json()).use('/feedback', router);

beforeEach(() => {
  vi.clearAllMocks();
  db.feedback.findFirst.mockResolvedValue(null);
  db.problem.findFirst.mockResolvedValue(row);
  db.problemRevision.findFirst.mockResolvedValue(null);
  db.problemRevision.findMany.mockResolvedValue([]);
  db.reviewAttempt.findUnique.mockResolvedValue(null);
  db.feedback.findMany.mockResolvedValue([]);
  db.problem.findMany.mockResolvedValue([row]);
});

describe('blind review feedback access', () => {
  it('denies other reviews to an unsubmitted reviewer even when they are a manager', async () => {
    const res = await request(app).get('/feedback/problem/p1');
    expect(res.status).toBe(403);
    expect(db.feedback.findMany).not.toHaveBeenCalled();
  });

  it('allows the author to read feedback', async () => {
    db.problem.findFirst.mockResolvedValue({ id: 'p1', authorId: 'reviewer' });
    db.feedback.findMany.mockResolvedValue(row.feedbacks);
    const res = await request(app).get('/feedback/problem/p1');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(JSON.stringify(res.body)).toContain('SECRET-REVIEW');
  });

  it('allows a reviewer who has submitted feedback to read the thread', async () => {
    db.feedback.findFirst.mockResolvedValue({ id: 'mine' });
    db.feedback.findMany.mockResolvedValue(row.feedbacks);
    const res = await request(app).get('/feedback/problem/p1');
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).toContain('SECRET-REVIEW');
  });

  it('does not expose the existence of a problem outside the active workspace', async () => {
    db.problem.findFirst.mockResolvedValue(null);
    const res = await request(app).get('/feedback/problem/p1');
    expect(res.status).toBe(404);
    expect(db.problem.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'p1', organizationId: 'org-1' } }));
    expect(db.feedback.findMany).not.toHaveBeenCalled();
  });
});

describe('blind review queue serialization', () => {
  it.each(['/next', '/skip', '/reviewable'])('returns a usable statement without secrets from %s', async (path) => {
    const res = await request(app).get(`/feedback${path}`);
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).toContain('Find x');
    expect(JSON.stringify(res.body)).not.toContain('SECRET-');
  });

  it('keeps a problem out of the queue when its latest revision was reviewed, despite a later problem update', async () => {
    db.feedback.findMany.mockResolvedValue([
      { problemId: 'p1', revisionId: 'rev-2', createdAt: new Date('2026-02-02T00:00:00.000Z') },
    ]);
    db.problem.findMany.mockImplementation(async ({ where }) => {
      const excluded = where.AND?.find((part) => part.NOT?.id?.in?.includes('p1'));
      return excluded ? [] : [row];
    });

    const res = await request(app).get('/feedback/reviewable');

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('returns the problem again when a newer revision exists than the reviewer saw', async () => {
    db.feedback.findMany.mockResolvedValue([
      { problemId: 'p1', revisionId: 'rev-1', createdAt: new Date('2026-01-01T00:00:00.000Z') },
    ]);
    db.problem.findMany.mockResolvedValue([row]);

    const res = await request(app).get('/feedback/reviewable');

    expect(res.status).toBe(200);
    expect(res.body.map((problem) => problem.id)).toContain('p1');
  });

  it('rejects another submission for the same revision even when problem.updatedAt is newer', async () => {
    db.problemRevision.findFirst.mockResolvedValue(row.revisions[0]);
    db.reviewAttempt.findUnique.mockResolvedValue({ id: 'attempt-1' });
    db.feedback.findFirst.mockResolvedValue({
      id: 'review-1',
      revisionId: 'rev-2',
      createdAt: new Date('2026-02-02T00:00:00.000Z'),
    });

    const res = await request(app).post('/feedback').send({
      problemId: 'p1',
      revisionId: 'rev-2',
      items: [{ text: 'Reviewed this version already.', type: 'Endorse' }],
    });

    expect(res.status).toBe(400);
    expect(res.body.error?.code).toBe('YOU_HAVE_ALREADY_SUBMITTED_FEEDBACK_FOR_THIS_ITEM');
  });
});
