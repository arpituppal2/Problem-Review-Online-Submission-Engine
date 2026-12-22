// Cross-phase acceptance journey (Phases 1–3):
// approve v1 → edit to v2 → pin v1 → compiled exam uses v1 → pin v2 is denied
// without a recorded override → another workspace cannot read the problem.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';

process.env.PROSE_FIELD_ENCRYPTION_KEY = process.env.PROSE_FIELD_ENCRYPTION_KEY || 'test-encryption-key';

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

describeDb('revision-bound approval acceptance journey', () => {
  let prisma;
  let org;
  let otherOrg;
  let user;
  let otherUser;
  let token;
  let otherToken;
  let problemId;
  let examId;
  let revisionOneId;

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const { sign } = await import('jsonwebtoken');
    const { problemSecureData } = await import('../lib/secureRecords.js');
    const { buildRevisionSnapshot, revisionContentHash } = await import('../lib/revisionSnapshot.js');

    const stamp = Date.now();
    org = await prisma.organization.create({
      data: { slug: `journey-${stamp}`, name: 'Journey Org', shortName: 'JO', updatedAt: new Date() },
    });
    otherOrg = await prisma.organization.create({
      data: { slug: `journey-other-${stamp}`, name: 'Other Org', shortName: 'OO', updatedAt: new Date() },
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
    user = await makeUser(`journey-${stamp}@test.dev`, 'Jour', 'Ney', 'JN');
    otherUser = await makeUser(`journey-other-${stamp}@test.dev`, 'Other', 'User', 'OU');
    await prisma.organizationMembership.create({
      data: { userId: user.id, organizationId: org.id, role: 'prose_manager', status: 'approved', updatedAt: new Date() },
    });
    await prisma.organizationMembership.create({
      data: { userId: otherUser.id, organizationId: otherOrg.id, role: 'prose_manager', status: 'approved', updatedAt: new Date() },
    });
    await prisma.user.update({ where: { id: user.id }, data: { activeOrganizationId: org.id } });
    await prisma.user.update({ where: { id: otherUser.id }, data: { activeOrganizationId: otherOrg.id } });
    token = sign(
      { userId: user.id, sessionVersion: user.sessionVersion, exp: Math.floor(Date.now() / 1000) + 3600 },
      process.env.JWT_SECRET || 'test-secret'
    );
    otherToken = sign(
      { userId: otherUser.id, sessionVersion: otherUser.sessionVersion, exp: Math.floor(Date.now() / 1000) + 3600 },
      process.env.JWT_SECRET || 'test-secret'
    );

    const problem = await prisma.problem.create({
      data: {
        organizationId: org.id,
        authorId: user.id,
        displayId: 'J-0001',
        ...problemSecureData({ latex: 'Version one $x$', solution: 'one', answer: '1' }),
        topics: ['Algebra'],
        difficulty: '4',
        stage: 'Endorsed',
      },
    });
    problemId = problem.id;
    const snapshotOne = buildRevisionSnapshot(problem);
    const revisionOne = await prisma.problemRevision.create({
      data: {
        problemId,
        userId: user.id,
        changes: { latex: { old: '', new: 'Version one $x$' } },
        snapshot: snapshotOne,
        contentHash: revisionContentHash(snapshotOne),
        version: 1,
      },
    });
    revisionOneId = revisionOne.id;
    // v1 was the latest when it was approved. A later edit must not move the
    // approval to the new content.
    await prisma.problem.update({
      where: { id: problemId },
      data: { approvedRevisionId: revisionOneId, approvedFeedbackId: null },
    });
    const updated = await prisma.problem.update({
      where: { id: problemId },
      data: {
        ...problemSecureData({ latex: 'Version two $x$', solution: 'two', answer: '2' }),
        stage: 'Needs Review',
      },
    });
    const snapshotTwo = buildRevisionSnapshot(updated);
    await prisma.problemRevision.create({
      data: {
        problemId,
        userId: user.id,
        changes: { latex: { old: 'Version one $x$', new: 'Version two $x$' } },
        snapshot: snapshotTwo,
        contentHash: revisionContentHash(snapshotTwo),
        version: 2,
      },
    });

    // The journey is about pinning, not exam creation or plan limits; create
    // the paper directly and exercise the real pin/manifest routes below.
    const exam = await prisma.exam.create({
      data: {
        organizationId: org.id,
        authorId: user.id,
        name: 'Journey Exam',
        competition: '',
        sections: [{ name: 'A', slotCount: 4 }],
        lifecycle: 'Draft',
      },
    });
    examId = exam.id;
  }, 30000);

  afterAll(async () => {
    if (!prisma) return;
    await prisma.examPinException.deleteMany({ where: { examId } }).catch(() => {});
    await prisma.examProblem.deleteMany({ where: { examId } }).catch(() => {});
    await prisma.examRevision.deleteMany({ where: { examId } }).catch(() => {});
    await prisma.exam.deleteMany({ where: { id: examId } }).catch(() => {});
    await prisma.problemRevision.deleteMany({ where: { problemId } }).catch(() => {});
    await prisma.problem.deleteMany({ where: { id: problemId } }).catch(() => {});
    await prisma.organizationMembership.deleteMany({ where: { organizationId: { in: [org.id, otherOrg.id] } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: [user.id, otherUser.id] } } }).catch(() => {});
    await prisma.organization.deleteMany({ where: { id: { in: [org.id, otherOrg.id] } } }).catch(() => {});
    await prisma.$disconnect();
  });

  it('pins the approved revision and compiled content comes from that revision', async () => {
    const res = await request(app)
      .post(`/api/exams/${examId}/problems`)
      .set('authorization', `Bearer ${token}`)
      .send({ problemId, revisionId: revisionOneId, sectionIndex: 0 });
    expect(res.status).toBe(200);
    const assignment = res.body.examProblemAssignments[0];
    expect(assignment.pinnedVersion).toBe(1);
    expect(assignment.pinnedContent.latex).toBe('Version one $x$');
  });

  it('denies pinning the current, unapproved revision without an override', async () => {
    const res = await request(app)
      .post(`/api/exams/${examId}/problems`)
      .set('authorization', `Bearer ${token}`)
      .send({ problemId, sectionIndex: 0 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('APPROVAL_REQUIRED');
    expect(res.body.error.details.state).toBe('superseded');
  });

  it('records a reasoned override when a director chooses the unapproved revision', async () => {
    const res = await request(app)
      .post(`/api/exams/${examId}/problems`)
      .set('authorization', `Bearer ${token}`)
      .send({
        problemId,
        sectionIndex: 0,
        allowUnapproved: true,
        overrideReason: 'Director reviewed v2 directly before pinning',
      });
    expect(res.status).toBe(200);
    const pinned = res.body.examProblemAssignments.find((a) => a.pinnedVersion === 2);
    expect(pinned).toBeTruthy();
    const exception = await prisma.examPinException.findFirst({
      where: { examId, problemId, revisionId: pinned.pinnedRevisionId },
    });
    expect(exception?.reason).toContain('Director reviewed');
  });

  it('does not expose the problem or its revisions to another workspace', async () => {
    const problem = await request(app)
      .get(`/api/problems/${problemId}`)
      .set('authorization', `Bearer ${otherToken}`);
    expect(problem.status).toBe(404);
    const history = await request(app)
      .get(`/api/problems/${problemId}/revisions`)
      .set('authorization', `Bearer ${otherToken}`);
    expect(history.status).toBe(404);
  });
});
