import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), update: vi.fn() },
  scoutProblemFinding: { findFirst: vi.fn(), updateMany: vi.fn() },
}));
const briefLib = vi.hoisted(() => ({
  allowed: vi.fn(),
  refresh: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('../lib/db.js', () => ({ default: db, privilegedDb: db }));
vi.mock('../middleware/auth.js', () => ({
  authenticate: (req, _res, next) => {
    req.userId = 'u1';
    next();
  },
}));
vi.mock('../lib/scoutDailyBrief.js', () => ({
  scoutDailyBriefAllowed: briefLib.allowed,
  refreshScoutDailyBriefForUser: briefLib.refresh,
  removeScoutFindingFromCachedBrief: briefLib.remove,
}));

const { default: userRouter } = await import('../routes/user.js');

const app = express();
app.use(express.json());
app.use('/api/user', userRouter);

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({
    preferences: { scoutEnabled: true, scoutDailyBriefEnabled: true },
  });
  briefLib.allowed.mockReturnValue(true);
});

describe('POST /api/user/daily-brief/regenerate', () => {
  it('force builds the signed-in member brief and returns it', async () => {
    const brief = {
      generatedAt: '2026-12-21T12:00:00.000Z',
      organizationId: 'org-1',
      greeting: 'Hey Ada',
      sections: [{ id: 'fyi', label: 'FYI', items: [{ id: 'x', title: 'Checked' }] }],
    };
    briefLib.refresh.mockResolvedValue({ generated: true, brief });

    const res = await request(app).post('/api/user/daily-brief/regenerate');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ ok: true, brief });
    expect(briefLib.refresh).toHaveBeenCalledWith({
      db,
      userId: 'u1',
      force: true,
    });
  });

  it('refuses regeneration when Daily Brief is off', async () => {
    briefLib.allowed.mockReturnValue(false);
    const res = await request(app).post('/api/user/daily-brief/regenerate');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DAILY_BRIEF_DISABLED');
    expect(briefLib.refresh).not.toHaveBeenCalled();
  });

  it('reports a disabled Scout account without building', async () => {
    briefLib.refresh.mockResolvedValue({ generated: false, reason: 'scout_disabled' });
    const res = await request(app).post('/api/user/daily-brief/regenerate');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SCOUT_DISABLED');
  });

  it('reports a missing workspace and does not leak a false success', async () => {
    briefLib.refresh.mockResolvedValue({ generated: false, reason: 'no_workspace' });
    const res = await request(app).post('/api/user/daily-brief/regenerate');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DAILY_BRIEF_NO_WORKSPACE');
  });

  it('returns a recoverable failure when building throws', async () => {
    briefLib.refresh.mockRejectedValue(new Error('db down'));
    const res = await request(app).post('/api/user/daily-brief/regenerate');
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('DAILY_BRIEF_FAILED');
  });
});
