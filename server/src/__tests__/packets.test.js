// C: packet / Power Round support — exam documents carry a documentKind
// (exam | power_round | packet) plus packetConfig (theme, page style, logo,
// cover note, hint release). These pin create/update passthrough and kind
// validation so the builder's document-type selector works end to end.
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

describeDb('packet / power round documents', () => {
  let prisma;
  let org;
  let token;
  let problemId;

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const { sign } = await import('jsonwebtoken');
    org = await prisma.organization.create({
      data: {
        slug: `packet-${Date.now()}`,
        name: 'Packet Test',
        shortName: 'PT',
        topics: ['Writing'],
        roundTypes: [{ label: 'Individual', value: 'Individual' }],
        answerTypes: ['Numerical Response'],
        // Pro plan so the free tier's 2-exam cap doesn't 402 the later creates.
        settings: { billing: { planId: 'pro', status: 'active' } },
        updatedAt: new Date(),
      },
    });
    const user = await prisma.user.create({
      data: {
        emailVerifiedAt: new Date(),
        email: `packet-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'Pk',
        lastName: 'Tst',
        initials: 'PT',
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
        approvedAt: new Date(),
        onboardingComplete: true,
        updatedAt: new Date(),
      },
    });
    await prisma.user.update({
      where: { id: user.id },
      data: { activeOrganizationId: org.id },
    });
    const problem = await prisma.problem.create({
      data: {
        organizationId: org.id,
        authorId: user.id,
        displayId: 'PK-0001',
        ...(await import('../lib/secureRecords.js')).problemSecureData({
          latex: 'Find x in x+1=2',
          solution: 'x=1',
          answer: '1',
        }),
        topics: ['Algebra'],
        difficulty: '3',
        stage: 'Endorsed',
      },
    });
    problemId = problem.id;
    token = sign({ userId: user.id, sessionVersion: user.sessionVersion }, process.env.JWT_SECRET || 'test-secret', { expiresIn: '1h' });
  });

  afterAll(async () => {
    // Guard every step individually: if beforeAll failed partway through (e.g.
    // org was created but problem.create threw), only clean up what exists.
    // ORDER MATTERS: ExamProblem rows must go before Exam, and Exam before
    // Problem — no cascade from ExamProblem → Problem in the schema.
    if (prisma && org) {
      await prisma.examProblem
        .deleteMany({ where: { exam: { organizationId: org.id } } })
        .catch(() => {});
      await prisma.exam.deleteMany({ where: { organizationId: org.id } }).catch(() => {});
    }
    if (prisma && problemId) {
      await prisma.problem.deleteMany({ where: { id: problemId } }).catch(() => {});
    }
    if (prisma && org) {
      await prisma.organizationMembership
        .deleteMany({ where: { organizationId: org.id } })
        .catch(() => {});
      await prisma.organization.delete({ where: { id: org.id } }).catch(() => {});
    }
    await prisma?.$disconnect();
  });

  it('creates an exam with a power_round document kind and packet config', async () => {
    const res = await request(app)
      .post('/api/exams')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Power Round: Space',
        competition: 'Packet Test',
        format: 'Dependency Chain',
        sections: [{ name: 'Part I', slotCount: 3 }],
        documentKind: 'power_round',
        packetConfig: {
          theme: 'Space Exploration',
          pageStyle: 'modern',
          logoUrl: 'https://example.com/logo.png',
          coverNote: '60 minutes, no calculators',
          hintRelease: 'locked',
        },
      });
    expect(res.status).toBe(200);
    expect(res.body.documentKind).toBe('power_round');
    expect(res.body.packetConfig.theme).toBe('Space Exploration');
    expect(res.body.packetConfig.hintRelease).toBe('locked');

    // Round-trip: fetch and confirm persisted.
    const fetched = await request(app)
      .get(`/api/exams/${res.body.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.documentKind).toBe('power_round');
    expect(fetched.body.packetConfig.logoUrl).toBe('https://example.com/logo.png');
  });

  it('updates document kind and packet config', async () => {
    const created = await request(app)
      .post('/api/exams')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Packet: Number Theory', sections: [{ name: 'A', slotCount: 2 }] });
    expect(created.body.documentKind).toBe('exam');

    const updated = await request(app)
      .put(`/api/exams/${created.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        documentKind: 'packet',
        packetConfig: { theme: 'Number Theory', pageStyle: 'handout', coverNote: 'Team packet' },
      });
    expect(updated.status).toBe(200);
    expect(updated.body.documentKind).toBe('packet');
    expect(updated.body.packetConfig.pageStyle).toBe('handout');
  });

  it('rejects an unknown document kind by falling back to exam', async () => {
    const res = await request(app)
      .post('/api/exams')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Weird Kind', documentKind: 'not-a-kind', packetConfig: { theme: 'x' } });
    expect(res.status).toBe(200);
    expect(res.body.documentKind).toBe('exam');
  });

  it('clears packet config when switching back to exam', async () => {
    const created = await request(app)
      .post('/api/exams')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Was a packet',
        documentKind: 'packet',
        packetConfig: { theme: 'Old', pageStyle: 'minimal' },
      });
    const updated = await request(app)
      .put(`/api/exams/${created.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ documentKind: 'exam', packetConfig: null });
    expect(updated.status).toBe(200);
    expect(updated.body.documentKind).toBe('exam');
    expect(updated.body.packetConfig).toBe(null);
  });

  // ── C v2: per-slot hint release + part dependencies ──────────────────

  it('stores hint order, delay, dependency, and hint text on slots', async () => {
    const created = await request(app)
      .post('/api/exams')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'PR: Climb', documentKind: 'power_round', sections: [{ name: 'A', slotCount: 3 }] });
    const examId = created.body.id;

    const res = await request(app)
      .put(`/api/exams/${examId}/slots`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        allowUnapproved: true,
        overrideReason: 'test fixture: the approval guard has its own coverage',
        assignments: [
          {
            problemId,
            sectionIndex: 0,
            slotIndex: 0,
            hintOrder: 1,
            revealDelay: 15,
            hintText: 'Try squares',
          },
          { problemId, sectionIndex: 0, slotIndex: 1, hintOrder: 2, dependsOn: 0, revealDelay: 30 },
          { problemId, sectionIndex: 0, slotIndex: 2, hintOrder: 3 },
        ],
      });
    expect(res.status).toBe(200);
    const bySlot = Object.fromEntries(res.body.examProblemAssignments.map((a) => [a.slotIndex, a]));
    expect(bySlot[0].hintOrder).toBe(1);
    expect(bySlot[0].hintText).toBe('Try squares');
    expect(bySlot[0].revealDelay).toBe(15);
    expect(bySlot[1].dependsOn).toBe(0);
    expect(bySlot[2].hintOrder).toBe(3);
  });

  it('rejects duplicate hint orders', async () => {
    const created = await request(app)
      .post('/api/exams')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'PR Dup', documentKind: 'power_round', sections: [{ name: 'A', slotCount: 2 }] });
    const res = await request(app)
      .put(`/api/exams/${created.body.id}/slots`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        allowUnapproved: true,
        overrideReason: 'test fixture: the approval guard has its own coverage',
        assignments: [
          { problemId, sectionIndex: 0, slotIndex: 0, hintOrder: 1 },
          { problemId, sectionIndex: 0, slotIndex: 1, hintOrder: 1 },
        ],
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('DUPLICATE_HINT_ORDER');
  });

  it('rejects dependencies on slots in another section', async () => {
    const created = await request(app)
      .post('/api/exams')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'PR Cross', documentKind: 'power_round', sections: [{ name: 'A', slotCount: 2 }] });
    const res = await request(app)
      .put(`/api/exams/${created.body.id}/slots`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        allowUnapproved: true,
        overrideReason: 'test fixture: the approval guard has its own coverage',
        assignments: [
          { problemId, sectionIndex: 0, slotIndex: 0 },
          { problemId, sectionIndex: 0, slotIndex: 1 },
          { problemId, sectionIndex: 1, slotIndex: 0, dependsOn: 2 },
        ],
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_DEPENDENCY');
  });

  it('rejects dependency cycles', async () => {
    const created = await request(app)
      .post('/api/exams')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'PR Cycle', documentKind: 'power_round', sections: [{ name: 'A', slotCount: 2 }] });
    const res = await request(app)
      .put(`/api/exams/${created.body.id}/slots`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        allowUnapproved: true,
        overrideReason: 'test fixture: the approval guard has its own coverage',
        assignments: [
          { problemId, sectionIndex: 0, slotIndex: 0, dependsOn: 1 },
          { problemId, sectionIndex: 0, slotIndex: 1, dependsOn: 0 },
        ],
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('DEPENDENCY_CYCLE');
  });

  it('edits packet structure on a single assignment', async () => {
    const created = await request(app)
      .post('/api/exams')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'PR Edit', documentKind: 'packet', sections: [{ name: 'A', slotCount: 2 }] });
    const examId = created.body.id;
    const slots = await request(app)
      .put(`/api/exams/${examId}/slots`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        allowUnapproved: true,
        overrideReason: 'test fixture: the approval guard has its own coverage',
        assignments: [
          { problemId, sectionIndex: 0, slotIndex: 0 },
          { problemId, sectionIndex: 0, slotIndex: 1 },
        ],
      });
    const assignmentId = slots.body.examProblemAssignments[0].id;

    const res = await request(app)
      .put(`/api/exams/${examId}/slots/${assignmentId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ hintOrder: 1, hintText: 'Think parity', revealDelay: 10, dependsOn: 1 });
    expect(res.status).toBe(200);
    expect(res.body.hintOrder).toBe(1);
    expect(res.body.hintText).toBe('Think parity');
    expect(res.body.dependsOn).toBe(1);
  });

  it('rejects a duplicate hint order when editing a single assignment', async () => {
    const created = await request(app)
      .post('/api/exams')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'PR Edit Dup', documentKind: 'power_round', sections: [{ name: 'A', slotCount: 2 }] });
    const examId = created.body.id;
    const slots = await request(app)
      .put(`/api/exams/${examId}/slots`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        allowUnapproved: true,
        overrideReason: 'test fixture: the approval guard has its own coverage',
        assignments: [
          { problemId, sectionIndex: 0, slotIndex: 0, hintOrder: 1 },
          { problemId, sectionIndex: 0, slotIndex: 1 },
        ],
      });
    const assignmentId = slots.body.examProblemAssignments[1].id;

    const res = await request(app)
      .put(`/api/exams/${examId}/slots/${assignmentId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ hintOrder: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('DUPLICATE_HINT_ORDER');
  });
});
