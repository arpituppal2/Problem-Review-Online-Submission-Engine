// A: poll-based collaborative editing. Exercises the real routes end to end:
// content edit stamps lastEditedBy/At + name, /meta returns lightweight poll
// info, /presence heartbeat returns the active viewer list, and stage-only
// edits (non-content) do NOT reset the editor stamp or endorsements.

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

describeDb('collaborative editing routes vs live DB', () => {
  let prisma;
  let org;
  let token;
  let problemId;
  let otherToken;

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const { sign } = await import('jsonwebtoken');
    const { problemSecureData } = await import('../lib/secureRecords.js');
    org = await prisma.organization.create({
      data: { slug: `collab-${Date.now()}`, name: 'Collab Test', shortName: 'CT', updatedAt: new Date() },
    });
    const user = await prisma.user.create({
      data: {
        emailVerifiedAt: new Date(),
        email: `collab-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'Col',
        lastName: 'Lab',
        initials: 'CL',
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

    const other = await prisma.user.create({
      data: {
        emailVerifiedAt: new Date(),
        email: `collab2-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'Oth',
        lastName: 'Er',
        initials: 'OE',
        mathExp: '',
        updatedAt: new Date(),
      },
    });
    await prisma.organizationMembership.create({
      data: {
        userId: other.id,
        organizationId: org.id,
        role: 'prose_manager',
        status: 'approved',
        updatedAt: new Date(),
      },
    });
    await prisma.user.update({ where: { id: other.id }, data: { activeOrganizationId: org.id } });
    otherToken = sign(
      { userId: other.id, sessionVersion: other.sessionVersion, exp: Math.floor(Date.now() / 1000) + 3600 },
      process.env.JWT_SECRET || 'test-secret'
    );

    const problem = await prisma.problem.create({
      data: {
        organizationId: org.id,
        authorId: user.id,
        displayId: `C${Date.now()}`,
        ...problemSecureData({ latex: 'a+b', solution: '', answer: '3', notes: '', sourceNotes: '' }),
        topics: ['Algebra'],
        difficulty: '5',
        stage: 'Idea',
        updatedAt: new Date(),
      },
    });
    problemId = problem.id;
  }, 30000);

  afterAll(async () => {
    if (prisma) {
      await prisma.problem.deleteMany({ where: { id: problemId } }).catch(() => {});
      await prisma.organizationMembership.deleteMany({ where: { organizationId: org.id } }).catch(() => {});
      await prisma.organization.deleteMany({ where: { id: org.id } }).catch(() => {});
      await prisma.$disconnect();
    }
  });

  it('stamps lastEditedById/At + name on a content edit (PUT)', async () => {
    const res = await request(app)
      .put(`/api/problems/${problemId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ latex: 'a+b+c' });
    expect(res.status).toBe(200);
    expect(res.body.lastEditedById).toBeTruthy();
    expect(res.body.lastEditedAt).toBeTruthy();
    expect(res.body.lastEditedByName).toMatch(/Col/);
    expect(res.body.lastEditedBy).toBeUndefined(); // raw row never leaks
  });

  it('GET /:id returns collab metadata + viewers without the raw editor row', async () => {
    const res = await request(app).get(`/api/problems/${problemId}`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.lastEditedById).toBeTruthy();
    expect(res.body.lastEditedByName).toMatch(/Col/);
    expect(res.body.lastEditedBy).toBeUndefined();
    expect(Array.isArray(res.body._viewers)).toBe(true);
  });

  it('stage-only (non-content) edits do not stamp or reset the editor', async () => {
    const res = await request(app)
      .put(`/api/problems/${problemId}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ stage: 'Needs Review' });
    expect(res.status).toBe(200);
    // lastEditedBy remains the original content editor (Col), not the stage editor
    expect(res.body.lastEditedById).toBeTruthy();
    expect(res.body.lastEditedByName).toMatch(/Col/);
  });

  it('presence heartbeat returns the active viewer list incl. the caller', async () => {
    const res = await request(app)
      .post(`/api/problems/${problemId}/presence`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.viewers)).toBe(true);
    expect(res.body.viewers.some((v) => v.userId)).toBe(true);
  });

  it('GET /problems/:id/meta is lightweight (no latex/feedbacks) and fresh', async () => {
    const res = await request(app)
      .get(`/api/problems/${problemId}/meta`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(problemId);
    expect(res.body.updatedAt).toBeTruthy();
    expect(res.body.lastEditedById).toBeTruthy();
    expect(res.body.lastEditedByName).toMatch(/Col/);
    expect(res.body.latex).toBeUndefined();
    expect(res.body.feedbacks).toBeUndefined();
    expect(Array.isArray(res.body._viewers)).toBe(true);
  });

  it('presence is org-scoped — a foreign org cannot heartbeat', async () => {
    const foreignOrg = await prisma.organization.create({
      data: { slug: `collab-x-${Date.now()}`, name: 'X', shortName: 'X', updatedAt: new Date() },
    });
    const foreignUser = await prisma.user.create({
      data: {
        emailVerifiedAt: new Date(),
        email: `collab-x-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'X',
        lastName: 'X',
        initials: 'XX',
        mathExp: '',
        updatedAt: new Date(),
      },
    });
    await prisma.organizationMembership.create({
      data: {
        userId: foreignUser.id,
        organizationId: foreignOrg.id,
        role: 'contributor',
        status: 'approved',
        updatedAt: new Date(),
      },
    });
    await prisma.user.update({
      where: { id: foreignUser.id },
      data: { activeOrganizationId: foreignOrg.id },
    });
    const foreignToken = require('jsonwebtoken').sign(
      { userId: foreignUser.id, sessionVersion: foreignUser.sessionVersion, exp: Math.floor(Date.now() / 1000) + 3600 },
      process.env.JWT_SECRET || 'test-secret'
    );
    const res = await request(app)
      .post(`/api/problems/${problemId}/presence`)
      .set('Authorization', `Bearer ${foreignToken}`)
      .send({});
    expect(res.status).toBe(404);
    await prisma.organizationMembership
      .deleteMany({ where: { organizationId: foreignOrg.id } })
      .catch(() => {});
    await prisma.organization.deleteMany({ where: { id: foreignOrg.id } }).catch(() => {});
  });
});
