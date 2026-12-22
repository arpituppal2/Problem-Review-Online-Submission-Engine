// Route-level blind-review proof for the exam surfaces: detail/assignments,
// the candidate picker, and the legacy "add problems" search. The shared
// helper is real; only the database and candidate query are mocked.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const state = vi.hoisted(() => ({ userId: 'reviewer', isManager: false }));
const db = vi.hoisted(() => ({
  exam: { findFirst: vi.fn() },
  examProblem: { groupBy: vi.fn(), findMany: vi.fn() },
  problemRevision: { groupBy: vi.fn() },
  feedback: { findMany: vi.fn() },
}));
const candidates = vi.hoisted(() => vi.fn());

vi.mock('../lib/db.js', () => ({ default: db, privilegedDb: db }));
vi.mock('../middleware/auth.js', () => ({
  authenticate: (req, _res, next) => {
    req.userId = state.userId;
    req.activeMembership = { role: state.isManager ? 'manager' : 'reviewer', status: 'approved' };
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
vi.mock('../lib/scoutSkills.js', () => ({ searchExamCandidateProblems: candidates }));

const { default: router } = await import('../routes/exams.js');
const app = express().use(express.json()).use('/exams', router);

const SECRET = 'SECRET-';
const problem = {
  id: 'p1',
  authorId: 'p-author',
  displayId: 'P-1',
  latex: 'Find x',
  solution: `${SECRET}SOLUTION`,
  answer: `${SECRET}ANSWER`,
  notes: `${SECRET}NOTES`,
  feedbacks: [{ id: 'other', work: `${SECRET}WORK` }],
  difficulty: '4',
  topics: ['Algebra'],
  stage: 'Ready',
};
const exam = {
  id: 'e1',
  authorId: 'exam-author',
  organizationId: 'org-1',
  name: 'Round 1',
  packetConfig: { masterLatex: `${SECRET}MASTER` },
  slots: [{ problemId: 'p1', answer: `${SECRET}SLOT` }],
  problems: [problem],
  examProblemAssignments: [
    {
      problemId: 'p1',
      problem,
      pinnedContent: { ...problem, authorId: 'p-author' },
      pinnedRevision: null,
    },
  ],
};

const setRole = (role) => {
  state.isManager = role === 'manager';
  state.userId =
    role === 'author' ? 'p-author' : role === 'examAuthor' ? 'exam-author' : role;
  db.feedback.findMany.mockResolvedValue(role === 'submitted' ? [{ problemId: 'p1' }] : []);
};

beforeEach(() => {
  vi.clearAllMocks();
  setRole('reviewer');
  db.exam.findFirst.mockResolvedValue(exam);
  db.examProblem.groupBy.mockResolvedValue([]);
  db.examProblem.findMany.mockResolvedValue([]);
  db.problemRevision.groupBy.mockResolvedValue([]);
  candidates.mockResolvedValue([problem]);
});

describe('GET /exams/:id (detail and assignments)', () => {
  it('selects the workspace display id and aliases for assignment problems', async () => {
    await request(app).get('/exams/e1');
    const query = db.exam.findFirst.mock.calls[0][0];
    const select = query.include.examProblemAssignments.include.problem.select;
    expect(select.displayId).toBe(true);
    expect(select.displayIdAliases).toBe(true);
  });

  it('redacts an unsubmitted reviewer: no key, source, notes, feedback or attempt material', async () => {
    const res = await request(app).get('/exams/e1');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
    expect(res.body.packetConfig).toBeUndefined();
    expect(res.body.slots).toBeUndefined();
    expect(res.body.examProblemAssignments[0].problem.solutionHidden).toBe(true);
  });

  it('gives an edit-capable manager the PDF source but still redacts problem keys', async () => {
    setRole('manager');
    const res = await request(app).get('/exams/e1');
    expect(res.status).toBe(200);
    expect(res.body.packetConfig.masterLatex).toBe(`${SECRET}MASTER`);
    expect(res.body.examProblemAssignments[0].problem.answer).toBeUndefined();
    expect(res.body.examProblemAssignments[0].problem.solution).toBeUndefined();
    expect(res.body.examProblemAssignments[0].problem.notes).toBeUndefined();
  });

  it('keeps a problem author’s content but not the exam source they did not write', async () => {
    setRole('author');
    const res = await request(app).get('/exams/e1');
    expect(res.body.examProblemAssignments[0].problem.solution).toBe(`${SECRET}SOLUTION`);
    expect(res.body.examProblemAssignments[0].problem.notes).toBe(`${SECRET}NOTES`);
    expect(res.body.examProblemAssignments[0].pinnedContent.solution).toBe(`${SECRET}SOLUTION`);
    expect(res.body.packetConfig).toBeUndefined();
  });

  it('keeps a submitted reviewer’s problem content and still hides author notes', async () => {
    setRole('submitted');
    const res = await request(app).get('/exams/e1');
    const assignment = res.body.examProblemAssignments[0];
    expect(assignment.problem.solution).toBe(`${SECRET}SOLUTION`);
    expect(assignment.problem.notes).toBeUndefined();
    expect(assignment.problem.solutionHidden).toBeUndefined();
    expect(res.body.packetConfig).toBeUndefined();
  });

  it('gives the exam author the PDF source but redacts problems they did not write or review', async () => {
    setRole('examAuthor');
    const res = await request(app).get('/exams/e1');
    expect(res.body.packetConfig.masterLatex).toBe(`${SECRET}MASTER`);
    expect(res.body.slots).toHaveLength(1);
    expect(res.body.examProblemAssignments[0].problem.solution).toBeUndefined();
  });
});

describe('GET /exams/:id/candidates', () => {
  const cases = [
    ['reviewer', false],
    ['manager', false],
    ['author', true],
    ['submitted', true],
  ];

  it('does not exclude unreviewed stages unless a stage is explicitly requested', async () => {
    const res = await request(app).get('/exams/e1/candidates');
    expect(res.status).toBe(200);
    expect(candidates.mock.calls[0][1].stage).toBeUndefined();
    const filtered = await request(app).get('/exams/e1/candidates').query({ stage: 'Idea' });
    expect(filtered.status).toBe(200);
    expect(candidates.mock.calls[1][1].stage).toBe('Idea');
  });

  it.each(cases)('applies the blind rule to a %s', async (role, mayRead) => {
    setRole(role);
    const res = await request(app).get('/exams/e1/candidates');
    expect(res.status).toBe(200);
    const row = res.body[0];
    expect(row.latex).toBe('Find x');
    if (!mayRead) {
      expect(JSON.stringify(res.body)).not.toContain(SECRET);
      expect(row.solutionHidden).toBe(true);
    } else {
      expect(row.solution).toBe(`${SECRET}SOLUTION`);
    }
    if (role === 'author') expect(row.notes).toBe(`${SECRET}NOTES`);
    if (role === 'submitted') expect(row.notes).toBeUndefined();
  });
});

describe('GET /exams/:id/problems/search (add-problems path)', () => {
  const cases = [
    ['reviewer', false],
    ['manager', false],
    ['author', true],
    ['submitted', true],
  ];

  it.each(cases)('applies the blind rule to a %s', async (role, mayRead) => {
    setRole(role);
    const res = await request(app).get('/exams/e1/problems/search').query({ q: 'Find' });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const row = res.body[0];
    if (!mayRead) {
      expect(JSON.stringify(res.body)).not.toContain(SECRET);
      expect(row.solutionHidden).toBe(true);
    } else {
      expect(row.solution).toBe(`${SECRET}SOLUTION`);
    }
    if (role === 'author') expect(row.notes).toBe(`${SECRET}NOTES`);
    if (role === 'submitted') expect(row.notes).toBeUndefined();
  });
});
