// Exam builder integration (DB-backed). Exercises the real routes end to end:
// create → assign a problem → serialize (decrypted) → comment → testsolve
// sessions → publish-official → delete. This is the flow that a past regression
// broke by referencing non-existent Prisma accessors (examProblemAssignment,
// examsolveSession) and a non-existent `testId` FK field (the schema uses examId).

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

describeDb('exam builder routes vs live DB', () => {
  let prisma;
  let org;
  let token;
  let reviewerToken;
  let reviewerUserId;
  let blindUserId;
  let blindToken;
  let problemId;
  let examId;
  let assignmentId;
  let attackerOrg;
  let attackerToken;
  let attackerUserId;

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const { sign } = await import('jsonwebtoken');
    const { problemSecureData } = await import('../lib/secureRecords.js');
    org = await prisma.organization.create({
      data: { slug: `exam-${Date.now()}`, name: 'Exam Test', shortName: 'ET', updatedAt: new Date() },
    });
    const user = await prisma.user.create({
      data: {
        emailVerifiedAt: new Date(),
        email: `exam-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'Ex',
        lastName: 'Am',
        initials: 'EA',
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
    const reviewer = await prisma.user.create({
      data: {
        emailVerifiedAt: new Date(),
        email: `reviewer-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'Re',
        lastName: 'Viewer',
        initials: 'RV',
        mathExp: '',
        updatedAt: new Date(),
      },
    });
    await prisma.organizationMembership.create({
      data: {
        userId: reviewer.id,
        organizationId: org.id,
        role: 'prose_manager',
        status: 'approved',
        updatedAt: new Date(),
      },
    });
    await prisma.user.update({ where: { id: reviewer.id }, data: { activeOrganizationId: org.id } });
    reviewerUserId = reviewer.id;
    reviewerToken = sign(
      { userId: reviewer.id, sessionVersion: reviewer.sessionVersion, exp: Math.floor(Date.now() / 1000) + 3600 },
      process.env.JWT_SECRET || 'test-secret'
    );
    // An exam author who can build exams but is not allowed to see other
    // authors' solutions. The author check in canEditExam is enough to reach
    // the add-problem and results routes; redaction must still apply.
    const blindUser = await prisma.user.create({
      data: {
        emailVerifiedAt: new Date(),
        email: `blind-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'Blind',
        lastName: 'Builder',
        initials: 'BB',
        mathExp: '',
        updatedAt: new Date(),
      },
    });
    blindUserId = blindUser.id;
    await prisma.organizationMembership.create({
      data: {
        userId: blindUser.id,
        organizationId: org.id,
        role: 'contributor',
        status: 'approved',
        pageAccess: { exams: true },
        updatedAt: new Date(),
      },
    });
    await prisma.user.update({ where: { id: blindUser.id }, data: { activeOrganizationId: org.id } });
    blindToken = sign(
      { userId: blindUser.id, sessionVersion: blindUser.sessionVersion, exp: Math.floor(Date.now() / 1000) + 3600 },
      process.env.JWT_SECRET || 'test-secret'
    );

    // A fully privileged member of a DIFFERENT workspace. Exam ids are shared
    // in testsolve links, so this user must not be able to touch Exam Test's
    // content just by knowing an id.
    attackerOrg = await prisma.organization.create({
      data: { slug: `exam-attacker-${Date.now()}`, name: 'Other Workspace', shortName: 'OW', updatedAt: new Date() },
    });
    const attacker = await prisma.user.create({
      data: {
        emailVerifiedAt: new Date(),
        email: `exam-attacker-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'Ot',
        lastName: 'Her',
        initials: 'OH',
        mathExp: '',
        updatedAt: new Date(),
      },
    });
    attackerUserId = attacker.id;
    await prisma.organizationMembership.create({
      data: {
        userId: attacker.id,
        organizationId: attackerOrg.id,
        role: 'prose_manager',
        status: 'approved',
        updatedAt: new Date(),
      },
    });
    await prisma.user.update({ where: { id: attacker.id }, data: { activeOrganizationId: attackerOrg.id } });
    attackerToken = sign(
      { userId: attacker.id, sessionVersion: attacker.sessionVersion, exp: Math.floor(Date.now() / 1000) + 3600 },
      process.env.JWT_SECRET || 'test-secret'
    );

    const problem = await prisma.problem.create({
      data: {
        organizationId: org.id,
        authorId: user.id,
        displayId: 'I-0001',
        ...problemSecureData({ latex: 'Find x in x+1=2', solution: 'x=1', answer: '1' }),
        topics: ['Algebra'],
        difficulty: '3',
        stage: 'Endorsed',
      },
    });
    problemId = problem.id;
  }, 30000);

  afterAll(async () => {
    if (attackerOrg) await prisma.organization.delete({ where: { id: attackerOrg.id } }).catch(() => {});
    if (attackerUserId) await prisma.user.delete({ where: { id: attackerUserId } }).catch(() => {});
    if (blindUserId) await prisma.user.delete({ where: { id: blindUserId } }).catch(() => {});
    if (org) await prisma.organization.delete({ where: { id: org.id } }).catch(() => {});
    await prisma?.$disconnect();
  });

  // ── Negative cases ────────────────────────────────────────────────────────
  it('rejects exam creation without a name', async () => {
    const res = await request(app)
      .post('/api/exams')
      .set('authorization', `Bearer ${token}`)
      .send({ competition: 'ICMT' }); // no name — must be rejected
    expect(res.status).toBe(400);
  });

  it('rejects exam creation when unauthenticated', async () => {
    const res = await request(app)
      .post('/api/exams')
      .send({ name: 'Test' }); // no Authorization header
    expect(res.status).toBe(401);
  });

  it('returns 404 when deleting a non-existent exam', async () => {
    const res = await request(app)
      .delete('/api/exams/00000000-0000-0000-0000-000000000000')
      .set('authorization', `Bearer ${token}`);
    // The route may check org membership before existence, so 403 is also valid.
    expect([404, 403]).toContain(res.status);
  });

  // ── Happy-path flow ───────────────────────────────────────────────────────
  it('creates an exam, assigns a problem, and serializes decrypted content', async () => {
    const createRes = await request(app)
      .post('/api/exams')
      .set('authorization', `Bearer ${token}`)
      .send({ name: 'Exam A', competition: 'ICMT' });
    expect(createRes.status).toBe(200);
    examId = createRes.body.id;

    const addRes = await request(app)
      .post(`/api/exams/${examId}/problems`)
      .set('authorization', `Bearer ${token}`)
      .send({
        problemId,
        sectionIndex: 0,
        allowUnapproved: true,
        overrideReason: 'test fixture: the approval guard has its own coverage',
      });
    expect(addRes.status).toBe(200);
    expect(addRes.body.examProblemAssignments).toHaveLength(1);
    assignmentId = addRes.body.examProblemAssignments[0].id;

    const getRes = await request(app).get(`/api/exams/${examId}`).set('authorization', `Bearer ${token}`);
    expect(getRes.status).toBe(200);
    const assign = getRes.body.examProblemAssignments[0];
    expect(assign.problem.latex).toBe('Find x in x+1=2');
    expect(assign.problem.displayId).toBe('I-0001');
    expect(assign.problem.answer).toBe('1');
    expect(assign.pinnedContent.latex).toBe('Find x in x+1=2');
  });

  it('never leaks a solution to an exam author who cannot see it', async () => {
    const blindExam = await prisma.exam.create({
      data: {
        organizationId: org.id,
        authorId: blindUserId,
        name: 'Blind Exam',
        competition: 'ICMT',
        examTopics: [],
        sections: [{ name: '', slotCount: 5 }],
      },
    });

    const addRes = await request(app)
      .post(`/api/exams/${blindExam.id}/problems`)
      .set('authorization', `Bearer ${blindToken}`)
      .send({
        problemId,
        sectionIndex: 0,
        allowUnapproved: true,
        overrideReason: 'regression test: blind exam author',
      });
    expect(addRes.status, JSON.stringify(addRes.body)).toBe(200);
    const added = addRes.body.examProblemAssignments?.[0];
    expect(added).toBeTruthy();
    expect(added.problem?.solution).toBeUndefined();
    expect(added.problem?.answer).toBeUndefined();
    expect(added.problem?.solutionHidden).toBe(true);
    expect(JSON.stringify(addRes.body)).not.toContain('x=1');

    const editRes = await request(app)
      .put(`/api/exams/${blindExam.id}`)
      .set('authorization', `Bearer ${blindToken}`)
      .send({ description: 'edited by a blind builder', baseRevision: addRes.body.revision });
    expect(editRes.status).toBe(200);
    expect(editRes.body.examProblemAssignments?.[0]?.problem?.solution).toBeUndefined();
    expect(JSON.stringify(editRes.body)).not.toContain('x=1');

    const results = await request(app)
      .get(`/api/testsolve/results/${blindExam.id}`)
      .set('authorization', `Bearer ${blindToken}`);
    expect(results.status).toBe(200);
    expect(results.body.test?.slots).toBeUndefined();
    expect(results.body.test?.packetConfig).toBeUndefined();
    expect(JSON.stringify(results.body.test || {})).not.toContain('x=1');
  });

  it('adds and lists an exam comment', async () => {
    const res = await request(app)
      .post(`/api/exams/${examId}/comments`)
      .set('authorization', `Bearer ${token}`)
      .send({ body: 'looks good' });
    expect(res.status).toBe(200);
    expect(res.body.body).toBe('looks good');

    const list = await request(app)
      .get(`/api/exams/${examId}/comments`)
      .set('authorization', `Bearer ${token}`);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
  });

  it('lists testsolve sessions without crashing', async () => {
    const res = await request(app)
      .get(`/api/exams/${examId}/testsolve/sessions`)
      .set('authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  it('WS7.11: reject moves Review back to Draft; approve cannot skip a stage', async () => {
    // Draft -> approve must fail (approve requires Review).
    const skipApprove = await request(app)
      .post(`/api/exams/${examId}/lifecycle`)
      .set('authorization', `Bearer ${token}`)
      .send({ action: 'approve' });
    expect(skipApprove.status).toBe(400);
    expect(skipApprove.body.error.code).toMatch(/CANNOT_ACTION_AN_EXAM/);

    // Draft -> submitForReview -> Review.
    const submit = await request(app)
      .post(`/api/exams/${examId}/lifecycle`)
      .set('authorization', `Bearer ${token}`)
      .send({ action: 'submitForReview' });
    expect(submit.status).toBe(200);
    expect(submit.body.lifecycle).toBe('Review');

    // Review -> reject -> Draft (the founder's "reject does nothing" bug).
    const reject = await request(app)
      .post(`/api/exams/${examId}/lifecycle`)
      .set('authorization', `Bearer ${token}`)
      .send({ action: 'reject' });
    expect(reject.status).toBe(200);
    expect(reject.body.lifecycle).toBe('Draft');

    // Back in Draft: approve still fails, and direct publish is not a lifecycle path.
    const skipAgain = await request(app)
      .post(`/api/exams/${examId}/lifecycle`)
      .set('authorization', `Bearer ${token}`)
      .send({ action: 'approve' });
    expect(skipAgain.status).toBe(400);
    expect(skipAgain.body.error.code).toMatch(/CANNOT_ACTION_AN_EXAM/);

    const directPublish = await request(app)
      .post(`/api/exams/${examId}/lifecycle`)
      .set('authorization', `Bearer ${token}`)
      .send({ action: 'publish' });
    expect(directPublish.status).toBe(400);
    expect(directPublish.body.error.code).toBe('UNKNOWN_LIFECYCLE_ACTION_ACTION');

    const officialBeforeApproval = await request(app)
      .post(`/api/exams/${examId}/publish-official`)
      .set('authorization', `Bearer ${token}`);
    expect(officialBeforeApproval.status).toBe(400);
    expect(officialBeforeApproval.body.error.code).toBe('EXAM_MUST_BE_PUBLISHED_BEFORE_OFFICIAL_PLACEMENT');

    const resubmit = await request(app)
      .post(`/api/exams/${examId}/lifecycle`)
      .set('authorization', `Bearer ${token}`)
      .send({ action: 'submitForReview' });
    expect(resubmit.status).toBe(200);

    const selfApprove = await request(app)
      .post(`/api/exams/${examId}/lifecycle`)
      .set('authorization', `Bearer ${token}`)
      .send({ action: 'approve' });
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.body.error.code).toBe('CANNOT_APPROVE_YOUR_OWN_EXAM');

    // New exams are private, so the reviewer must be added to the committee
    // before the manager can see or approve the paper. This is the lifecycle
    // proof that a non-listed manager is not a silent bypass.
    const share = await request(app)
      .patch(`/api/exams/${examId}/access`)
      .set('authorization', `Bearer ${token}`)
      .send({
        visibility: 'private',
        collaborators: [{ userId: reviewerUserId, role: 'manage' }],
        teams: [],
      });
    expect(share.status).toBe(200);

    const reviewerApprove = await request(app)
      .post(`/api/exams/${examId}/lifecycle`)
      .set('authorization', `Bearer ${reviewerToken}`)
      .send({ action: 'approve' });
    expect(reviewerApprove.status).toBe(200);
    expect(reviewerApprove.body.lifecycle).toBe('Published');
  });

  it('creates an official placement only after lifecycle approval', async () => {
    const res = await request(app)
      .post(`/api/exams/${examId}/publish-official`)
      .set('authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.placements).toHaveLength(1);
    expect(res.body.placements[0].examId).toBe(examId);
  });

  it('lists the placement in the hall of fame with a decrypted exam name', async () => {
    const res = await request(app).get('/api/problems/hall-of-fame').set('authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const placement = res.body.find((p) => p.examId === examId);
    expect(placement).toBeTruthy();
    expect(placement.test.name).toBe('Exam A');
  });

  it('removes official credit without demoting the approved exam', async () => {
    const res = await request(app)
      .post(`/api/exams/${examId}/unpublish-official`)
      .set('authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.test.lifecycle).toBe('Published');
  });

  describe('cross-workspace exam isolation', () => {
    it('refuses PUT /api/exams/:id from another workspace without leaking exam content', async () => {
      const res = await request(app)
        .put(`/api/exams/${examId}`)
        .set('authorization', `Bearer ${attackerToken}`)
        .send({});
      expect([403, 404]).toContain(res.status);
      expect(res.body.name).toBeUndefined();
      expect(res.body.examProblemAssignments).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toMatch(/Find x in x\+1=2/);
    });

    it('refuses DELETE /api/exams/:id from another workspace', async () => {
      const res = await request(app)
              .delete(`/api/exams/${examId}`)
      .set('authorization', `Bearer ${attackerToken}`);
      expect([403, 404]).toContain(res.status);
      expect(await prisma.exam.findUnique({ where: { id: examId } })).not.toBeNull();
    });

    it('refuses POST /api/exams/:id/problems from another workspace', async () => {
      const res = await request(app)
        .post(`/api/exams/${examId}/problems`)
        .set('authorization', `Bearer ${attackerToken}`)
        .send({ problemId });
      expect([403, 404]).toContain(res.status);
      expect(JSON.stringify(res.body)).not.toMatch(/Find x in x\+1=2/);
      expect(await prisma.examProblem.count({ where: { examId } })).toBe(1);
    });

    it('refuses POST /api/exams/:id/slots/:assignmentId/update-version from another workspace', async () => {
      const res = await request(app)
        .post(`/api/exams/${examId}/slots/${assignmentId}/update-version`)
        .set('authorization', `Bearer ${attackerToken}`)
        .send({});
      expect([403, 404]).toContain(res.status);
    });

    it('refuses POST /api/exams/:id/revisions/:version/restore from another workspace', async () => {
      const res = await request(app)
        .post(`/api/exams/${examId}/revisions/1/restore`)
        .set('authorization', `Bearer ${attackerToken}`)
        .send({});
      expect([403, 404]).toContain(res.status);
      expect(JSON.stringify(res.body)).not.toMatch(/Find x in x\+1=2/);
    });
  });

  it('deletes the exam and its assignments', async () => {
    const res = await request(app).delete(`/api/exams/${examId}`).set('authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    // The route responds when the request finishes; an RLS-wrapped request
    // commits just after the response, so allow that commit to land before
    // asserting the row is gone.
    let remaining = await prisma.exam.findUnique({ where: { id: examId } });
    for (let attempt = 0; remaining && attempt < 20; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      remaining = await prisma.exam.findUnique({ where: { id: examId } });
    }
    expect(remaining).toBeNull();
    expect(await prisma.examProblem.count({ where: { examId } })).toBe(0);
    expect(await prisma.examComment.count({ where: { examId } })).toBe(0);
  });
});
