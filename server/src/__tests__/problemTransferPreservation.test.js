// Transfer must never strip a problem's review history: feedbacks,
// revisions, and comments ride along untouched when authorship moves,
// whether via problem transfer or erase-with-transfer disposition.
// Live DB (skips without, like the other live suites).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';

process.env.PROSE_FIELD_ENCRYPTION_KEY = process.env.PROSE_FIELD_ENCRYPTION_KEY || 'test-encryption-key';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-transfer-preserve';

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

describeDb('transfer preserves review history vs live DB', () => {
  let app;
  let prisma;
  let org;
  let author;
  let reviewer;
  let recipient;
  let manager;
  let authorToken;
  let recipientToken;
  let problemId;
  const slug = `transfer-preserve-${Date.now()}`;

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
      data: { slug, name: 'Transfer Preserve Test', shortName: 'TPT', updatedAt: new Date() },
    });
    const mkUser = (email, firstName) =>
      prisma.user.create({
        data: {
        emailVerifiedAt: new Date(), email, password: 'x', firstName, lastName: 'T', initials: 'TT', mathExp: '', updatedAt: new Date() },
      });
    author = await mkUser(`tp-author-${Date.now()}@test.dev`, 'Auth');
    reviewer = await mkUser(`tp-reviewer-${Date.now()}@test.dev`, 'Revi');
    recipient = await mkUser(`tp-recip-${Date.now()}@test.dev`, 'Reci');
    manager = await mkUser(`tp-mgr-${Date.now()}@test.dev`, 'Mana');
    const mkMember = (userId, role) =>
      prisma.organizationMembership.create({
        data: { userId, organizationId: org.id, role, status: 'approved', updatedAt: new Date() },
      });
    await mkMember(author.id, 'contributor');
    await mkMember(reviewer.id, 'contributor');
    await mkMember(recipient.id, 'contributor');
    await mkMember(manager.id, 'prose_manager');
    await prisma.user.updateMany({
      where: { id: { in: [author.id, reviewer.id, recipient.id, manager.id] } },
      data: { activeOrganizationId: org.id },
    });
    authorToken = await sign(author);
    recipientToken = await sign(recipient);
    const problem = await prisma.problem.create({
      data: {
        organizationId: org.id,
        authorId: author.id,
        latex: 'Preserve my reviews',
        difficulty: '5',
        stage: 'Idea',
        examType: 'Numerical Answer',
        topics: [],
        updatedAt: new Date(),
      },
    });
    problemId = problem.id;
    await prisma.feedback.create({
      data: {
        problemId,
        userId: reviewer.id,
        answer: '42',
        work: '',
        feedback: 'Looks good',
        needsReview: true,
      },
    });
    await prisma.problemRevision.create({
      data: { problemId, userId: author.id, changes: { latex: { old: '', new: 'x' } }, version: 1 },
    });
    await prisma.problemComment.create({
      data: { problemId, userId: reviewer.id, body: 'Nice one' },
    });
  }, 30000);

  afterAll(async () => {
    if (!prisma) return;
    await prisma.feedback.deleteMany({ where: { problemId } }).catch(() => {});
    await prisma.problemRevision.deleteMany({ where: { problemId } }).catch(() => {});
    await prisma.problemComment.deleteMany({ where: { problemId } }).catch(() => {});
    await prisma.problem.deleteMany({ where: { organizationId: org.id } }).catch(() => {});
    await prisma.organizationMembership.deleteMany({ where: { organizationId: org.id } }).catch(() => {});
    await prisma.organization.deleteMany({ where: { id: org.id } }).catch(() => {});
    if (author) {
      await prisma.user
        .deleteMany({ where: { id: { in: [author.id, reviewer.id, recipient.id, manager.id] } } })
        .catch(() => {});
    }
    await prisma.$disconnect();
  });

  const counts = async () => ({
    feedback: await prisma.feedback.count({ where: { problemId } }),
    revisions: await prisma.problemRevision.count({ where: { problemId } }),
    comments: await prisma.problemComment.count({ where: { problemId } }),
  });

  it('problem transfer keeps feedbacks, revisions, and comments', async () => {
    expect(await counts()).toEqual({ feedback: 1, revisions: 1, comments: 1 });
    const res = await request(app)
      .post(`/api/problems/${problemId}/transfer`)
      .set('Authorization', `Bearer ${authorToken}`)
      .send({ toUserId: recipient.id });
    expect(res.status).toBe(200);
    // History rides along untouched.
    expect(await counts()).toEqual({ feedback: 1, revisions: 1, comments: 1 });
    const fb = await prisma.feedback.findFirst({ where: { problemId } });
    expect(fb?.feedback).toBe('Looks good');
    // Read as the new author: G9 intentionally redacts feedbacks from a
    // manager who has not reviewed the problem. The author must still see the
    // preserved review history after the transfer.
    const res2 = await request(app)
      .get(`/api/problems/${problemId}`)
      .set('Authorization', `Bearer ${recipientToken}`);
    expect(res2.status).toBe(200);
    expect(res2.body?.feedbacks?.length || res2.body?.problem?.feedbacks?.length || 0).toBeGreaterThan(0);
  });
});
