// Audit regression: org isolation at the ROUTE layer.
//
// The app connects as the postgres role (RLS bypassed), so app-layer scoping
// is the real enforcement. A prior audit found exam-comment, exam admin
// (lock/unlock/testsolve) and problem-comment routes operating on IDs with no
// org check. These pin the fixes: every cross-org access must 404, and the
// same-org happy path must still work.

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

describeDb('route-level org isolation', () => {
  let prisma;
  let orgA, orgB, userA, userB, tokenA, tokenB;
  let examId, commentId, problemId;
  // 0a (2026-08-16 phase-2 brief): answer-key revision history must be
  // admin/author-only. A contributor (same org) gets 403, a cross-org
  // member gets 404, the author still reads full history.
  let revisionProblemId, contributorId, contributorToken;
  // 0b (2026-08-16 phase-2 brief): reconstructed audit — cross-org problem
  // pinning via slots (would leak content + answer keys), and member emails
  // leaking to any member via discussions/subteams.
  let orgBProblemId, subteamId, contributorEmail;
  let foreignExamId, foreignAssignmentId, testsolveSessionId;
  let foreignSubteamId, foreignSubteamMemberId;

  const sign = (payload) =>
    require('jsonwebtoken').sign(
      { ...payload, exp: Math.floor(Date.now() / 1000) + 3600 },
      process.env.JWT_SECRET || 'test-secret'
    );

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const { problemSecureData } = await import('../lib/secureRecords.js');
    const stamp = Date.now();

    const mkOrg = async (slug, name) => {
      const org = await prisma.organization.create({
        data: { slug, name, shortName: name.slice(0, 4), updatedAt: new Date() },
      });
      const user = await prisma.user.create({
        data: {
          emailVerifiedAt: new Date(),
          email: `${slug}-${stamp}@test.dev`,
          password: 'x',
          firstName: slug,
          lastName: 'User',
          initials: slug.slice(0, 2).toUpperCase(),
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

    orgA = await mkOrg(`iso-a-${stamp}`, 'Isolation A');
    orgB = await mkOrg(`iso-b-${stamp}`, 'Isolation B');
    ({ org: orgA.org, user: userA, token: tokenA } = orgA);
    ({ org: orgB.org, user: userB, token: tokenB } = orgB);

    // Fixtures in org A: a problem, an exam with it assigned, and a comment.
    const problem = await prisma.problem.create({
      data: {
        organizationId: orgA.org.id,
        authorId: userA.id,
        displayId: 'I-0001',
        ...problemSecureData({ latex: '$x^2$', solution: 'x=1', answer: '1' }),
        topics: ['Algebra'],
        difficulty: '3',
        stage: 'Endorsed',
      },
    });
    problemId = problem.id;

    const { examSecureData } = await import('../lib/secureRecords.js');
    const exam = await prisma.exam.create({
      data: {
        organizationId: orgA.org.id,
        authorId: userA.id,
        ...examSecureData({ competition: 'ISO', name: 'Isolation Exam', description: null }),
        sections: [{ name: 'Q', slotCount: 1 }],
        lifecycle: 'Draft',
        documentKind: 'exam',
      },
    });
    examId = exam.id;
    await prisma.examProblem.create({
      data: { examId, problemId: problem.id, sectionIndex: 0, slotIndex: 0 },
    });

    const foreignExam = await prisma.exam.create({
      data: {
        organizationId: orgA.org.id,
        authorId: userA.id,
        ...examSecureData({ competition: 'ISO', name: 'Second Isolation Exam', description: null }),
        sections: [{ name: 'Q', slotCount: 1 }],
        lifecycle: 'Draft',
        documentKind: 'exam',
      },
    });
    foreignExamId = foreignExam.id;
    const foreignAssignment = await prisma.examProblem.create({
      data: { examId: foreignExam.id, problemId: problem.id, sectionIndex: 0, slotIndex: 0 },
    });
    foreignAssignmentId = foreignAssignment.id;
    const session = await prisma.testsolveSession.create({
      data: { examId: foreignExam.id, userId: userA.id, solverName: 'Audit Solver' },
    });
    testsolveSessionId = session.id;

    const comment = await prisma.examComment.create({
      data: { examId, userId: userA.id, body: 'audit comment', bodyCiphertext: 'audit comment' },
    });
    commentId = comment.id;

    // 0a fixture: a contributor in org A + a problem whose revision history
    // carries a plaintext answer change (the tracked 'answer' field).
    const contributor = await prisma.user.create({
      data: {
        emailVerifiedAt: new Date(),
        email: `iso-c-${stamp}@test.dev`,
        password: 'x',
        firstName: 'Carla',
        lastName: 'Contributor',
        initials: 'CC',
        mathExp: '',
        updatedAt: new Date(),
      },
    });
    contributorId = contributor.id;
    await prisma.organizationMembership.create({
      data: {
        userId: contributor.id,
        organizationId: orgA.org.id,
        role: 'contributor',
        status: 'approved',
        updatedAt: new Date(),
      },
    });
    await prisma.user.update({ where: { id: contributor.id }, data: { activeOrganizationId: orgA.org.id } });
    contributorToken = sign({ userId: contributor.id, sessionVersion: contributor.sessionVersion });

    // 0b fixture: a problem in org B (the cross-org target) + a subteam in
    // org A with the manager + contributor, and a paid plan so the
    // discussions surface is reachable.
    const orgBProblem = await prisma.problem.create({
      data: {
        organizationId: orgB.org.id,
        authorId: userB.id,
        displayId: `I-B-${stamp}`,
        ...problemSecureData({ latex: 'foreign', solution: 'foreign', answer: 'FOREIGNKEY' }),
        topics: ['Algebra'],
        difficulty: '3',
        stage: 'Active',
      },
    });
    orgBProblemId = orgBProblem.id;

    const subteam = await prisma.subteam.create({
      data: {
        organizationId: orgA.org.id,
        name: 'Isolation Subteam',
        description: '',
        color: null,
      },
    });
    subteamId = subteam.id;
    await prisma.subteamMember.createMany({
      data: [
        { subteamId: subteam.id, userId: userA.id, role: 'admin' },
        { subteamId: subteam.id, userId: contributor.id, role: 'contributor' },
      ],
    });
    const foreignSubteam = await prisma.subteam.create({
      data: { organizationId: orgA.org.id, name: 'Other Isolation Subteam' },
    });
    foreignSubteamId = foreignSubteam.id;
    const foreignMember = await prisma.subteamMember.create({
      data: { subteamId: foreignSubteam.id, userId: userA.id, role: 'contributor' },
    });
    foreignSubteamMemberId = foreignMember.id;
    await prisma.organization.update({
      where: { id: orgA.org.id },
      data: { settings: { billing: { planId: 'pro', status: 'active' } } },
    });

    const revProblem = await prisma.problem.create({
      data: {
        organizationId: orgA.org.id,
        authorId: userA.id,
        displayId: `I-A-${stamp}`,
        ...problemSecureData({ latex: 'x', solution: 'y', answer: 'SECRETKEY' }),
        topics: ['Algebra'],
        difficulty: '3',
        stage: 'Active',
      },
    });
    revisionProblemId = revProblem.id;
    await prisma.problemRevision.create({
      data: {
        problemId: revProblem.id,
        userId: userA.id,
        version: 1,
        changes: {
          answer: { old: 'OLDKEY', new: 'SECRETKEY' },
          latex: { old: 'x', new: 'x^2' },
        },
      },
    });
    contributorEmail = contributor.email;
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.examComment.deleteMany({ where: { examId } }).catch(() => {});
      await prisma.testsolveSession.deleteMany({ where: { id: testsolveSessionId } }).catch(() => {});
      await prisma.examProblem.deleteMany({ where: { examId: foreignExamId } }).catch(() => {});
      await prisma.exam.delete({ where: { id: foreignExamId } }).catch(() => {});
      await prisma.examProblem.deleteMany({ where: { examId } }).catch(() => {});
      await prisma.exam.delete({ where: { id: examId } }).catch(() => {});
      await prisma.problemComment.deleteMany({ where: { problemId } }).catch(() => {});
      await prisma.problem.delete({ where: { id: problemId } }).catch(() => {});
      await prisma.problemRevision.deleteMany({ where: { problemId: revisionProblemId } }).catch(() => {});
      await prisma.problem.delete({ where: { id: revisionProblemId } }).catch(() => {});
      await prisma.subteamMember.deleteMany({ where: { subteamId: foreignSubteamId } }).catch(() => {});
      await prisma.subteam.delete({ where: { id: foreignSubteamId } }).catch(() => {});
      await prisma.subteamMember.deleteMany({ where: { subteamId } }).catch(() => {});
      await prisma.subteam.delete({ where: { id: subteamId } }).catch(() => {});
      await prisma.problem.delete({ where: { id: orgBProblemId } }).catch(() => {});
      await prisma.organizationMembership
        .deleteMany({
          where: { userId: { in: [userA.id, userB.id, contributorId] } },
        })
        .catch(() => {});
      await prisma.user
        .deleteMany({ where: { id: { in: [userA.id, userB.id, contributorId] } } })
        .catch(() => {});
      await prisma.organization
        .deleteMany({ where: { id: { in: [orgA.org.id, orgB.org.id] } } })
        .catch(() => {});
      await prisma.$disconnect();
    }
  });

  const as = (token) => ({ Authorization: `Bearer ${token}` });

  it('blocks cross-org exam comment reads (404)', async () => {
    const res = await request(app).get(`/api/exams/${examId}/comments`).set(as(tokenB));
    expect(res.status).toBe(404);
  });

  it('blocks cross-org exam comment writes (404)', async () => {
    const res = await request(app)
      .post(`/api/exams/${examId}/comments`)
      .set(as(tokenB))
      .send({ body: 'intrusion' });
    expect(res.status).toBe(404);
  });

  it('blocks cross-org exam comment deletes (404)', async () => {
    const res = await request(app).delete(`/api/exams/${examId}/comments/${commentId}`).set(as(tokenB));
    expect(res.status).toBe(404);
  });

  it('blocks cross-org exam admin actions (lock → 404)', async () => {
    const res = await request(app).post(`/api/exams/${examId}/lock`).set(as(tokenB)).send({ timeLimit: 30 });
    expect(res.status).toBe(404);
  });

  it('blocks cross-org testsolve session reads (404)', async () => {
    const res = await request(app).get(`/api/exams/${examId}/testsolve/sessions`).set(as(tokenB));
    expect(res.status).toBe(404);
  });

  it('blocks cross-org problem comments (404)', async () => {
    const read = await request(app).get(`/api/problems/${problemId}/comments`).set(as(tokenB));
    expect(read.status).toBe(404);
    const write = await request(app)
      .post(`/api/problems/${problemId}/comments`)
      .set(as(tokenB))
      .send({ body: 'intrusion' });
    expect(write.status).toBe(404);
  });

  it('0a: redacts answer-key fields from contributor revision history (200)', async () => {
    const res = await request(app)
      .get(`/api/problems/${revisionProblemId}/revisions`)
      .set(as(contributorToken));
    expect(res.status).toBe(200);
    expect(res.body[0].changes.answer).toBeUndefined();
    expect(res.body[0].changes.solution).toBeUndefined();
    expect(res.body[0].changes.latex.new).toBe('x^2');
  });

  it('0a: blocks answer-key revision history cross-org (404)', async () => {
    const res = await request(app).get(`/api/problems/${revisionProblemId}/revisions`).set(as(tokenB));
    expect(res.status).toBe(404);
  });

  it('0a: author still reads full revision history (incl. answer changes)', async () => {
    const res = await request(app).get(`/api/problems/${revisionProblemId}/revisions`).set(as(tokenA));
    expect(res.status).toBe(200);
    expect(res.body.length).toBe(1);
    expect(res.body[0].changes.answer.new).toBe('SECRETKEY');
    expect(res.body[0].changes.latex.new).toBe('x^2');
  });

  it('0b: binds assignment mutations to the requested exam', async () => {
    const remove = await request(app)
      .delete(`/api/exams/${examId}/problems/${foreignAssignmentId}`)
      .set(as(tokenA));
    expect(remove.status).toBe(404);
    expect(remove.body.error?.code).toBe('ASSIGNMENT_NOT_FOUND');

    const update = await request(app)
      .post(`/api/exams/${examId}/slots/${foreignAssignmentId}/update-version`)
      .set(as(tokenA));
    expect(update.status).toBe(404);
    expect(update.body.error?.code).toBe('ASSIGNMENT_NOT_FOUND');

    const stillThere = await prisma.examProblem.findUnique({ where: { id: foreignAssignmentId } });
    expect(stillThere?.examId).toBe(foreignExamId);
  });

  it('0b: blocks pinning a cross-org problem into an exam slot (400)', async () => {
    const res = await request(app)
      .put(`/api/exams/${examId}/slots`)
      .set(as(tokenA))
      .send({ assignments: [{ problemId: orgBProblemId, sectionIndex: 0, slotIndex: 5 }] });
    expect(res.status).toBe(400);
    expect(res.body.error?.code).toBe('PROBLEM_NOT_IN_WORKSPACE');
  });

  it('0b: blocks adding a cross-org problem to an exam (400)', async () => {
    const res = await request(app)
      .post(`/api/exams/${examId}/problems`)
      .set(as(tokenA))
      .send({ problemId: orgBProblemId, sectionIndex: 0 });
    expect(res.status).toBe(400);
    expect(res.body.error?.code).toBe('PROBLEM_NOT_IN_WORKSPACE');
  });

  it('0b: same-org problems still pin into slots (200)', async () => {
    const res = await request(app)
      .put(`/api/exams/${examId}/slots`)
      .set(as(tokenA))
      .send({
        allowUnapproved: true,
        overrideReason: 'test fixture: the approval guard has its own coverage',
        assignments: [{ problemId, sectionIndex: 0, slotIndex: 0 }],
      });
    expect(res.status).toBe(200);
  });

  it('0b: discussions hide member emails from contributors (own email still visible)', async () => {
    const res = await request(app).get('/api/discussions/summary').set(as(contributorToken));
    expect(res.status).toBe(200);
    expect(res.body.paid).toBe(true);
    // Others' emails are hidden; the viewer's own email is still their own.
    const managerRow = res.body.members.find((m) => m.id === userA.id);
    expect(managerRow.email).toBeNull();
    const selfRow = res.body.members.find((m) => m.id === contributorId);
    expect(selfRow.email).toBe(contributorEmail);
  });

  it('0b: discussions show member emails to staff only', async () => {
    const res = await request(app).get('/api/discussions/summary').set(as(tokenA));
    expect(res.status).toBe(200);
    const contributorRow = res.body.members.find((m) => m.email === contributorEmail);
    expect(contributorRow).toBeTruthy();
  });

  it('0b: binds subteam member mutations to the requested subteam', async () => {
    const update = await request(app)
      .patch(`/api/subteams/${subteamId}/members/${foreignSubteamMemberId}`)
      .set(as(tokenA))
      .send({ role: 'admin' });
    expect(update.status).toBe(404);
    expect(update.body.error?.code).toBe('SUBTEAM_MEMBER_NOT_FOUND');

    const remove = await request(app)
      .delete(`/api/subteams/${subteamId}/members/${foreignSubteamMemberId}`)
      .set(as(tokenA));
    expect(remove.status).toBe(404);
    expect(remove.body.error?.code).toBe('SUBTEAM_MEMBER_NOT_FOUND');

    const stillThere = await prisma.subteamMember.findUnique({ where: { id: foreignSubteamMemberId } });
    expect(stillThere?.subteamId).toBe(foreignSubteamId);
  });

  it('0b: blocks deleting a testsolve session through a foreign organization', async () => {
    const res = await request(app).delete(`/api/testsolve/session/${testsolveSessionId}`).set(as(tokenB));
    expect(res.status).toBe(404);
    expect(res.body.error?.code).toBe('SESSION_NOT_FOUND');
    expect(await prisma.testsolveSession.findUnique({ where: { id: testsolveSessionId } })).not.toBeNull();
  });

  it('0b: subteams hide member emails from contributors (own email still visible)', async () => {
    const res = await request(app).get('/api/subteams').set(as(contributorToken));
    expect(res.status).toBe(200);
    const subteam = res.body.subteams.find((s) => s.id === subteamId);
    expect(subteam).toBeTruthy();
    // Others' emails are hidden; the viewer's own email is still their own.
    const managerRow = subteam.members.find((m) => m.userId === userA.id);
    expect(managerRow.user.email).toBeNull();
    const selfRow = subteam.members.find((m) => m.userId === contributorId);
    expect(selfRow.user.email).toBe(contributorEmail);
  });

  it('0b: subteams show member emails to staff only', async () => {
    const res = await request(app).get('/api/subteams').set(as(tokenA));
    expect(res.status).toBe(200);
    const subteam = res.body.subteams.find((s) => s.id === subteamId);
    const contributorRow = subteam.members.find((m) => m.user.email === contributorEmail);
    expect(contributorRow).toBeTruthy();
  });

  it('keeps the same-org happy path working', async () => {
    const res = await request(app).get(`/api/exams/${examId}/comments`).set(as(tokenA));
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.some((c) => c.id === commentId)).toBe(true);
    const prob = await request(app).get(`/api/problems/${problemId}/comments`).set(as(tokenA));
    expect(prob.status).toBe(200);
  });
});
