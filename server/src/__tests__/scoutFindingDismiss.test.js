import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), update: vi.fn() },
  scoutProblemFinding: { findFirst: vi.fn(), updateMany: vi.fn() },
}));

vi.mock('../lib/db.js', () => ({ default: db, privilegedDb: db }));
vi.mock('../middleware/auth.js', () => ({
  authenticate: (req, _res, next) => {
    req.userId = 'u1';
    next();
  },
}));

const { default: userRouter } = await import('../routes/user.js');

const app = express();
app.use(express.json());
app.use('/api/user', userRouter);

const storedBrief = {
  generatedAt: '2026-12-21T12:00:00.000Z',
  greeting: 'Brief',
  sections: [
    {
      id: 'scout-errors',
      label: 'I believe I found an error on the following problems:',
      items: [
        { id: 'scout-finding-f1', findingId: 'f1', title: '[P-1]:', detail: 'Wrong answer.' },
      ],
    },
    { id: 'fyi', label: 'FYI', items: [{ id: 'other', title: 'Keep me' }] },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  db.scoutProblemFinding.findFirst.mockResolvedValue({
    id: 'f1',
    problemId: 'p1',
    status: 'open',
  });
  db.scoutProblemFinding.updateMany.mockResolvedValue({ count: 1 });
  db.user.findUnique.mockResolvedValue({
    preferences: { scoutEnabled: true, scoutDailyBriefEnabled: true, scoutDailyBrief: storedBrief },
  });
  db.user.update.mockImplementation(async ({ data }) => ({ id: 'u1', preferences: data.preferences }));
});

describe('POST /api/user/scout-findings/:id/dismiss', () => {
  it('dismisses the author finding and removes it from the cached brief', async () => {
    const res = await request(app).post('/api/user/scout-findings/f1/dismiss');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(db.scoutProblemFinding.findFirst).toHaveBeenCalledWith({
      where: { id: 'f1', authorId: 'u1', status: { in: ['open', 'dismissed'] } },
      select: { id: true, problemId: true, status: true },
    });
    expect(db.scoutProblemFinding.updateMany).toHaveBeenCalledWith({
      where: { id: 'f1', authorId: 'u1', status: 'open' },
      data: expect.objectContaining({
        status: 'dismissed',
        promptPending: false,
        nextConfirmAt: null,
        dismissedAt: expect.any(Date),
        closedAt: expect.any(Date),
      }),
    });
    const prefs = db.user.update.mock.calls[0][0].data.preferences;
    expect(prefs.scoutDailyBrief.sections).toEqual([
      { id: 'fyi', label: 'FYI', items: [{ id: 'other', title: 'Keep me' }] },
    ]);
  });

  it('returns 404 for another user’s finding and changes nothing', async () => {
    db.scoutProblemFinding.findFirst.mockResolvedValue(null);
    const res = await request(app).post('/api/user/scout-findings/f1/dismiss');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('SCOUT_FINDING_NOT_FOUND');
    expect(db.scoutProblemFinding.updateMany).not.toHaveBeenCalled();
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('returns an error if cached-brief cleanup fails, and an idempotent retry cleans it', async () => {
    db.scoutProblemFinding.findFirst
      .mockResolvedValueOnce({ id: 'f1', problemId: 'p1', status: 'open' })
      .mockResolvedValueOnce({ id: 'f1', problemId: 'p1', status: 'dismissed' });
    db.user.update.mockRejectedValueOnce(new Error('db busy')).mockResolvedValue({});

    const first = await request(app).post('/api/user/scout-findings/f1/dismiss');
    expect(first.status).toBe(503);
    expect(first.body.error.code).toBe('SCOUT_FINDING_BRIEF_CLEANUP_FAILED');
    expect(db.scoutProblemFinding.updateMany).toHaveBeenCalledTimes(1);

    const second = await request(app).post('/api/user/scout-findings/f1/dismiss');
    expect(second.status).toBe(200);
    expect(second.body).toEqual({ ok: true });
    expect(db.scoutProblemFinding.updateMany).toHaveBeenCalledTimes(1);
    expect(db.user.update).toHaveBeenCalledTimes(2);
  });
});
