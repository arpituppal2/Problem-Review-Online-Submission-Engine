// A: Phase 2 of collaborative exam editing — the 409 stale-write contract.
// Field-edit endpoints (PUT /:id, PUT /:id/slots, PUT /:id/slots/:assignmentId,
// POST /:id/problems, DELETE /:id/problems/:assignmentId) atomically claim the
// exam's monotonic revision and reject a stale `baseRevision` with 409
// STALE_REVISION. Lifecycle endpoints (POST /:id/lifecycle) check-but-don't-bump.
//
// Contract under test:
//   fresh-accept    — baseRevision == current  → 200, revision bumps by one
//   stale-reject    — baseRevision <  current  → 409 { currentRevision }
//   absent          — no baseRevision          → 200 (legacy pass-through)
//   invalid         — baseRevision not a whole → 400 INVALID_BASE_REVISION
//   lifecycle fresh — baseRevision == current  → 200, revision unchanged (no bump)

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

describeDb('exam 409 stale-write contract vs live DB', () => {
  let prisma;
  let org;
  let token;
  let examId;

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const { sign } = await import('jsonwebtoken');
    org = await prisma.organization.create({
      data: { slug: `collab409-${Date.now()}`, name: 'Collab 409', shortName: 'C4', updatedAt: new Date() },
    });
    const user = await prisma.user.create({
      data: {
        emailVerifiedAt: new Date(),
        email: `collab409-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'Four',
        lastName: 'OhNine',
        initials: 'F9',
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
      .post('/api/exams')
      .set('authorization', `Bearer ${token}`)
      .send({ name: 'Collab 409', competition: 'Test' });
    expect(createRes.status).toBe(200);
    examId = createRes.body.id;
  }, 30000);

  afterAll(async () => {
    if (prisma) {
      await prisma.exam.deleteMany({ where: { id: examId } }).catch(() => {});
      await prisma.organizationMembership.deleteMany({ where: { organizationId: org.id } }).catch(() => {});
      await prisma.organization.delete({ where: { id: org.id } }).catch(() => {});
      await prisma.$disconnect();
    }
  });

  it('fresh baseRevision is accepted and bumps the revision', async () => {
    const res = await request(app)
      .put(`/api/exams/${examId}`)
      .set('authorization', `Bearer ${token}`)
      .send({ baseRevision: 0, name: 'Collab 409 v2' });
    expect(res.status).toBe(200);
    expect(res.body.revision).toBe(1);
  });

  it('stale baseRevision is rejected with 409 + currentRevision', async () => {
    const res = await request(app)
      .put(`/api/exams/${examId}`)
      .set('authorization', `Bearer ${token}`)
      .send({ baseRevision: 0, name: 'Collab 409 v3' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('STALE_REVISION');
    expect(res.body.error.details.currentRevision).toBe(1);
  });

  it('non-numeric baseRevision is rejected with 400', async () => {
    const res = await request(app)
      .put(`/api/exams/${examId}`)
      .set('authorization', `Bearer ${token}`)
      .send({ baseRevision: 'abc', name: 'Collab 409 v4' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_BASE_REVISION');
  });

  it('omitting baseRevision passes through (legacy client)', async () => {
    const res = await request(app)
      .put(`/api/exams/${examId}`)
      .set('authorization', `Bearer ${token}`)
      .send({ name: 'Collab 409 v5' });
    expect(res.status).toBe(200);
    // Legacy path still bumps the counter (now 1 -> 2).
    expect(res.body.revision).toBe(2);
  });

  it('lifecycle rejects a stale view with 409 and does not bump', async () => {
    // current revision is 2; send a stale baseRevision of 1
    const res = await request(app)
      .post(`/api/exams/${examId}/lifecycle`)
      .set('authorization', `Bearer ${token}`)
      .send({ action: 'archive', baseRevision: 1 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('STALE_REVISION');
    expect(res.body.error.details.currentRevision).toBe(2);
  });

  it('lifecycle accepts a fresh view without bumping the revision', async () => {
    const res = await request(app)
      .post(`/api/exams/${examId}/lifecycle`)
      .set('authorization', `Bearer ${token}`)
      .send({ action: 'archive', baseRevision: 2 });
    expect(res.status).toBe(200);
    // Check-only: the transition succeeded but the revision is unchanged.
    expect(res.body.revision).toBe(2);
    expect(res.body.lifecycle).toBe('Archived');
  });
});
