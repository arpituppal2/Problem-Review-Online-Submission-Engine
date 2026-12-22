// A: Phase 2 of collaborative problem editing — the stale-write contract.
//
// PUT /problem/:id (also mounted at /problems/:id) claims the row's `updatedAt`
// atomically before writing, so two people saving the same problem cannot both
// succeed — the loser gets 409 STALE_REVISION instead of silently overwriting
// the winner. Mirrors collab-409.test.js, which covers the same contract for
// exams via `baseRevision`.
//
//   fresh        — baseUpdatedAt == current  → 200
//   stale-reject — baseUpdatedAt  < current  → 409 { currentUpdatedAt }
//   invalid      — baseUpdatedAt not a date  → 400
//   legacy       — baseUpdatedAt omitted     → 200 (no concurrency check)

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

describeDb('problem 409 stale-write contract vs live DB', () => {
  let prisma;
  let org;
  let token;
  let problemId;
  let loadedToken;

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const { sign } = await import('jsonwebtoken');
    org = await prisma.organization.create({
      data: { slug: `collab-${Date.now()}`, name: 'Collab Problem', shortName: 'CP', updatedAt: new Date() },
    });
    const user = await prisma.user.create({
      data: {
        emailVerifiedAt: new Date(),
        email: `collab-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'Stale',
        lastName: 'Write',
        initials: 'SW',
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
    token = sign(
      { userId: user.id, sessionVersion: user.sessionVersion, exp: Math.floor(Date.now() / 1000) + 3600 },
      process.env.JWT_SECRET || 'test-secret'
    );

    const createRes = await request(app)
      .post('/api/problem')
      .set('authorization', `Bearer ${token}`)
      .send({ latex: 'Start $x$', solution: 's', answer: '1', topics: ['Algebra'], difficulty: '5' });
    expect(createRes.status).toBe(200);
    problemId = createRes.body.id;
    // The token a co-editor would hold after loading the item.
    loadedToken = createRes.body.updatedAt;
    expect(loadedToken).toBeTruthy();
  }, 30000);

  afterAll(async () => {
    if (prisma) {
      await prisma.problemRevision.deleteMany({ where: { problemId } }).catch(() => {});
      await prisma.problem.deleteMany({ where: { id: problemId } }).catch(() => {});
      await prisma.organizationMembership.deleteMany({ where: { organizationId: org.id } }).catch(() => {});
      await prisma.organization.delete({ where: { id: org.id } }).catch(() => {});
      await prisma.$disconnect();
    }
  });

  it('accepts a save built on the current view and advances the token', async () => {
    const res = await request(app)
      .put(`/api/problem/${problemId}`)
      .set('authorization', `Bearer ${token}`)
      .send({ latex: 'Winner $x$', baseUpdatedAt: loadedToken });

    expect(res.status).toBe(200);
    expect(res.body.latex).toBe('Winner $x$');
    // The write must move the token forward, otherwise the guard cannot reject
    // a second writer holding the same base.
    expect(res.body.updatedAt).not.toBe(loadedToken);
  });

  it('rejects the second saver holding the same base with 409 + currentUpdatedAt', async () => {
    const res = await request(app)
      .put(`/api/problem/${problemId}`)
      .set('authorization', `Bearer ${token}`)
      .send({ latex: 'Loser $x$', baseUpdatedAt: loadedToken });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('STALE_REVISION');
    expect(res.body.error.details.currentUpdatedAt).toBeTruthy();
  });

  it('does not persist the losing write', async () => {
    const res = await request(app)
      .get(`/api/problems/${problemId}`)
      .set('authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    // The whole point: the winner's text survives and the loser's is absent.
    expect(res.body.latex).toBe('Winner $x$');
    expect(res.body.latex).not.toContain('Loser');
  });

  it('rejects a non-date baseUpdatedAt with 400', async () => {
    const res = await request(app)
      .put(`/api/problem/${problemId}`)
      .set('authorization', `Bearer ${token}`)
      .send({ latex: 'Bad token $x$', baseUpdatedAt: 'not-a-date' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_BASE_REVISION');
  });

  it('accepts a save when the base matches again (fresh reload)', async () => {
    const current = await request(app)
      .get(`/api/problems/${problemId}`)
      .set('authorization', `Bearer ${token}`);

    const res = await request(app)
      .put(`/api/problem/${problemId}`)
      .set('authorization', `Bearer ${token}`)
      .send({ latex: 'Refreshed $x$', baseUpdatedAt: current.body.updatedAt });

    expect(res.status).toBe(200);
    expect(res.body.latex).toBe('Refreshed $x$');
  });

  it('omitting baseUpdatedAt passes through (legacy client)', async () => {
    const res = await request(app)
      .put(`/api/problem/${problemId}`)
      .set('authorization', `Bearer ${token}`)
      .send({ latex: 'Legacy $x$' });

    expect(res.status).toBe(200);
    expect(res.body.latex).toBe('Legacy $x$');
  });
});
