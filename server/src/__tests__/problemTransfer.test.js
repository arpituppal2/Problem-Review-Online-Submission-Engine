// Problem transfer + erase content disposition, end to end vs live DB.
// Needs DATABASE_URL (skips without, like the other live suites).

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';

process.env.PROSE_FIELD_ENCRYPTION_KEY = process.env.PROSE_FIELD_ENCRYPTION_KEY || 'test-encryption-key';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-transfer';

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

describeDb('problem transfer + erase disposition vs live DB', () => {
  let app;
  let prisma;
  let org;
  let author;
  let recipient;
  let manager;
  let authorToken;
  let recipientToken;
  let managerToken;
  let problemId;
  const slug = `transfer-${Date.now()}`;

  // A live app session must carry the account's session generation: the token
  // the server mints always does, and one without it reads as revoked.
  const sign = async (account) => {
    const { sign } = await import('jsonwebtoken');
    return sign(
      {
        userId: account.id,
        sessionVersion: account.sessionVersion,
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      process.env.JWT_SECRET
    );
  };

  beforeAll(async () => {
    ({ app } = await import('../index.js'));
    ({ default: prisma } = await import('../lib/db.js'));
    org = await prisma.organization.create({
      data: { slug, name: 'Transfer Test', shortName: 'TT', updatedAt: new Date() },
    });
    const mkUser = (email, firstName) =>
      prisma.user.create({
        data: {
        emailVerifiedAt: new Date(), email, password: 'x', firstName, lastName: 'T', initials: 'TT', mathExp: '', updatedAt: new Date() },
      });
    author = await mkUser(`transfer-author-${Date.now()}@test.dev`, 'Auth');
    recipient = await mkUser(`transfer-recip-${Date.now()}@test.dev`, 'Recip');
    manager = await mkUser(`transfer-mgr-${Date.now()}@test.dev`, 'Manag');
    const mkMember = (userId, role) =>
      prisma.organizationMembership.create({
        data: { userId, organizationId: org.id, role, status: 'approved', updatedAt: new Date() },
      });
    await mkMember(author.id, 'contributor');
    await mkMember(recipient.id, 'contributor');
    await mkMember(manager.id, 'prose_manager');
    await prisma.user.updateMany({
      where: { id: { in: [author.id, recipient.id, manager.id] } },
      data: { activeOrganizationId: org.id },
    });
    authorToken = await sign(author);
    recipientToken = await sign(recipient);
    managerToken = await sign(manager);
    const problem = await prisma.problem.create({
      data: {
        organizationId: org.id,
        authorId: author.id,
        latex: 'Transfer me',
        difficulty: '5',
        stage: 'Idea',
        examType: 'Numerical Answer',
        topics: [],
        updatedAt: new Date(),
      },
    });
    problemId = problem.id;
  }, 30000);

  afterAll(async () => {
    if (!prisma) return;
    await prisma.problem.deleteMany({ where: { organizationId: org.id } }).catch(() => {});
    await prisma.organizationMembership.deleteMany({ where: { organizationId: org.id } }).catch(() => {});
    await prisma.organization.deleteMany({ where: { id: org.id } }).catch(() => {});
    if (author) await prisma.user.deleteMany({ where: { id: { in: [author.id, recipient.id, manager.id] } } }).catch(() => {});
    await prisma.$disconnect();
  });

  it('rejects transfer by a stranger', async () => {
    const res = await request(app)
      .post(`/api/problems/${problemId}/transfer`)
      .set('Authorization', `Bearer ${recipientToken}`)
      .send({ toUserId: recipient.id });
    expect(res.status).toBe(403);
  });

  it('lets the author transfer to an approved member', async () => {
    const res = await request(app)
      .post(`/api/problems/${problemId}/transfer`)
      .set('Authorization', `Bearer ${authorToken}`)
      .send({ toUserId: recipient.id });
    expect(res.status).toBe(200);
    const row = await prisma.problem.findUnique({ where: { id: problemId } });
    expect(row.authorId).toBe(recipient.id);
    // display ID stability is covered by contract: id unchanged
    expect(row.id).toBe(problemId);
  });

  it('rejects transfer to a non-member', async () => {
    const res = await request(app)
      .post(`/api/problems/${problemId}/transfer`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ toUserId: '00000000-0000-0000-0000-000000000000' });
    expect(res.status).toBe(400);
  });

  it('erase with transfer disposition reassigns before erasing', async () => {
    // problemId is now authored by recipient; erase recipient → transfer to author
    const res = await request(app)
      .delete(`/api/admin/users/${recipient.id}/account`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ contentDisposition: 'transfer', transferToUserId: author.id });
    expect(res.status).toBe(200);
    const row = await prisma.problem.findUnique({ where: { id: problemId } });
    expect(row.authorId).toBe(author.id);
  });

  it('erase with delete disposition keeps published problems', async () => {
    const published = await prisma.problem.create({
      data: {
        organizationId: org.id,
        authorId: author.id,
        latex: 'Published, do not bulk delete',
        difficulty: '5',
        stage: 'Hall of Fame',
        archiveStatus: 'Officially used',
        examType: 'Numerical Answer',
        topics: [],
        updatedAt: new Date(),
      },
    });
    const res = await request(app)
      .delete(`/api/admin/users/${author.id}/account`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ contentDisposition: 'delete' });
    expect(res.status).toBe(200);
    expect(res.body.message).toContain('published problem');
    // protected problem survives; the ordinary one is gone
    expect(await prisma.problem.findUnique({ where: { id: published.id } })).toBeTruthy();
    expect(await prisma.problem.findUnique({ where: { id: problemId } })).toBeNull();
  });
});
