// Phase 1 acceptance (T-05): approval is bound to the revision a reviewer
// read, survives an edit to a newer revision, and is cleared only when the
// approved row itself is amended or withdrawn. A revision id from another
// problem must be rejected, never silently accepted.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';

// `config/env.js` reads this at import time. Set a deterministic key before the
// app (and security helpers) are loaded so the snapshot assertions can prove
// the stored JSON is ciphertext.
process.env.PROSE_FIELD_ENCRYPTION_KEY =
  process.env.PROSE_FIELD_ENCRYPTION_KEY || 'test-encryption-key';

const { app } = await import('../index.js');

const url = process.env.DATABASE_URL || process.env.DIRECT_URL;
const hasDb = async () => {
  if (!url) return false;
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 2000 });
  try {
    await pool.query('select 1');
    await pool.end();
    return true;
  } catch {
    await pool.end().catch(() => {});
    return false;
  }
};

const dbReady = await hasDb();
const describeDb = dbReady ? describe : describe.skip;

describeDb('revision-bound approval acceptance (Phase 1)', () => {
  let prisma;
  let org;
  let otherOrg;
  let author;
  let reviewer;
  let reviewerTwo;
  let admin;
  let authorToken;
  let reviewerToken;
  let reviewerTwoToken;
  let adminToken;
  let problemId;
  let legacyProblemId;
  let foreignProblemId;
  let foreignRevisionId;
  let revisions = [];
  let v5RevisionId;
  let feedbackId;
  let feedbackTwoId;

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const { sign } = await import('jsonwebtoken');
    const { problemSecureData } = await import('../lib/secureRecords.js');
    const { buildRevisionSnapshot, revisionContentHash } = await import('../lib/revisionSnapshot.js');

    const stamp = Date.now();
    org = await prisma.organization.create({
      data: { slug: `approval-${stamp}`, name: 'Approval Org', shortName: 'AO', updatedAt: new Date() },
    });
    otherOrg = await prisma.organization.create({
      data: { slug: `approval-other-${stamp}`, name: 'Other Org', shortName: 'OO', updatedAt: new Date() },
    });

    const makeUser = async (email, first, last, initials) =>
      prisma.user.create({
        data: {
          emailVerifiedAt: new Date(),
          email,
          password: 'x',
          firstName: first,
          lastName: last,
          initials,
          mathExp: '',
          updatedAt: new Date(),
        },
      });
    author = await makeUser(`approval-author-${stamp}@test.dev`, 'Ada', 'Author', 'AA');
    reviewer = await makeUser(`approval-reviewer-${stamp}@test.dev`, 'Rev', 'One', 'RO');
    reviewerTwo = await makeUser(`approval-reviewer2-${stamp}@test.dev`, 'Rev', 'Two', 'RT');
    admin = await makeUser(`approval-admin-${stamp}@test.dev`, 'Ad', 'Min', 'AM');
    const users = [author, reviewer, reviewerTwo, admin];
    for (const [index, user] of users.entries()) {
      await prisma.organizationMembership.create({
        data: {
          userId: user.id,
          organizationId: org.id,
          role: 'prose_manager',
          status: 'approved',
          updatedAt: new Date(),
        },
      });
      await prisma.user.update({
        where: { id: user.id },
        data: { activeOrganizationId: org.id },
      });
      void index;
    }
    const secret = process.env.JWT_SECRET || 'test-secret';
    const tokenFor = (user) =>
      sign(
        { userId: user.id, sessionVersion: user.sessionVersion, exp: Math.floor(Date.now() / 1000) + 3600 },
        secret
      );
    authorToken = tokenFor(author);
    reviewerToken = tokenFor(reviewer);
    reviewerTwoToken = tokenFor(reviewerTwo);
    adminToken = tokenFor(admin);

    const makeRevision = async (row, version, label) => {
      const snapshot = buildRevisionSnapshot(row);
      return prisma.problemRevision.create({
        data: {
          problemId: row.id,
          userId: author.id,
          changes: { latex: { old: '', new: label } },
          snapshot,
          contentHash: revisionContentHash(snapshot),
          version,
        },
      });
    };

    let row = await prisma.problem.create({
      data: {
        organizationId: org.id,
        authorId: author.id,
        displayId: `AP-${String(stamp).slice(-6)}1`,
        ...problemSecureData({ latex: 'Version one', solution: 'one', answer: '1' }),
        topics: ['Algebra'],
        difficulty: '4',
        stage: 'Idea',
      },
    });
    problemId = row.id;
    revisions = [await makeRevision(row, 1, 'Version one')];
    for (const [version, label] of [
      [2, 'Version two'],
      [3, 'Version three'],
      [4, 'Version four'],
    ]) {
      row = await prisma.problem.update({
        where: { id: problemId },
        data: {
          ...problemSecureData({ latex: label, solution: `solution ${version}`, answer: String(version) }),
          updatedAt: new Date(Date.now() + version * 1000),
        },
      });
      revisions.push(await makeRevision(row, version, label));
    }

    const foreign = await prisma.problem.create({
      data: {
        organizationId: org.id,
        authorId: author.id,
        displayId: `AP-${String(stamp).slice(-6)}2`,
        ...problemSecureData({ latex: 'Another problem', solution: 'other', answer: '9' }),
        topics: ['Geometry'],
        difficulty: '5',
        stage: 'Idea',
      },
    });
    foreignProblemId = foreign.id;
    const foreignRevision = await makeRevision(foreign, 1, 'Another problem');
    foreignRevisionId = foreignRevision.id;

    // A problem endorsed in the old world has a stage but no revision pointer.
    const legacy = await prisma.problem.create({
      data: {
        organizationId: org.id,
        authorId: author.id,
        displayId: `AP-${String(stamp).slice(-6)}3`,
        ...problemSecureData({ latex: 'Legacy problem', solution: 'old', answer: '0' }),
        topics: ['Algebra'],
        difficulty: '3',
        stage: 'Endorsed',
      },
    });
    legacyProblemId = legacy.id;
  }, 60000);

  afterAll(async () => {
    if (!prisma) return;
    const userIds = [author?.id, reviewer?.id, reviewerTwo?.id, admin?.id].filter(Boolean);
    await prisma.feedback
      .deleteMany({ where: { problem: { organizationId: { in: [org?.id, otherOrg?.id].filter(Boolean) } } } })
      .catch(() => {});
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
    await prisma.problemRevision.deleteMany({ where: { problemId: { in: [problemId, foreignProblemId].filter(Boolean) } } }).catch(() => {});
    await prisma.problem.deleteMany({ where: { organizationId: { in: [org?.id, otherOrg?.id].filter(Boolean) } } }).catch(() => {});
    await prisma.organizationMembership.deleteMany({ where: { organizationId: { in: [org?.id, otherOrg?.id].filter(Boolean) } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => {});
    await prisma.organization.deleteMany({ where: { id: { in: [org?.id, otherOrg?.id].filter(Boolean) } } }).catch(() => {});
    await prisma.$disconnect();
  });

  const getProblem = async (token = authorToken) => {
    const res = await request(app)
      .get(`/api/problems/${problemId}`)
      .set('authorization', `Bearer ${token}`);
    return res;
  };

  const endorse = async (token, revisionId, feedback) =>
    request(app)
      .post('/api/feedback')
      .set('authorization', `Bearer ${token}`)
      .send({
        problemId,
        revisionId,
        feedback,
        work: 'Worked through the algebra and checked the boundary case.',
        answer: '1',
        isEndorsement: true,
      });

  it('binds an endorsement to v4 and projects actor, time and rationale', async () => {
    const res = await endorse(reviewerToken, revisions[3].id, 'Clear and original.');
    expect(res.status).toBe(200);
    feedbackId = res.body.id;
    expect(feedbackId).toBeTruthy();

    const stored = await prisma.problem.findUnique({ where: { id: problemId } });
    expect(stored.approvedRevisionId).toBe(revisions[3].id);
    expect(stored.approvedFeedbackId).toBe(feedbackId);

    const get = await getProblem();
    expect(get.status).toBe(200);
    expect(get.body.latestRevisionId).toBe(revisions[3].id);
    expect(get.body.latestVersion).toBe(4);
    expect(get.body.approval).toMatchObject({
      revisionId: revisions[3].id,
      version: 4,
      isCurrent: true,
      legacy: false,
      decision: 'endorsed',
      rationale: 'Clear and original.',
    });
    expect(get.body.approval.actor?.name).toBe('Rev One');
    expect(get.body.approval.decidedAt).toBeTruthy();
    expect(typeof get.body._displayStatus).toBe('string');
  });

  it('keeps the approval when the rationale is amended', async () => {
    const res = await request(app)
      .patch(`/api/feedback/${feedbackId}`)
      .set('authorization', `Bearer ${reviewerToken}`)
      .send({ comment: 'Clear, original, and well motivated.' });
    expect(res.status).toBe(200);

    const get = await getProblem();
    expect(get.body.approval.revisionId).toBe(revisions[3].id);
    expect(get.body.approval.rationale).toBe('Clear, original, and well motivated.');
    expect(get.body.approval.amendedAt).toBeTruthy();
  });

  it('clears the pointers when that endorsement is amended to a non-endorsement', async () => {
    const res = await request(app)
      .patch(`/api/feedback/${feedbackId}`)
      .set('authorization', `Bearer ${reviewerToken}`)
      .send({ isEndorsement: false });
    expect(res.status).toBe(200);

    const get = await getProblem();
    expect(get.body.approval.revisionId).toBeNull();
    expect(get.body.approval.legacy).toBe(false);

    const stored = await prisma.problem.findUnique({ where: { id: problemId } });
    expect(stored.approvedRevisionId).toBeNull();
    expect(stored.approvedFeedbackId).toBeNull();
  });

  it('restores the pointer when the amendment becomes an endorsement again', async () => {
    const res = await request(app)
      .patch(`/api/feedback/${feedbackId}`)
      .set('authorization', `Bearer ${reviewerToken}`)
      .send({ isEndorsement: true });
    expect(res.status).toBe(200);

    const get = await getProblem();
    expect(get.body.approval.revisionId).toBe(revisions[3].id);
    expect(get.body.approval.version).toBe(4);
  });

  it('keeps v4 approved after the problem is edited to v5, and writes an encrypted v5 snapshot', async () => {
    const before = await prisma.problem.findUnique({ where: { id: problemId } });
    const res = await request(app)
      .put(`/api/problems/${problemId}`)
      .set('authorization', `Bearer ${authorToken}`)
      .send({
        latex: 'Version five',
        baseUpdatedAt: before.updatedAt.toISOString(),
        commitMessage: 'Rework after review',
      });
    expect(res.status).toBe(200);

    const get = await getProblem();
    expect(get.body.latestVersion).toBe(5);
    expect(get.body.latestRevisionId).not.toBe(revisions[3].id);
    expect(get.body.approval.revisionId).toBe(revisions[3].id);
    expect(get.body.approval.version).toBe(4);
    expect(get.body.approval.isCurrent).toBe(false);
    expect(get.body.approval.actor?.name).toBe('Rev One');
    expect(get.body.approval.rationale).toBe('Clear, original, and well motivated.');

    const { decryptRevisionSnapshot } = await import('../lib/revisionSnapshot.js');
    const latest = await prisma.problemRevision.findFirst({
      where: { problemId },
      orderBy: { version: 'desc' },
    });
    v5RevisionId = latest.id;
    expect(latest.version).toBe(5);
    expect(latest.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(latest.snapshot).toBeTruthy();
    expect(String(latest.snapshot.latex)).not.toBe('Version five');
    expect(JSON.stringify(latest.snapshot)).not.toContain('Version five');
    expect(decryptRevisionSnapshot(latest.snapshot).latex).toBe('Version five');
  });

  it('rejects a revision that belongs to another problem', async () => {
    const res = await endorse(reviewerTwoToken, foreignRevisionId, 'Wrong problem.');
    expect(res.status).toBe(400);
    expect(res.body.error?.code).toBe('REVISION_NOT_FOUND');
    expect(await prisma.feedback.count({ where: { userId: reviewerTwo.id, problemId } })).toBe(0);
  });

  it('moves approval to a new endorsement of v5 and leaves it alone when an older endorsement is withdrawn', async () => {
    const res = await endorse(reviewerTwoToken, v5RevisionId, 'Solid revision.');
    expect(res.status).toBe(200);
    feedbackTwoId = res.body.id;

    let get = await getProblem();
    expect(get.body.approval.version).toBe(5);
    expect(get.body.approval.actor?.name).toBe('Rev Two');
    expect(get.body.approval.rationale).toBe('Solid revision.');

    // Withdrawing the old v4 endorsement is history; the v5 approval stays.
    const old = await request(app)
      .delete(`/api/feedback/${feedbackId}`)
      .set('authorization', `Bearer ${adminToken}`);
    expect(old.status).toBe(200);
    get = await getProblem();
    expect(get.body.approval.version).toBe(5);
    expect(get.body.approval.actor?.name).toBe('Rev Two');

    const stored = await prisma.problem.findUnique({ where: { id: problemId } });
    expect(stored.approvedFeedbackId).toBe(feedbackTwoId);
  });

  it('clears the pointers when the current endorsement is withdrawn', async () => {
    const res = await request(app)
      .delete(`/api/feedback/${feedbackTwoId}`)
      .set('authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);

    const get = await getProblem();
    expect(get.body.approval.revisionId).toBeNull();
    const stored = await prisma.problem.findUnique({ where: { id: problemId } });
    expect(stored.approvedRevisionId).toBeNull();
    expect(stored.approvedFeedbackId).toBeNull();
  });

  it('resolves a legacy endorsed problem to a null revision and labels it legacy', async () => {
    const res = await request(app)
      .get(`/api/problems/${legacyProblemId}`)
      .set('authorization', `Bearer ${authorToken}`);
    expect(res.status).toBe(200);
    expect(res.body.approval.revisionId).toBeNull();
    expect(res.body.approval.version).toBeNull();
    expect(res.body.approval.legacy).toBe(true);
  });
});
