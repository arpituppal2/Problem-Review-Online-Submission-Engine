// Focused regression coverage for the exam audit fixes: authorized export
// records, revision source redaction, and safe slot replacement.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const state = vi.hoisted(() => ({ userId: 'viewer', isManager: false }));
const db = vi.hoisted(() => ({
  exam: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  examProblem: {
    groupBy: vi.fn(),
    findMany: vi.fn(),
    deleteMany: vi.fn(),
    create: vi.fn(),
  },
  problem: { count: vi.fn(), findUnique: vi.fn() },
  problemRevision: { groupBy: vi.fn(), findFirst: vi.fn() },
  feedback: { findMany: vi.fn() },
  examRevision: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
  $transaction: vi.fn(async (callback) => callback(db)),
}));
const locateProblem = vi.hoisted(() => vi.fn());
const pinCheck = vi.hoisted(() => vi.fn());
const pinException = vi.hoisted(() => vi.fn());

vi.mock('../lib/db.js', () => ({ default: db, privilegedDb: db }));
vi.mock('../middleware/auth.js', () => ({
  authenticate: (req, _res, next) => {
    req.userId = state.userId;
    req.activeMembership = { role: state.isManager ? 'prose_manager' : 'contributor', status: 'approved' };
    req.activeOrganization = { id: 'org-1' };
    next();
  },
}));
vi.mock('../lib/organization.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getCurrentOrganization: async () => ({ id: 'org-1' }),
    canAdministerContent: () => state.isManager,
    hasFeatureAccess: () => true,
  };
});
vi.mock('../lib/secureRecords.js', () => ({
  serializeExam: (row) => ({ ...row }),
  serializeExamComment: (row) => row,
  serializeExamsolveOverall: (row) => row,
  serializeExamsolveResponse: (row) => row,
  serializeProblem: (row) => ({ ...row }),
  serializeUser: (row) => row,
  examCommentSecureData: (row) => row,
  examSecureData: (row) => row,
}));
vi.mock('../lib/billing.js', () => ({ assertPlanAllows: vi.fn(), assertPlanAllowsExport: vi.fn() }));
vi.mock('../lib/archiveTags.js', () => ({ cleanArchiveTags: (tags) => tags }));
vi.mock('../lib/storage.js', () => ({ uploadProof: vi.fn(), downloadProof: vi.fn() }));
vi.mock('../lib/scoutSkills.js', () => ({ searchExamCandidateProblems: vi.fn() }));
vi.mock('../lib/problemIds.js', () => ({ findProblemByLocator: locateProblem }));
vi.mock('../lib/problemApproval.js', () => ({
  checkPinApproval: pinCheck,
  latestRevisionFor: vi.fn(),
  recordPinException: pinException,
}));

const { default: router } = await import('../routes/exams.js');
const app = express().use(express.json()).use('/exams', router);

const SECRET = 'SECRET-';
const problem = {
  id: 'p1',
  authorId: 'p-author',
  displayId: 'P-1',
  displayIdAliases: ['OLD-1'],
  latex: 'Find x',
  solution: `${SECRET}SOLUTION`,
  answer: `${SECRET}ANSWER`,
  notes: `${SECRET}NOTES`,
  topics: ['Algebra'],
  difficulty: '4',
};
const exam = {
  id: 'e1',
  authorId: 'exam-author',
  organizationId: 'org-1',
  name: 'Round 1',
  lifecycle: 'Draft',
  sections: [{ name: 'Main', slotCount: 2 }],
  packetConfig: { masterLatex: `${SECRET}MASTER` },
  access: { visibility: 'workspace', collaborators: [], teams: [] },
  examProblemAssignments: [
    {
      id: 'a1',
      problemId: 'p1',
      sectionIndex: 0,
      slotIndex: 0,
      problem: { ...problem },
      pinnedContent: { ...problem },
      pinnedRevision: null,
    },
  ],
};

const setRole = (role) => {
  state.isManager = role === 'manager';
  state.userId = role === 'manager' ? 'manager' : 'viewer';
};

beforeEach(() => {
  vi.clearAllMocks();
  setRole('viewer');
  db.$transaction.mockImplementation(async (callback) => callback(db));
  db.exam.findFirst.mockResolvedValue(exam);
  db.examProblem.groupBy.mockResolvedValue([]);
  db.examProblem.findMany.mockResolvedValue([]);
  db.problemRevision.groupBy.mockResolvedValue([]);
  db.feedback.findMany.mockResolvedValue([]);
  db.examRevision.findMany.mockResolvedValue([]);
  db.examRevision.findFirst.mockResolvedValue(null);
  db.examRevision.create.mockResolvedValue({ id: 'rev-1' });
  db.problem.count.mockResolvedValue(1);
  locateProblem.mockResolvedValue(problem);
  pinCheck.mockResolvedValue({ ok: true, approval: 'approved' });
  pinException.mockResolvedValue(undefined);
});

describe('exam source visibility', () => {
  it('returns packetConfig to an edit-capable non-author and hides it from a viewer', async () => {
    setRole('manager');
    const editable = await request(app).get('/exams/e1');
    expect(editable.status).toBe(200);
    expect(editable.body.packetConfig.masterLatex).toBe(`${SECRET}MASTER`);
    expect(editable.body.examProblemAssignments[0].problem.answer).toBeUndefined();

    setRole('viewer');
    const viewable = await request(app).get('/exams/e1');
    expect(viewable.status).toBe(200);
    expect(viewable.body.packetConfig).toBeUndefined();
    expect(viewable.body.slots).toBeUndefined();
  });
});

describe('POST /exams/:id/export-problems', () => {
  it('rejects a view-only caller before reading any problem', async () => {
    const res = await request(app).post('/exams/e1/export-problems').send({ codes: ['P-1'] });
    expect(res.status).toBe(403);
    expect(locateProblem).not.toHaveBeenCalled();
  });

  it('returns full export fields for an editor and never private notes', async () => {
    setRole('manager');
    const res = await request(app).post('/exams/e1/export-problems').send({ codes: ['P-1'] });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(locateProblem).toHaveBeenCalledWith(db, 'P-1', { where: { organizationId: 'org-1' } });
    expect(res.body.problems).toHaveLength(1);
    expect(res.body.problems[0].answer).toBe(`${SECRET}ANSWER`);
    expect(res.body.problems[0].solution).toBe(`${SECRET}SOLUTION`);
    expect(res.body.problems[0].notes).toBeUndefined();
  });
});

describe('GET /exams/:id/revisions', () => {
  const revision = {
    id: 'rev-1',
    version: 2,
    changes: {
      name: { old: 'Old', new: 'Round 1' },
      packetConfig: {
        old: { masterLatex: `${SECRET}OLD` },
        new: { masterLatex: `${SECRET}MASTER` },
      },
    },
    snapshot: { name: 'Round 1', packetConfig: { masterLatex: `${SECRET}MASTER` } },
    createdAt: new Date('2026-12-01T00:00:00Z'),
    user: { id: 'u1', firstName: 'A', lastName: 'B', initials: 'AB' },
  };

  beforeEach(() => {
    db.examRevision.findMany.mockResolvedValue([revision]);
  });

  it('redacts packetConfig from both snapshots and changes for a viewer', async () => {
    const res = await request(app).get('/exams/e1/revisions');
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
    expect(res.body[0].snapshot.packetConfig).toBeUndefined();
    expect(res.body[0].changes.packetConfig).toBeUndefined();
    expect(res.body[0].changes.name).toEqual({ old: 'Old', new: 'Round 1' });
  });

  it('keeps packetConfig for an edit-capable caller', async () => {
    setRole('manager');
    const res = await request(app).get('/exams/e1/revisions');
    expect(res.status).toBe(200);
    expect(res.body[0].snapshot.packetConfig.masterLatex).toBe(`${SECRET}MASTER`);
    expect(res.body[0].changes.packetConfig.new.masterLatex).toBe(`${SECRET}MASTER`);
  });
});

describe('PUT /exams/:id/slots', () => {
  it('rejects a missing problemId before deleting the existing paper', async () => {
    setRole('manager');
    const res = await request(app)
      .put('/exams/e1/slots')
      .send({ assignments: [{ sectionIndex: 0, slotIndex: 0 }] });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('PROBLEM_ID_REQUIRED');
    expect(db.examProblem.deleteMany).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('replaces assignments inside one transaction', async () => {
    setRole('manager');
    db.exam.findUnique
      .mockResolvedValueOnce(exam)
      .mockResolvedValue({ ...exam, examProblemAssignments: exam.examProblemAssignments });
    db.examProblem.findMany.mockResolvedValueOnce([]);
    db.problemRevision.findFirst.mockResolvedValue({ id: 'r1', version: 1, snapshot: null });
    db.problem.findUnique.mockResolvedValue({
      latex: 'Find x',
      latexCiphertext: null,
      solution: 'x=1',
      solutionCiphertext: null,
      answer: '1',
      answerCiphertext: null,
    });
    db.examProblem.create.mockResolvedValue({ id: 'a-new' });
    db.exam.update.mockResolvedValue({ ...exam, revision: 2 });

    const res = await request(app)
      .put('/exams/e1/slots')
      .send({ assignments: [{ problemId: 'p1', sectionIndex: 0, slotIndex: 0 }] });

    expect(res.status).toBe(200);
    expect(db.$transaction).toHaveBeenCalledOnce();
    expect(db.examProblem.deleteMany).toHaveBeenCalledWith({ where: { examId: 'e1' } });
    expect(db.examProblem.create).toHaveBeenCalledOnce();
    expect(db.examProblem.create.mock.calls[0][0].data.problemId).toBe('p1');
  });
});
