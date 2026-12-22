// Exam version history (CH-377/378): list revisions newest first, restore the
// old side of a changed field as its own recorded revision, and refuse a
// revision that only moved assigned problems.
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

describeDb('exam revision history', () => {
  let prisma;
  let org;
  let user;
  let token;
  let examId;

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const { sign } = await import('jsonwebtoken');
    const { examSecureData } = await import('../lib/secureRecords.js');

    const stamp = Date.now();
    org = await prisma.organization.create({
      data: { slug: `exam-history-${stamp}`, name: 'Exam History Org', shortName: 'EH', updatedAt: new Date() },
    });
    user = await prisma.user.create({
      data: {
        email: `exam-history-${stamp}@test.dev`,
        emailVerifiedAt: new Date(),
        password: 'x',
        firstName: 'Exam',
        lastName: 'Historian',
        initials: 'EH',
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

    const exam = await prisma.exam.create({
      data: {
        organizationId: org.id,
        authorId: user.id,
        ...examSecureData({ competition: 'EH Open', name: 'History Exam', description: null }),
        sections: [{ name: 'Main', slotCount: 3 }],
        lifecycle: 'Draft',
        documentKind: 'exam',
        packetConfig: { masterLatex: 'Old source' },
      },
    });
    examId = exam.id;

    // v1 renamed the exam, v2 changed the source, v3 only moved slots.
    await prisma.examRevision.create({
      data: {
        examId,
        userId: user.id,
        version: 1,
        changes: { name: { old: 'History Exam', new: 'History Exam v2' } },
      },
    });
    await prisma.examRevision.create({
      data: {
        examId,
        userId: user.id,
        version: 2,
        changes: {
          packetConfig: { old: { masterLatex: 'Old source' }, new: { masterLatex: 'New source' } },
        },
      },
    });
    await prisma.examRevision.create({
      data: {
        examId,
        userId: user.id,
        version: 3,
        changes: { slots: { old: [], new: [{ problemId: 'p-1' }] } },
      },
    });
    await prisma.exam.update({
      where: { id: examId },
      data: { ...examSecureData({ name: 'History Exam v2' }), packetConfig: { masterLatex: 'New source' } },
    });
  }, 30000);

  afterAll(async () => {
    if (!prisma) return;
    await prisma.examRevision.deleteMany({ where: { examId } }).catch(() => {});
    await prisma.exam.deleteMany({ where: { id: examId } }).catch(() => {});
    await prisma.organizationMembership.deleteMany({ where: { organizationId: org?.id } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: user?.id } }).catch(() => {});
    await prisma.organization.deleteMany({ where: { id: org?.id } }).catch(() => {});
    await prisma.$disconnect();
  });

  it('lists revisions newest first with their author', async () => {
    const res = await request(app).get(`/api/exams/${examId}/revisions`).set('authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.map((revision) => revision.version)).toEqual([3, 2, 1]);
    expect(res.body[0].user.initials).toBe('EH');
  });

  it('restores the old side of a changed field and records the restore', async () => {
    const res = await request(app)
      .post(`/api/exams/${examId}/revisions/1/restore`)
      .set('authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.name).toBe('History Exam');

    const latest = await prisma.examRevision.findFirst({ where: { examId }, orderBy: { version: 'desc' } });
    expect(latest.version).toBe(4);
    expect(latest.changes.name).toEqual({ old: 'History Exam v2', new: 'History Exam' });
  });

  it('refuses a revision that only moved slots', async () => {
    const res = await request(app)
      .post(`/api/exams/${examId}/revisions/3/restore`)
      .set('authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
    expect(res.body.error?.code).toBe('NOTHING_TO_RESTORE');
  });
});
