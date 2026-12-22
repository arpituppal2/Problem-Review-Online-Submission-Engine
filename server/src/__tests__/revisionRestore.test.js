import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';
import { revisionChangesFrom, revisionRestoreValues } from '../lib/revisionRestore.js';

describe('revision restore helpers', () => {
  const current = {
    latex: 'Old statement',
    solution: 'Same solution',
    answer: '1',
    notes: '',
    sourceNotes: '',
    topics: ['Geometry'],
    difficulty: '4',
    subtasks: [],
    examType: null,
  };
  const snapshot = {
    latex: 'New statement',
    solution: 'Same solution',
    answer: '1',
    notes: '',
    sourceNotes: '',
    topics: ['Algebra'],
    difficulty: '5',
    subtasks: [],
    examType: null,
  };

  it('restores only the content fields a revision owns', () => {
    expect(revisionRestoreValues(snapshot)).toEqual({
      latex: 'New statement',
      solution: 'Same solution',
      answer: '1',
      notes: '',
      sourceNotes: '',
      topics: ['Algebra'],
      difficulty: '5',
      subtasks: [],
      examType: null,
    });
    expect(revisionRestoreValues(null).latex).toBe('');
  });

  it('records old/new only for fields that actually differ', () => {
    const changes = revisionChangesFrom(current, snapshot);
    expect(changes).toEqual({
      latex: { old: 'Old statement', new: 'New statement' },
      topics: { old: ['Geometry'], new: ['Algebra'] },
      difficulty: { old: '4', new: '5' },
    });
  });
});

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

describeDb('POST revision restore', () => {
  let prisma;
  let org;
  let token;
  let problemId;

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const { sign } = await import('jsonwebtoken');
    const { buildRevisionSnapshot } = await import('../lib/revisionSnapshot.js');

    org = await prisma.organization.create({
      data: {
        slug: `restore-${Date.now()}`,
        name: 'Restore Test',
        shortName: 'RS',
        updatedAt: new Date(),
      },
    });
    const user = await prisma.user.create({
      data: {
        email: `restore-${Date.now()}@test.dev`,
        emailVerifiedAt: new Date(),
        password: 'x',
        firstName: 'Restore',
        lastName: 'Tester',
        initials: 'RT',
        mathExp: 'x',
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

    const problem = await prisma.problem.create({
      data: {
        organizationId: org.id,
        authorId: user.id,
        displayId: 'R-1',
        latex: 'Version two',
        solution: 'Solution two',
        answer: '2',
        difficulty: '5',
        topics: ['Geometry'],
        updatedAt: new Date(),
      },
    });
    problemId = problem.id;

    await prisma.problemRevision.create({
      data: {
        problemId,
        userId: user.id,
        version: 1,
        changes: { latex: { old: 'Version one', new: 'Version two' } },
        snapshot: buildRevisionSnapshot({
          ...problem,
          latex: 'Version one',
          latexCiphertext: null,
          topics: ['Algebra'],
        }),
        contentHash: 'restore-test-1',
      },
    });
    await prisma.problemRevision.create({
      data: {
        problemId,
        userId: user.id,
        version: 2,
        changes: { topics: { old: ['Algebra'], new: ['Geometry'] } },
        snapshot: buildRevisionSnapshot(problem),
        contentHash: 'restore-test-2',
      },
    });

    token = sign(
      {
        userId: user.id,
        sessionVersion: user.sessionVersion,
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      process.env.JWT_SECRET || 'test-secret'
    );
  }, 30000);

  afterAll(async () => {
    if (org) await prisma.organization.delete({ where: { id: org.id } }).catch(() => {});
    await prisma?.$disconnect();
  });

  it('restores the snapshot and records the restore as a new version', async () => {
    const restored = await request(app)
      .post(`/api/problems/${problemId}/revisions/1/restore`)
      .set('authorization', `Bearer ${token}`);
    expect(restored.status).toBe(200);
    expect(restored.body.restoredVersion).toBe(1);
    expect(restored.body.version).toBe(3);

    const detail = await request(app)
      .get(`/api/problems/${problemId}`)
      .set('authorization', `Bearer ${token}`);
    expect(detail.status).toBe(200);
    expect(detail.body.latex).toBe('Version one');
    expect(detail.body.topics).toEqual(['Algebra']);

    const latest = await prisma.problemRevision.findFirst({
      where: { problemId },
      orderBy: { version: 'desc' },
    });
    expect(latest.version).toBe(3);
    expect(latest.changes._meta.message).toBe('Restored version 1');
    expect(latest.changes.latex.old).toBe('Version two');
    expect(latest.changes.latex.new).toBe('Version one');
  });
});
