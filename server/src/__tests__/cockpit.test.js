// E7/T1 — Director cockpit aggregate gate.
//
// 1. Always: /api/stats/cockpit requires auth and returns the structured
//    error envelope (401, code AUTHENTICATION_REQUIRED).
// 2. With a live DB: seed an org with problems in known stages + an exam,
//    then assert the strip numbers match the DB exactly and the timeline
//    is present. The strip must come from ONE request (no N+1).

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';

describe('cockpit endpoint (auth gate)', () => {
  it('requires authentication with the structured envelope', async () => {
    const res = await request(app).get('/api/stats/cockpit');
    expect(res.status).toBe(401);
    expect(res.body.error?.code).toBe('AUTHENTICATION_REQUIRED');
    expect(res.body.error?.message).toBeTruthy();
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

describeDb('cockpit aggregate vs live DB', () => {
  let prisma;
  let org;
  let userId;

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const { sign } = await import('jsonwebtoken');
    org = await prisma.organization.create({
      data: {
        slug: `cockpit-${Date.now()}`,
        name: 'Cockpit Test',
        shortName: 'CT',
        updatedAt: new Date(),
      },
    });
    const user = await prisma.user.create({
      data: {
        emailVerifiedAt: new Date(),
        email: `cockpit-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'C',
        lastName: 'Pit',
        initials: 'CP',
        mathExp: 'x',
        updatedAt: new Date(),
      },
    });
    userId = user.id;
    await prisma.organizationMembership.create({
      data: {
        userId: user.id,
        organizationId: org.id,
        role: 'prose_manager',
        status: 'approved',
        updatedAt: new Date(),
      },
    });
    await prisma.user.update({ where: { id: user.id }, data: { activeOrganizationId: org.id } });
    // Seed: 2 problems with no feedback (Idea), 1 endorsed, 1 exam assembling.
    const base = { organizationId: org.id, authorId: user.id, latex: 'x', difficulty: 'unrated' };
    await prisma.problem.createMany({
      data: [
        { ...base, displayId: '1', updatedAt: new Date() },
        { ...base, displayId: '2', updatedAt: new Date() },
      ],
    });
    const endorsed = await prisma.problem.create({
      data: { ...base, displayId: '3', endorsements: 2, updatedAt: new Date() },
    });
    await prisma.feedback.create({
      data: {
        problemId: endorsed.id,
        userId,
        answer: '42',
        feedback: 'endorse',
        isEndorsement: true,
      },
    });
    await prisma.exam.create({
      data: {
        organization: { connect: { id: org.id } },
        competition: 'Test',
        name: 'Assembling Exam',
      },
    });
    global.__cockpitToken = sign(
      { userId: user.id, sessionVersion: user.sessionVersion, exp: Math.floor(Date.now() / 1000) + 3600 },
      process.env.JWT_SECRET || 'test-secret'
    );
  }, 30000);

  afterAll(async () => {
    if (org) await prisma.organization.delete({ where: { id: org.id } }).catch(() => {});
    await prisma?.$disconnect();
  });

  it('returns strip numbers matching the seeded DB state', async () => {
    const res = await request(app)
      .get('/api/stats/cockpit')
      .set('authorization', `Bearer ${global.__cockpitToken}`);
    expect(res.status).toBe(200);
    expect(res.body.strip.written).toBe(3);
    expect(res.body.strip.inReview).toBe(0);
    expect(res.body.strip.endorsed).toBe(1);
    expect(res.body.strip.examsAssembling).toBe(1);
    expect(res.body.strip.totalExams).toBe(1);
    expect(res.body.timeline.length).toBeGreaterThan(0);
    // Stale-data partial state: last-sync timestamp is always present.
    expect(res.body.syncedAt).toBeTruthy();
    expect(Number.isNaN(Date.parse(res.body.syncedAt))).toBe(false);
    // Single aggregate request: writers rolled up, not per-author queries.
    expect(Array.isArray(res.body.writers)).toBe(true);
    // Personal history answers "what did I do", not the workspace feed.
    expect(Array.isArray(res.body.history)).toBe(true);
    const mine = res.body.history.map((row) => row.description);
    expect(mine).toContain('You endorsed 3');
    expect(mine).toContain('You wrote 1');
    expect(res.body.history.every((row) => /^You /.test(row.description))).toBe(true);
  });
});
