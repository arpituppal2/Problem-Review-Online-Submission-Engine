// Audit regression: /api/organizations routes and full problem-comment flows.
//
// A coverage map showed organizations.js (current / settings / theme /
// problem-id-policy) had ZERO direct tests, and problemComments.js only had
// cross-org denial pinned (org-isolation.test.js) — never the happy-path
// create / reply / delete / like flows. These pin both.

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

describeDb('organization routes + problem comment flows', () => {
  let prisma;
  let org, tokenM, tokenC;
  let problemId, commentId, replyId;

  const sign = (payload) =>
    require('jsonwebtoken').sign(
      { ...payload, exp: Math.floor(Date.now() / 1000) + 3600 },
      process.env.JWT_SECRET || 'test-secret'
    );

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const { problemSecureData } = await import('../lib/secureRecords.js');
    const stamp = Date.now();

    const mkUser = async (email, role) => {
      const user = await prisma.user.create({
        data: {
          emailVerifiedAt: new Date(),
          email,
          password: 'x',
          firstName: email.split('-')[0],
          lastName: 'User',
          initials: email.slice(0, 2).toUpperCase(),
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
      return { user, token: sign({ userId: user.id, sessionVersion: user.sessionVersion }) };
    };

    org = await prisma.organization.create({
      data: { slug: `orgr-${stamp}`, name: 'Org Routes', shortName: 'ORG', updatedAt: new Date() },
    });
    ({ token: tokenM } = await mkUser(`orgr-mgr-${stamp}@test.dev`, 'prose_manager'));
    ({ token: tokenC } = await mkUser(`orgr-con-${stamp}@test.dev`, 'contributor'));

    const problem = await prisma.problem.create({
      data: {
        organizationId: org.id,
        authorId: (await prisma.user.findFirst({ where: { email: `orgr-mgr-${stamp}@test.dev` } })).id,
        displayId: 'ORG-0001',
        ...problemSecureData({ latex: '$x^2$', solution: 'x=1', answer: '1' }),
        topics: ['Algebra'],
        difficulty: '3',
        stage: 'Endorsed',
        endorsements: 2,
      },
    });
    problemId = problem.id;
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.problemComment.deleteMany({ where: { problemId } }).catch(() => {});
      await prisma.themeSettings.deleteMany({ where: { organizationId: org.id } }).catch(() => {});
      await prisma.problem.deleteMany({ where: { id: problemId } }).catch(() => {});
      await prisma.organizationMembership.deleteMany({ where: { organizationId: org.id } }).catch(() => {});
      await prisma.user.deleteMany({ where: { email: { startsWith: 'orgr-' } } }).catch(() => {});
      await prisma.organization.deleteMany({ where: { id: org.id } }).catch(() => {});
      await prisma.$disconnect();
    }
  });

  const as = (token) => ({ Authorization: `Bearer ${token}` });

  /* ── Admin route boundary ───────────────────────────────────── */

  it('contributor cannot read the admin tournament list (403)', async () => {
    const res = await request(app).get('/api/admin/tournaments').set(as(tokenC));
    expect(res.status).toBe(403);
    expect(res.body.error?.code).toBe('ADMIN_ACCESS_REQUIRED');
  });

  it('manager can read the admin tournament list', async () => {
    const res = await request(app).get('/api/admin/tournaments').set(as(tokenM));
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  /* ── GET /organizations/current ─────────────────────────────── */

  it('GET /organizations/current returns the active org', async () => {
    const res = await request(app).get('/api/organizations/current').set(as(tokenM));
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(org.id);
  });

  /* ── PATCH /organizations/:id/settings ──────────────────────── */

  it('manager updates org settings (name + topics + min accepted)', async () => {
    const res = await request(app)
      .patch(`/api/organizations/${org.id}/settings`)
      .set(as(tokenM))
      .send({ name: 'Org Routes v2', topics: ['Algebra', 'Geometry'], minimumAcceptedProblems: 2 });
    expect(res.status).toBe(200);
    expect(res.body.name).toBe('Org Routes v2');
    expect(res.body.topics).toEqual(['Algebra', 'Geometry']);
    expect(res.body.minimumAcceptedProblems).toBe(2);
  });

  it('contributor cannot update org settings (403)', async () => {
    const res = await request(app)
      .patch(`/api/organizations/${org.id}/settings`)
      .set(as(tokenC))
      .send({ name: 'hijack' });
    expect(res.status).toBe(403);
  });

  it('cannot update a DIFFERENT org (403 TEAM_ACCESS_REQUIRED)', async () => {
    const other = await prisma.organization.create({
      data: { slug: `orgr-other-${Date.now()}`, name: 'Other', shortName: 'OTH', updatedAt: new Date() },
    });
    const res = await request(app)
      .patch(`/api/organizations/${other.id}/settings`)
      .set(as(tokenM))
      .send({ name: 'sneak' });
    expect(res.status).toBe(403);
    await prisma.organization.deleteMany({ where: { id: other.id } }).catch(() => {});
  });

  /* ── PATCH /organizations/:id/theme ─────────────────────────── */

  it('manager upserts the org theme', async () => {
    const res = await request(app)
      .patch(`/api/organizations/${org.id}/theme`)
      .set(as(tokenM))
      .send({ primaryColor: '#123456', ctaColor: '#FFD100', ctaTextColor: '#003B5C' });
    expect(res.status).toBe(200);
    expect(res.body.theme.primaryColor).toBe('#123456');
    expect(res.body.theme.ctaColor).toBe('#FFD100');
    const saved = await prisma.themeSettings.findUnique({ where: { organizationId: org.id } });
    expect(saved).not.toBeNull();
    expect(saved.ctaColor).toBe('#FFD100');
  });

  it('contributor cannot change the org theme (403)', async () => {
    const res = await request(app)
      .patch(`/api/organizations/${org.id}/theme`)
      .set(as(tokenC))
      .send({ primaryColor: '#000000' });
    expect(res.status).toBe(403);
  });

  /* ── PATCH /organizations/:id/problem-id-policy ─────────────── */

  it('manager updates the item-ID policy (regen runs)', async () => {
    const res = await request(app)
      .patch(`/api/organizations/${org.id}/problem-id-policy`)
      .set(as(tokenM))
      .send({ problemIdPolicy: 'topic_sequence', problemIdPrefix: 'TST' });
    expect(res.status).toBe(200);
    expect(res.body.problemIdPolicy).toBe('topic_sequence');
    expect(res.body.problemIdPrefix).toBe('TST');
    expect(typeof res.body.totalProblems).toBe('number');
  });

  it('contributor cannot change the item-ID policy (403)', async () => {
    const res = await request(app)
      .patch(`/api/organizations/${org.id}/problem-id-policy`)
      .set(as(tokenC))
      .send({ problemIdPolicy: 'topic_sequence', problemIdPrefix: 'HACK' });
    expect(res.status).toBe(403);
  });

  it('topic-only edit keeps endorsements and an endorsed stage', async () => {
    const before = await prisma.problem.findUnique({ where: { id: problemId } });
    const res = await request(app)
      .put(`/api/problems/${problemId}`)
      .set(as(tokenM))
      .send({ topics: ['Algebra', 'Geometry'], baseUpdatedAt: before.updatedAt.toISOString() });
    expect(res.status).toBe(200);
    const after = await prisma.problem.findUnique({ where: { id: problemId } });
    expect(after.topics).toEqual(['Algebra', 'Geometry']);
    expect(after.endorsements).toBe(2);
    expect(after.stage).toBe('Endorsed');
  });

  /* ── Problem comment flows (happy path) ─────────────────────── */

  it('creates a comment on a problem', async () => {
    const res = await request(app)
      .post(`/api/problems/${problemId}/comments`)
      .set(as(tokenM))
      .send({ body: 'needs a diagram' });
    expect(res.status).toBe(200);
    expect(res.body.body).toBe('needs a diagram');
    expect(res.body.user.id).toBeTruthy();
    commentId = res.body.id;
  });

  it('rejects an empty comment (400)', async () => {
    const res = await request(app)
      .post(`/api/problems/${problemId}/comments`)
      .set(as(tokenM))
      .send({ body: '   ' });
    expect(res.status).toBe(400);
  });

  it('replies to a comment and lists the tree', async () => {
    const res = await request(app)
      .post(`/api/problems/${problemId}/comments`)
      .set(as(tokenC))
      .send({ body: 'agree — add it', parentId: commentId });
    expect(res.status).toBe(200);
    expect(res.body.parentId).toBe(commentId);
    replyId = res.body.id;

    const list = await request(app).get(`/api/problems/${problemId}/comments`).set(as(tokenC));
    expect(list.status).toBe(200);
    const top = list.body.find((c) => c.id === commentId);
    expect(top.replies.some((r) => r.id === replyId)).toBe(true);
  });

  it('rejects a parent comment from another problem (400)', async () => {
    const other = await prisma.problem.create({
      data: {
        organizationId: org.id,
        authorId: (await prisma.user.findFirst({ where: { email: { startsWith: 'orgr-mgr-' } } })).id,
        displayId: 'ORG-0002',
        ...(await import('../lib/secureRecords.js')).problemSecureData({ latex: '$y$' }),
        topics: [],
        difficulty: '3',
        stage: 'Draft',
      },
    });
    const res = await request(app)
      .post(`/api/problems/${problemId}/comments`)
      .set(as(tokenM))
      .send({ body: 'bad parent', parentId: '00000000-0000-0000-0000-000000000000' });
    expect(res.status).toBe(400);
    await prisma.problem.deleteMany({ where: { id: other.id } }).catch(() => {});
  });

  it('toggles a like on then off', async () => {
    const actor = require('jsonwebtoken').decode(tokenC);
    const on = await request(app)
      .post(`/api/problems/${problemId}/comments/${commentId}/like`)
      .set(as(tokenC));
    expect(on.status).toBe(200);
    expect(on.body.likes).toContain(actor.userId);
    const off = await request(app)
      .post(`/api/problems/${problemId}/comments/${commentId}/like`)
      .set(as(tokenC));
    expect(off.status).toBe(200);
    expect(off.body.likes).not.toContain(actor.userId);
  });

  it('edits the author’s own comment and records editedAt', async () => {
    const res = await request(app)
      .put(`/api/problems/${problemId}/comments/${commentId}`)
      .set(as(tokenM))
      .send({ body: 'needs a diagram and a graph' });
    expect(res.status).toBe(200);
    expect(res.body.body).toBe('needs a diagram and a graph');
    expect(res.body.editedAt).toBeTruthy();
  });

  it('rejects an edit by a teammate who is not the author (403)', async () => {
    const res = await request(app)
      .put(`/api/problems/${problemId}/comments/${commentId}`)
      .set(as(tokenC))
      .send({ body: 'hijacked' });
    expect(res.status).toBe(403);
  });

  it('lets a manager delete a comment they do not own', async () => {
    const res = await request(app)
      .delete(`/api/problems/${problemId}/comments/${replyId}`)
      .set(as(tokenM));
    expect(res.status).toBe(200);
    expect(res.body.deletedAt).toBeTruthy();
    expect(res.body.body).toBe('');
    expect(res.body.deletedById).toBeTruthy();
  });

  it('owner deletes their own comment as a tombstone, replies included', async () => {
    const res = await request(app).delete(`/api/problems/${problemId}/comments/${commentId}`).set(as(tokenM));
    expect(res.status).toBe(200);
    expect(res.body.deletedAt).toBeTruthy();
    expect(res.body.body).toBe('');
    const rows = await prisma.problemComment.findMany({
      where: { OR: [{ id: commentId }, { id: replyId }] },
    });
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => Boolean(row.deletedAt))).toBe(true);
    expect(rows.every((row) => row.body === '')).toBe(true);
  });

  it('manager tag groups flow to /config so every topic dropdown stays in sync', async () => {
    const saved = await request(app)
      .patch('/api/tournament/settings')
      .set(as(tokenM))
      .send({ tagGroups: { subject: ['Cell Biology', 'Genetics', 'Chemistry'] } });
    expect(saved.status).toBe(200);

    const config = await request(app).get('/api/config').set(as(tokenM));
    expect(config.status).toBe(200);
    const subject = config.body.organization?.tagGroups?.subject;
    expect(subject).toEqual(['Cell Biology', 'Genetics', 'Chemistry']);

    // Restore the fixture org's tagGroups so the shared org-routes org stays
    // clean for other assertions.
    await request(app).patch('/api/tournament/settings').set(as(tokenM)).send({ tagGroups: {} });
  });
});
