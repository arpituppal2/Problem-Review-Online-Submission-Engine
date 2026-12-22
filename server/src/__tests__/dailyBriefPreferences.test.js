import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), update: vi.fn() },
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

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({
    preferences: { theme: 'dark', scoutEnabled: true },
  });
  db.user.update.mockImplementation(async ({ data }) => ({
    id: 'u1',
    preferences: data.preferences,
  }));
});

describe('PATCH /api/user/preferences — Daily Brief', () => {
  it('stores the boolean and ignores a client-supplied brief', async () => {
    const res = await request(app)
      .patch('/api/user/preferences')
      .send({
        preferences: {
          scoutDailyBriefEnabled: true,
          scoutDailyBrief: { greeting: 'forged brief', sections: [] },
        },
      });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.preferences).toMatchObject({
      theme: 'dark',
      scoutEnabled: true,
      scoutDailyBriefEnabled: true,
    });
    expect(res.body.preferences).not.toHaveProperty('scoutDailyBrief');
  });

  it('does not let a string enable the setting', async () => {
    const res = await request(app)
      .patch('/api/user/preferences')
      .send({ preferences: { scoutDailyBriefEnabled: 'true' } });
    expect(res.status).toBe(200);
    expect(res.body.preferences.scoutDailyBriefEnabled).toBe(false);
  });

  it('preserves the server-generated brief when the setting stays on', async () => {
    const stored = {
      generatedAt: '2026-12-21T12:00:00.000Z',
      greeting: 'Real brief',
      sections: [],
    };
    db.user.findUnique.mockResolvedValue({
      preferences: { scoutDailyBriefEnabled: true, scoutDailyBrief: stored },
    });
    const res = await request(app)
      .patch('/api/user/preferences')
      .send({
        preferences: {
          scoutDailyBriefEnabled: true,
          scoutDailyBrief: { greeting: 'forged', sections: [] },
        },
      });
    expect(res.status).toBe(200);
    expect(res.body.preferences.scoutDailyBrief).toEqual(stored);
  });

  it('clears the waiting brief when the setting is turned off', async () => {
    db.user.findUnique.mockResolvedValue({
      preferences: {
        scoutDailyBriefEnabled: true,
        scoutDailyBrief: { generatedAt: '2026-12-21T12:00:00.000Z', sections: [] },
      },
    });
    const res = await request(app)
      .patch('/api/user/preferences')
      .send({ preferences: { scoutDailyBriefEnabled: false } });
    expect(res.status).toBe(200);
    expect(res.body.preferences.scoutDailyBriefEnabled).toBe(false);
    expect(res.body.preferences).not.toHaveProperty('scoutDailyBrief');
  });
});
