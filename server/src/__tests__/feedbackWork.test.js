// Reviewer "work" round-trip gate (real route).
//
// Work was required client-side (GiveFeedback refuses to submit without it)
// but the server create handler dropped it, so ProblemDetail could never show
// it. This test proves POST /feedback stores it and the read path returns it.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';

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

describeDb('feedback work round-trip', () => {
  let prisma;
  let org;
  let problemId;
  let token;

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const { sign } = await import('jsonwebtoken');
    org = await prisma.organization.create({
      data: {
        slug: `fbwork-${Date.now()}`,
        name: 'Feedback Work Test',
        shortName: 'FWT',
        updatedAt: new Date(),
      },
    });
    const author = await prisma.user.create({
      data: {
        emailVerifiedAt: new Date(),
        email: `fbwork-author-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'F',
        lastName: 'A',
        initials: 'FA',
        mathExp: 'x',
        updatedAt: new Date(),
      },
    });
    await prisma.organizationMembership.create({
      data: {
        userId: author.id,
        organizationId: org.id,
        role: 'prose_contributor',
        status: 'approved',
        updatedAt: new Date(),
      },
    });
    await prisma.user.update({ where: { id: author.id }, data: { activeOrganizationId: org.id } });

    const reviewer = await prisma.user.create({
      data: {
        emailVerifiedAt: new Date(),
        email: `fbwork-reviewer-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'F',
        lastName: 'R',
        initials: 'FR',
        mathExp: 'x',
        updatedAt: new Date(),
      },
    });
    await prisma.organizationMembership.create({
      data: {
        userId: reviewer.id,
        organizationId: org.id,
        role: 'prose_manager',
        status: 'approved',
        updatedAt: new Date(),
      },
    });
    await prisma.user.update({ where: { id: reviewer.id }, data: { activeOrganizationId: org.id } });

    const problem = await prisma.problem.create({
      data: {
        organizationId: org.id,
        authorId: author.id,
        latex: 'Solve $x+1=2$.',
        difficulty: 'unrated',
        updatedAt: new Date(),
      },
    });
    problemId = problem.id;
    token = sign(
      { userId: reviewer.id, sessionVersion: reviewer.sessionVersion, exp: Math.floor(Date.now() / 1000) + 3600 },
      process.env.JWT_SECRET || 'test-secret'
    );
  }, 30000);

  afterAll(async () => {
    if (org) await prisma.organization.delete({ where: { id: org.id } }).catch(() => {});
    await prisma?.$disconnect();
  });

  it('requires reviewer work at the API boundary', async () => {
    const missing = await request(app)
      .post('/api/feedback')
      .set('authorization', `Bearer ${token}`)
      .send({ problemId, answer: '1', feedback: 'No work', isEndorsement: false });
    expect(missing.status).toBe(400);
    expect(missing.body.error?.code).toBe('WORK_REQUIRED');
  });

  it('stores and returns the reviewer work', async () => {
    const post = await request(app)
      .post('/api/feedback')
      .set('authorization', `Bearer ${token}`)
      .send({ problemId, answer: '1', work: 'x+1=2 \\Rightarrow x=1', feedback: 'Clean solve', isEndorsement: false });
    expect(post.status).toBe(200);
    expect(post.body.work).toBe('x+1=2 \\Rightarrow x=1');

    const list = await request(app)
      .get(`/api/feedback/problem/${problemId}`)
      .set('authorization', `Bearer ${token}`);
    expect(list.status).toBe(200);
    expect(list.body[0].work).toBe('x+1=2 \\Rightarrow x=1');
    expect(list.body[0].answer).toBe('1');
  });
});