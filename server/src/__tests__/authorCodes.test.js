// WS16: author codes. The founder asked for user-chosen 1-3 char codes that
// are unique per org, rekey all of a user's problems on change, and rekey
// every problem when managers change the ID policy. This file pins the real
// routes: PUT /api/user/profile (code change + uniqueness + rekey) and PATCH
// /api/organizations/:id/problem-id-policy (policy rekey-all).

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

describeDb('author codes (WS16)', () => {
  let prisma;
  let org, userA, tokenA;
  let problemAId;

  const sign = (payload) =>
    require('jsonwebtoken').sign(
      { ...payload, exp: Math.floor(Date.now() / 1000) + 3600 },
      process.env.JWT_SECRET || 'test-secret'
    );

  const mkUser = async (slug, initials, role = 'prose_manager') => {
    const user = await prisma.user.create({
      data: {
        emailVerifiedAt: new Date(),
        email: `${slug}-${Date.now()}@test.dev`,
        password: 'x',
        firstName: slug,
        lastName: 'User',
        initials,
        mathExp: '',
        updatedAt: new Date(),
      },
    });
    await prisma.organizationMembership.create({
      data: {
        userId: user.id,
        organizationId: org.id,
        role,
        status: 'approved',
        updatedAt: new Date(),
      },
    });
    await prisma.user.update({ where: { id: user.id }, data: { activeOrganizationId: org.id } });
    return user;
  };

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const { problemSecureData } = await import('../lib/secureRecords.js');
    org = await prisma.organization.create({
      data: {
        slug: `ac-${Date.now()}`,
        name: 'Author Codes',
        shortName: 'AC',
        problemIdPolicy: 'initials_sequence',
        updatedAt: new Date(),
      },
    });
    userA = await mkUser('aca', 'AC');
    await mkUser('acb', 'BB'); // owns the code userA's collision test tries to take
    tokenA = sign({ userId: userA.id, sessionVersion: userA.sessionVersion });

    const problemA = await prisma.problem.create({
      data: {
        organizationId: org.id,
        authorId: userA.id,
        displayId: 'AC-0001',
        ...problemSecureData({ latex: 'Author code rekey target', solution: '', answer: '' }),
        topics: ['Algebra'],
        difficulty: '3',
        stage: 'Idea',
      },
    });
    problemAId = problemA.id;
  }, 30000);

  afterAll(async () => {
    if (org) await prisma.organization.delete({ where: { id: org.id } }).catch(() => {});
    await prisma?.$disconnect();
  });

  it('accepts a 1-3 char author code on profile update', async () => {
    const res = await request(app)
      .put('/api/user/profile')
      .set('authorization', `Bearer ${tokenA}`)
      .send({ initials: 'A' });
    expect(res.status).toBe(200);
    expect(res.body.initials).toBe('A');
  });

  it('rejects a code already used by someone in the same org (409)', async () => {
    const res = await request(app)
      .put('/api/user/profile')
      .set('authorization', `Bearer ${tokenA}`)
      .send({ initials: 'BB' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('AUTHOR_CODE_TAKEN');
  });

  it('allows a code that only exists in another org', async () => {
    const other = await prisma.organization.create({
      data: {
        slug: `ac-other-${Date.now()}`,
        name: 'Other',
        shortName: 'OT',
        updatedAt: new Date(),
      },
    });
    const stranger = await prisma.user.create({
      data: {
        emailVerifiedAt: new Date(),
        email: `ac-stranger-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'Str',
        lastName: 'Anger',
        initials: 'XX',
        mathExp: '',
        updatedAt: new Date(),
      },
    });
    await prisma.organizationMembership.create({
      data: {
        userId: stranger.id,
        organizationId: other.id,
        role: 'prose_manager',
        status: 'approved',
        updatedAt: new Date(),
      },
    });
    // 'XX' exists only in org `other`; within org `ac` nobody owns it, so
    // userA taking it must succeed — uniqueness is org-scoped.
    const res = await request(app)
      .put('/api/user/profile')
      .set('authorization', `Bearer ${tokenA}`)
      .send({ initials: 'XX' });
    expect(res.status).toBe(200);
    expect(res.body.initials).toBe('XX');
    await prisma.organization.delete({ where: { id: other.id } }).catch(() => {});
  });

  it('changing the code rekeys all of the user\'s problems and preserves old IDs in aliases', async () => {
    const before = await prisma.problem.findUnique({ where: { id: problemAId } });
    const oldId = before.displayId;

    const res = await request(app)
      .put('/api/user/profile')
      .set('authorization', `Bearer ${tokenA}`)
      .send({ initials: 'ZZ' });
    expect(res.status).toBe(200);
    expect(res.body.initials).toBe('ZZ');

    const after = await prisma.problem.findUnique({ where: { id: problemAId } });
    expect(after.displayId).not.toBe(oldId);
    expect(after.displayId.startsWith('ZZ')).toBe(true);
    expect(after.displayIdAliases).toContain(oldId);
  });

  it('manager policy change rekeys every problem in the org', async () => {
    const res = await request(app)
      .patch(`/api/organizations/${org.id}/problem-id-policy`)
      .set('authorization', `Bearer ${tokenA}`)
      .send({ problemIdPolicy: 'global_number', problemIdPrefix: 'Q' });
    expect(res.status).toBe(200);
    expect(res.body.problemIdPrefix).toBe('Q');
    expect(res.body.totalProblems).toBeGreaterThanOrEqual(1);
    expect(res.body.regeneratedProblems).toBeGreaterThanOrEqual(1);

    const rekeyed = await prisma.problem.findUnique({ where: { id: problemAId } });
    expect(rekeyed.displayId.startsWith('Q-')).toBe(true);
  });
});
