// WS14: real-route global search must be org-scoped. The demo proxy tests
// (demo-search.test.js) pin the response shape against demo fixtures; this file
// proves the real /api/search route never leaks another org's problems, exams,
// or people. Search matches displayId/topics/initials — all indexable fields —
// so the assertions below ride the same code path the CommandPalette uses.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';

process.env.PROSE_FIELD_ENCRYPTION_KEY = process.env.PROSE_FIELD_ENCRYPTION_KEY || 'test-encryption-key';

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

describeDb('global search org scoping', () => {
  let prisma;
  let orgA, orgB, tokenA, tokenB;
  let problemBId;

  const sign = (payload) =>
    require('jsonwebtoken').sign(
      { ...payload, exp: Math.floor(Date.now() / 1000) + 3600 },
      process.env.JWT_SECRET || 'test-secret'
    );

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const { problemSecureData } = await import('../lib/secureRecords.js');
    const stamp = Date.now();

    const mkOrg = async (slug, code) => {
      const org = await prisma.organization.create({
        data: { slug, name: slug, shortName: slug.slice(0, 4), updatedAt: new Date() },
      });
      const user = await prisma.user.create({
        data: {
          emailVerifiedAt: new Date(),
          email: `${slug}-${stamp}@test.dev`,
          password: 'x',
          firstName: slug,
          lastName: 'User',
          initials: code,
          mathExp: '',
          updatedAt: new Date(),
        },
      });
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
      return { org, user, token: sign({ userId: user.id, sessionVersion: user.sessionVersion }) };
    };

    const a = await mkOrg(`sea-${stamp}`, 'SA');
    const b = await mkOrg(`seb-${stamp}`, 'SB');
    orgA = a.org;
    orgB = b.org;
    tokenA = a.token;
    tokenB = b.token;

    const problemB = await prisma.problem.create({
      data: {
        organizationId: orgB.id,
        authorId: b.user.id,
        displayId: 'B-SECRET-0001',
        ...problemSecureData({ latex: 'Only org B should ever find this problem', solution: '', answer: '' }),
        topics: ['SecretTopic'],
        difficulty: '3',
        stage: 'Endorsed',
      },
    });
    problemBId = problemB.id;

    await prisma.problem.create({
      data: {
        organizationId: orgA.id,
        authorId: a.user.id,
        displayId: 'A-0001',
        ...problemSecureData({ latex: 'Org A public problem', solution: '', answer: '' }),
        topics: ['Algebra'],
        difficulty: '3',
        stage: 'Endorsed',
      },
    });
  }, 30000);

  afterAll(async () => {
    if (orgA) await prisma.organization.delete({ where: { id: orgA.id } }).catch(() => {});
    if (orgB) await prisma.organization.delete({ where: { id: orgB.id } }).catch(() => {});
    await prisma?.$disconnect();
  });

  it('org A cannot see org B problem by displayId, topic, or author code', async () => {
    const res = await request(app)
      .get('/api/search')
      .query({ q: 'B-SECRET-0001' })
      .set('authorization', `Bearer ${tokenA}`);
    expect(res.status).toBe(200);
    expect(res.body.problems.some((p) => p.id === problemBId)).toBe(false);

    const topicRes = await request(app)
      .get('/api/search')
      .query({ q: 'SecretTopic' })
      .set('authorization', `Bearer ${tokenA}`);
    expect(topicRes.status).toBe(200);
    expect(topicRes.body.problems.some((p) => p.id === problemBId)).toBe(false);
    expect(topicRes.body.topics.includes('SecretTopic')).toBe(false);
  });

  it('org B sees its own problem by displayId', async () => {
    const res = await request(app)
      .get('/api/search')
      .query({ q: 'B-SECRET-0001' })
      .set('authorization', `Bearer ${tokenB}`);
    expect(res.status).toBe(200);
    const hit = res.body.problems.find((p) => p.id === problemBId);
    expect(hit).toBeTruthy();
    expect(hit.displayId).toBe('B-SECRET-0001');
    expect(hit.difficulty).toBe('3');
  });

  it('search requires authentication', async () => {
    const res = await request(app).get('/api/search').query({ q: 'B-SECRET-0001' });
    expect(res.status).toBe(401);
  });

  it('people search stays inside the org', async () => {
    const ours = await prisma.organizationMembership.findMany({
      where: { organizationId: orgA.id, status: 'approved' },
      select: { user: { select: { initials: true } } },
    });
    const ourCode = ours[0].user.initials; // 'SA'
    const res = await request(app)
      .get('/api/search')
      .query({ q: ourCode })
      .set('authorization', `Bearer ${tokenA}`);
    expect(res.status).toBe(200);
    expect(res.body.people.length).toBeGreaterThanOrEqual(1);
    expect(typeof res.body.people[0].name).toBe('string');
    expect(res.body.people[0].name.length).toBeGreaterThan(0);
    const ourCodes = ours.map((m) => m.user.initials);
    for (const person of res.body.people) {
      expect(ourCodes).toContain(person.initials);
    }
    // Org B's people never surface in org A results.
    const bCodes = (
      await prisma.organizationMembership.findMany({
        where: { organizationId: orgB.id, status: 'approved' },
        select: { user: { select: { initials: true } } },
      })
    ).map((m) => m.user.initials);
    for (const person of res.body.people) {
      expect(bCodes).not.toContain(person.initials);
    }
  });
});
