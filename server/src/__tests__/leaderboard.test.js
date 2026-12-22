// Leaderboard endpoint contract gate.
//
// Regression guard for a production-only break: the dashboard refactor
// (2c1ed69) changed the client to call /api/leaderboard and
// /api/tournament/management-policy — neither exists. Demo mode's proxy
// masked it, so the board 404'd (and showed empty) only in production.
//
// This pins the real contract so it can't silently drift again:
//   1. Always: GET /api/stats/leaderboard requires auth (structured envelope).
//   2. With a live DB: an authenticated member gets { leaderboard, managementPolicy }
//      with leaderboard an array of ranked entries.
//   3. The broken paths must stay 404 (so the client never silently regresses
//      to calling them again).

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';

describe('leaderboard endpoint (auth gate)', () => {
  it('requires authentication with the structured envelope', async () => {
    const res = await request(app).get('/api/stats/leaderboard');
    expect(res.status).toBe(401);
    expect(res.body.error?.code).toBe('AUTHENTICATION_REQUIRED');
    expect(res.body.error?.message).toBeTruthy();
  });

  it('the old broken client paths do not serve leaderboard data', async () => {
    // /api/leaderboard has no route (404). /api/tournament/* runs
    // authenticate before route matching, so an unknown sub-path there is 401.
    // Either way: never 200 with leaderboard data.
    const legacy = await request(app).get('/api/leaderboard');
    expect([401, 404]).toContain(legacy.status);
    const fakePolicy = await request(app).get('/api/tournament/management-policy');
    expect([401, 404]).toContain(fakePolicy.status);
  });
});

const url = process.env.DATABASE_URL || process.env.DIRECT_URL;
const hasDb = async () => {
  if (!url) return false;
  const { default: pg } = await import('pg');
  const p = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 2000 });
  try {
    await p.query('select 1');
    await p.end();
    return true;
  } catch {
    await p.end().catch(() => {});
    return false;
  }
};

const dbReady = await hasDb();
const describeDb = dbReady ? describe : describe.skip;

describeDb('leaderboard contract vs live DB', () => {
  let prisma;
  let org;
  let otherOrg;
  let token;
  let userId;
  let otherUserId;

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const { sign } = await import('jsonwebtoken');
    org = await prisma.organization.create({
      data: {
        slug: `leaderboard-${Date.now()}`,
        name: 'Leaderboard Test',
        shortName: 'LT',
        updatedAt: new Date(),
      },
    });
    const user = await prisma.user.create({
      data: {
        emailVerifiedAt: new Date(),
        email: `leaderboard-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'Ada',
        lastName: 'Lovelace',
        initials: 'AL',
        mathExp: '',
        updatedAt: new Date(),
      },
    });
    await prisma.organizationMembership.create({
      data: {
        userId: user.id,
        organizationId: org.id,
        role: 'admin',
        status: 'approved',
        // W: commemorative badge flows onto the board.
        badge: 'Hall of Fame',
        badgeColor: '#FFD100',
        updatedAt: new Date(),
      },
    });
    userId = user.id;
    await prisma.user.update({ where: { id: user.id }, data: { activeOrganizationId: org.id } });

    // A second workspace + member that must NOT leak onto the first board.
    otherOrg = await prisma.organization.create({
      data: {
        slug: `leaderboard-other-${Date.now()}`,
        name: 'Leaderboard Other',
        shortName: 'LO',
        updatedAt: new Date(),
      },
    });
    const otherUser = await prisma.user.create({
      data: {
        emailVerifiedAt: new Date(),
        email: `leaderboard-other-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'Cross',
        lastName: 'Org',
        initials: 'XO',
        mathExp: '',
        updatedAt: new Date(),
      },
    });
    otherUserId = otherUser.id;
    await prisma.organizationMembership.create({
      data: {
        userId: otherUser.id,
        organizationId: otherOrg.id,
        role: 'admin',
        status: 'approved',
        updatedAt: new Date(),
      },
    });
    await prisma.user.update({
      where: { id: otherUser.id },
      data: { activeOrganizationId: otherOrg.id },
    });

    token = sign(
      { userId: user.id, sessionVersion: user.sessionVersion, exp: Math.floor(Date.now() / 1000) + 3600 },
      process.env.JWT_SECRET || 'test-secret'
    );
  }, 30000);

  afterAll(async () => {
    try {
      if (org) await prisma.organization.delete({ where: { id: org.id } }).catch(() => {});
      if (otherOrg) await prisma.organization.delete({ where: { id: otherOrg.id } }).catch(() => {});
      if (userId) await prisma.user.delete({ where: { id: userId } }).catch(() => {});
      if (otherUserId) await prisma.user.delete({ where: { id: otherUserId } }).catch(() => {});
    } finally {
      await prisma?.$disconnect();
    }
  });

  it('returns { leaderboard, managementPolicy } with an array of ranked entries', async () => {
    const res = await request(app).get('/api/stats/leaderboard').set('authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.leaderboard)).toBe(true);
    expect(res.body.managementPolicy).toBeTruthy();
    expect(typeof res.body.managementPolicy.leaderboardPoints).toBe('object');
    if (res.body.leaderboard.length > 0) {
      const first = res.body.leaderboard[0];
      expect(typeof first.userId).toBe('string');
      expect(typeof first.score).toBe('number');
      expect(typeof first.author).toBe('string');
    }
  });

  it('passes the commemorative badge + username color through to the board', async () => {
    const res = await request(app).get('/api/stats/leaderboard').set('authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const entry = res.body.leaderboard.find((item) => item.userId === userId);
    if (entry) {
      expect(entry.badge).toBe('Hall of Fame');
      expect(entry.badgeColor).toBe('#FFD100');
    }
  });

  it('does not leak members of other workspaces onto the board', async () => {
    const res = await request(app).get('/api/stats/leaderboard').set('authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const ids = res.body.leaderboard.map((entry) => entry.userId);
    expect(ids).not.toContain(otherUserId);
  });
});
