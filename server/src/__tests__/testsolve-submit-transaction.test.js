import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const { db, tx, calls } = vi.hoisted(() => {
  const calls = [];
  const tx = {
    testsolveSession: { updateMany: vi.fn() },
    testsolveProblemResponse: { deleteMany: vi.fn(), createMany: vi.fn() },
    testsolveOverall: { upsert: vi.fn() },
  };
  const db = { testsolveSession: { findUnique: vi.fn(), findFirst: vi.fn() }, testsolveInvite: { findFirst: vi.fn() }, $transaction: vi.fn() };
  return { db, tx, calls };
});
vi.mock('../lib/db.js', () => ({ default: db }));
vi.mock('../middleware/auth.js', () => ({ authenticate: (req, _res, next) => { req.userId = 'solver'; next(); } }));
vi.mock('../lib/organization.js', () => ({ getCurrentOrganization: async () => ({ id: 'org-1' }), canAdministerContent: () => false }));
vi.mock('../lib/secureRecords.js', () => ({
  serializeProblem: (value) => value, serializeExam: (value) => value,
  serializeExamsolveOverall: (value) => value, serializeExamsolveResponse: (value) => value,
  testsolveOverallSecureData: (value) => value, testsolveResponseSecureData: (value) => value,
}));

const { default: router } = await import('../routes/testsolve.js');
const app = express().use(express.json()).use('/testsolve', router);
const payload = {
  responses: [
    { sectionIndex: 0, slotIndex: 0, problemId: 'p1', answer: 'first', workArea: 'work 1', timeMinutes: 3 },
    { sectionIndex: 1, slotIndex: 0, problemId: 'p2', answer: 'second', workArea: 'work 2', timeMinutes: 7 },
  ],
  overall: { generalComments: 'notes' },
};

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  db.testsolveSession.findUnique.mockResolvedValue({ userId: 'solver', submittedAt: null, examVersion: 1, exam: { id: 'e1', organizationId: 'org-1', isLocked: true, testsolveStatus: 'active', testsolveVersion: 1, examProblemAssignments: [{ sectionIndex: 0, slotIndex: 0, problemId: 'p1' }, { sectionIndex: 1, slotIndex: 0, problemId: 'p2' }] } });
  db.testsolveInvite.findFirst.mockResolvedValue({ id: 'invite' });
  db.testsolveSession.findFirst.mockResolvedValue({ id: 's1', solverName: 'Solver', createdAt: new Date('2026-11-02T10:00:00Z'), submittedAt: null, examVersion: 1, exam: { id: 'e1', organizationId: 'org-1', isLocked: true, testsolveStatus: 'active', testsolveVersion: 1, timeLimit: 60, examProblemAssignments: [{ id: 'a1', sectionIndex: 0, slotIndex: 0, problemId: 'p1', problem: { id: 'p1', latex: 'Question', solution: 'SECRET' } }] } });
  tx.testsolveSession.updateMany.mockResolvedValue({ count: 1 });
  for (const fn of [tx.testsolveProblemResponse.deleteMany, tx.testsolveProblemResponse.createMany, tx.testsolveOverall.upsert]) fn.mockResolvedValue({});
  db.$transaction.mockImplementation(async (fn) => fn(tx));
});

describe('test-solve session recovery', () => {
  it('returns only the authorized statement and original start time', async () => {
    const res = await request(app).get('/testsolve/session/s1');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.startedAt).toBe('2026-11-02T10:00:00.000Z');
    expect(res.body.problems[0].latex).toBe('Question');
    expect(JSON.stringify(res.body)).not.toContain('SECRET');
    expect(db.testsolveSession.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 's1', userId: 'solver', exam: { organizationId: 'org-1' } } }));
  });

  it('does not return problem statements when an invitation is revoked', async () => {
    db.testsolveInvite.findFirst.mockResolvedValue(null);
    const res = await request(app).get('/testsolve/session/s1');
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain('Question');
  });

  it('does not resume a session for an obsolete exam version', async () => {
    const session = await db.testsolveSession.findFirst();
    session.exam.testsolveVersion = 2;
    const res = await request(app).get('/testsolve/session/s1');
    expect(res.status).toBe(409);
    expect(JSON.stringify(res.body)).not.toContain('Question');
  });
});

describe('test-solve submission', () => {
  it('stores distinct same-numbered slots in one transaction', async () => {
    const res = await request(app).post('/testsolve/session/s1/submit').send(payload);
    expect(res.status).toBe(200);
    expect(db.$transaction).toHaveBeenCalledOnce();
    expect(tx.testsolveProblemResponse.createMany).toHaveBeenCalledWith({ data: expect.arrayContaining([
      expect.objectContaining({ problemId: 'p1', answer: 'first', timeMinutes: 3 }),
      expect.objectContaining({ problemId: 'p2', answer: 'second', timeMinutes: 7 }),
    ]) });
  });

  it('rejects ambiguous or missing responses before any write', async () => {
    const res = await request(app).post('/testsolve/session/s1/submit').send({ responses: [{ slotIndex: 0, answer: 'ambiguous' }] });
    expect(res.status).toBe(400);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('returns an error if writing responses inside the transaction fails', async () => {
    tx.testsolveProblemResponse.createMany.mockRejectedValue(new Error('database unavailable'));
    const res = await request(app).post('/testsolve/session/s1/submit').send(payload);
    expect(tx.testsolveSession.updateMany).toHaveBeenCalledOnce();
    expect(tx.testsolveProblemResponse.createMany).toHaveBeenCalledOnce();
    expect(res.status).toBe(500);
    expect(res.body.ok).not.toBe(true);
  });

  it('refuses submission after the invitation is revoked', async () => {
    db.testsolveInvite.findFirst.mockResolvedValue(null);
    const res = await request(app).post('/testsolve/session/s1/submit').send(payload);
    expect(res.status).toBe(403);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('does not overwrite a submission already claimed by another request', async () => {
    tx.testsolveSession.updateMany.mockResolvedValue({ count: 0 });
    const res = await request(app).post('/testsolve/session/s1/submit').send(payload);
    expect(res.status).toBe(409);
    expect(tx.testsolveProblemResponse.deleteMany).not.toHaveBeenCalled();
  });
});
