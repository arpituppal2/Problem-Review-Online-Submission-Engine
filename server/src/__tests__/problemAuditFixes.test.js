import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const { db, state } = vi.hoisted(() => {
  const state = { userId: 'manager', existing: null, problemRow: null, revisionRows: [], diffRows: [] };
  const db = {
    problem: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
      delete: vi.fn(),
    },
    feedback: { findFirst: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
    reviewAttempt: { findFirst: vi.fn() },
    examProblem: { findMany: vi.fn(), count: vi.fn(), deleteMany: vi.fn() },
    officialPlacement: { findFirst: vi.fn(), findMany: vi.fn() },
    problemRevision: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn() },
    organizationMembership: { findMany: vi.fn() },
    $transaction: vi.fn(async (callback) => callback(db)),
  };
  return { db, state };
});

vi.mock('../lib/db.js', () => ({ default: db, privilegedDb: db }));
vi.mock('../middleware/auth.js', () => ({
  authenticate: (req, _res, next) => {
    req.userId = state.userId;
    req.activeMembership = { role: 'manager' };
    next();
  },
}));
vi.mock('../lib/organization.js', () => ({
  getCurrentOrganization: async () => ({ id: 'org-1' }),
  canAdministerContent: () => true,
  hasFeatureAccess: () => true,
  hasPermission: () => true,
  ensureOrganizationTopics: vi.fn(),
}));
vi.mock('../lib/managementPolicy.js', () => ({ getOrganizationManagementPolicy: () => ({ statusRules: {} }) }));
vi.mock('../lib/problemDisplayStatus.js', () => ({
  computeDisplayStatus: () => 'Idea',
  isPublishedProblem: (problem) =>
    ['Hall of Fame', 'Published'].includes(problem?.stage) ||
    ['Hall of Fame', 'Officially used', 'Published'].includes(problem?.archiveStatus),
}));
vi.mock('../lib/secureRecords.js', () => ({
  problemSecureData: (value) => value,
  serializeProblem: (value) => ({ ...value }),
}));
vi.mock('../lib/problemIds.js', () => ({
  problemLookupWhere: (id) => ({ id }),
  findProblemByLocator: async (database, id, query = {}) => {
    const { where, ...rest } = query;
    return database.problem.findFirst({ ...rest, where: { ...(where || {}), id } });
  },
  createProblemWithUniqueDisplayId: vi.fn(),
}));
vi.mock('../lib/problemAvailability.js', () => ({ ACTIVE_WORK_PROBLEM_WHERE: {} }));
vi.mock('../lib/billing.js', () => ({ assertPlanAllows: vi.fn() }));
vi.mock('../lib/attachments.js', () => ({ checkAttachmentLimits: vi.fn(async () => null) }));
vi.mock('../lib/archiveTags.js', () => ({ cleanArchiveTags: (value) => value }));
vi.mock('../lib/tierProgression.js', () => ({ maybePromoteToContributor: vi.fn() }));
vi.mock('../lib/staleReviewNotifier.js', () => ({ runStaleReviewSweep: vi.fn() }));
vi.mock('../lib/discord.js', () => ({ sendDiscordNotification: vi.fn(), DISCORD_COLORS: {} }));
vi.mock('../lib/eloEngine.js', () => ({ calculateInitialProblemElo: () => 1500 }));
vi.mock('../lib/searchIndex.js', () => ({ indexProblemSearch: vi.fn(async () => {}) }));

const { default: router } = await import('../routes/problem.js');
const app = express().use(express.json()).use('/problems', router);

const baseProblem = () => ({
  id: 'p1',
  displayId: 'P-1',
  organizationId: 'org-1',
  authorId: 'author',
  latex: 'Find x',
  solution: 'SECRET-SOLUTION',
  answer: 'SECRET-ANSWER',
  notes: 'SECRET-NOTES',
  sourceNotes: 'SECRET-SOURCE',
  topics: ['Algebra'],
  difficulty: '5',
  examType: 'Numerical Answer',
  subtasks: [],
  stage: 'Idea',
  archiveStatus: 'Active',
  updatedAt: new Date('2026-12-01T00:00:00.000Z'),
});

const snapshotOf = (problem, overrides = {}) => ({
  latex: problem.latex,
  solution: problem.solution,
  answer: problem.answer,
  notes: problem.notes,
  sourceNotes: problem.sourceNotes,
  topics: problem.topics,
  difficulty: problem.difficulty,
  subtasks: problem.subtasks,
  examType: problem.examType,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  state.userId = 'manager';
  state.existing = baseProblem();
  state.problemRow = baseProblem();
  db.problem.findFirst.mockImplementation(async () => state.existing);
  db.problem.findUnique.mockImplementation(async () => state.problemRow);
  db.problem.updateMany.mockResolvedValue({ count: 1 });
  db.problem.delete.mockResolvedValue({ id: 'p1' });
  db.feedback.findFirst.mockResolvedValue(null);
  db.feedback.deleteMany.mockResolvedValue({ count: 1 });
  db.reviewAttempt.findFirst.mockResolvedValue(null);
  db.examProblem.findMany.mockResolvedValue([]);
  db.examProblem.count.mockResolvedValue(0);
  db.examProblem.deleteMany.mockResolvedValue({ count: 0 });
  db.officialPlacement.findFirst.mockResolvedValue(null);
  db.officialPlacement.findMany.mockResolvedValue([]);
  db.problemRevision.findMany.mockResolvedValue([]);
  db.problemRevision.findFirst.mockResolvedValue(null);
  db.problemRevision.create.mockImplementation(async ({ data }) => ({ id: 'rev-new', ...data }));
  db.organizationMembership.findMany.mockResolvedValue([]);
});

describe('Hall of Fame list redaction', () => {
  it('returns list fields without answers, solutions, or private notes', async () => {
    db.officialPlacement.findMany.mockResolvedValue([
      {
        id: 'place-1',
        roundName: 'Round 1',
        slotLabel: 'Slot 1',
        publishedAt: new Date('2026-06-01T00:00:00.000Z'),
        problem: {
          ...baseProblem(),
          author: { id: 'author', firstName: 'Ada', lastName: 'Lovelace', initials: 'AL' },
        },
        exam: { id: 'exam-1', name: 'Open', nameCiphertext: null, roundType: 'Individual', roundName: 'Round 1' },
      },
    ]);

    const res = await request(app).get('/problems/hall-of-fame');

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].problem.displayId).toBe('P-1');
    expect(res.body[0].problem.latex).toBe('Find x');
    expect(res.body[0].problem.author.firstName).toBe('Ada');
    const payload = JSON.stringify(res.body);
    expect(payload).not.toContain('SECRET-ANSWER');
    expect(payload).not.toContain('SECRET-SOLUTION');
    expect(payload).not.toContain('SECRET-NOTES');
    expect(payload).not.toContain('SECRET-SOURCE');
    expect(res.body[0].problem.answer).toBeUndefined();
    expect(res.body[0].problem.solution).toBeUndefined();
    expect(res.body[0].problem.notes).toBeUndefined();
    expect(res.body[0].problem.sourceNotes).toBeUndefined();
  });
});

describe('problem revision history and diff blind review', () => {
  beforeEach(() => {
    db.problem.findFirst.mockResolvedValue({ ...baseProblem(), authorId: 'author' });
    db.problemRevision.findMany.mockResolvedValue([
      {
        id: 'rev-1',
        version: 1,
        changes: {
          latex: { old: 'Old', new: 'Find x' },
          solution: { old: 'OLD-SOLUTION', new: 'SECRET-SOLUTION' },
          answer: { old: 'OLD-ANSWER', new: 'SECRET-ANSWER' },
          notes: { old: 'OLD-NOTES', new: 'SECRET-NOTES' },
          sourceNotes: { old: 'OLD-SOURCE', new: 'SECRET-SOURCE' },
        },
        snapshot: 'snapshot',
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        user: { id: 'u1', firstName: 'Ada', firstNameCiphertext: null, lastName: 'L', lastNameCiphertext: null, initials: 'AL' },
      },
    ]);
  });

  it('hides secret fields from a manager who has not reviewed or attempted', async () => {
    const res = await request(app).get('/problems/p1/revisions');

    expect(res.status).toBe(200);
    expect(res.body[0].changes.latex).toBeDefined();
    expect(res.body[0].changes.answer).toBeUndefined();
    expect(res.body[0].changes.solution).toBeUndefined();
    expect(res.body[0].changes.notes).toBeUndefined();
    expect(res.body[0].changes.sourceNotes).toBeUndefined();
  });

  it('shows answer and solution after review but keeps private notes author-only', async () => {
    db.feedback.findFirst.mockResolvedValue({ id: 'mine' });
    const res = await request(app).get('/problems/p1/revisions');

    expect(res.status).toBe(200);
    expect(res.body[0].changes.answer).toBeDefined();
    expect(res.body[0].changes.solution).toBeDefined();
    expect(res.body[0].changes.notes).toBeUndefined();
    expect(res.body[0].changes.sourceNotes).toBeUndefined();
  });

  it('shows every field to the author', async () => {
    state.userId = 'author';
    const res = await request(app).get('/problems/p1/revisions');

    expect(res.status).toBe(200);
    expect(res.body[0].changes.answer).toBeDefined();
    expect(res.body[0].changes.solution).toBeDefined();
    expect(res.body[0].changes.notes).toBeDefined();
    expect(res.body[0].changes.sourceNotes).toBeDefined();
  });

  it('redacts the diff for a manager without review or attempt', async () => {
    db.problem.findFirst.mockResolvedValue({ id: 'p1', authorId: 'author', stage: 'Idea' });
    const created = snapshotOf(baseProblem());
    db.problemRevision.findFirst.mockImplementation(async ({ where }) => {
      if (where?.version === 1) {
        return {
          id: 'rev-1',
          version: 1,
          snapshot: created,
          changes: { _meta: { kind: 'created' } },
        };
      }
      return null;
    });

    const res = await request(app).get('/problems/p1/revisions/1/diff');

    expect(res.status).toBe(200);
    expect(res.body.redacted).toEqual(expect.arrayContaining(['answer', 'solution', 'notes', 'sourceNotes']));
    expect(res.body.fields.some((field) => field.field === 'answer')).toBe(false);
    expect(res.body.fields.some((field) => field.field === 'solution')).toBe(false);
    expect(JSON.stringify(res.body)).not.toContain('SECRET-SOLUTION');
  });

  it('includes answer and solution in diff after an attempt but not private notes', async () => {
    db.problem.findFirst.mockResolvedValue({ id: 'p1', authorId: 'author', stage: 'Idea' });
    db.reviewAttempt.findFirst.mockResolvedValue({ id: 'attempt-1' });
    const created = snapshotOf(baseProblem());
    db.problemRevision.findFirst.mockImplementation(async ({ where }) => {
      if (where?.version === 1) {
        return {
          id: 'rev-1',
          version: 1,
          snapshot: created,
          changes: { _meta: { kind: 'created' } },
        };
      }
      return null;
    });

    const res = await request(app).get('/problems/p1/revisions/1/diff');

    expect(res.status).toBe(200);
    expect(res.body.fields.find((field) => field.field === 'solution')?.after).toBe('SECRET-SOLUTION');
    expect(res.body.fields.find((field) => field.field === 'answer')?.after).toBe('SECRET-ANSWER');
    expect(res.body.redacted).toEqual(expect.arrayContaining(['notes', 'sourceNotes']));
    expect(res.body.fields.some((field) => field.field === 'notes')).toBe(false);
  });
});

describe('problem revision restore guard', () => {
  beforeEach(() => {
    state.existing = baseProblem();
    db.problem.findFirst.mockResolvedValue(state.existing);
    db.problemRevision.findFirst.mockImplementation(async ({ where }) => {
      if (where?.version === 1) {
        return {
          id: 'rev-1',
          version: 1,
          snapshot: snapshotOf(state.existing, { solution: 'RESTORED-SOLUTION', answer: 'RESTORED-ANSWER' }),
        };
      }
      if (where?.orderBy) return { version: 1 };
      return null;
    });
  });

  it('rejects restoring hidden secret fields without review permission', async () => {
    const res = await request(app).post('/problems/p1/revisions/1/restore').send({});

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('BLIND_REVIEW_FIELD_LOCKED');
    expect(db.problem.updateMany).not.toHaveBeenCalled();
  });

  it('allows a reviewer with an attempt to restore answer and solution', async () => {
    db.reviewAttempt.findFirst.mockResolvedValue({ id: 'attempt-1' });
    state.problemRow = { ...state.existing, solution: 'RESTORED-SOLUTION', answer: 'RESTORED-ANSWER', updatedAt: new Date() };

    const res = await request(app).post('/problems/p1/revisions/1/restore').send({});

    expect(res.status).toBe(200);
    expect(db.problem.updateMany).toHaveBeenCalledTimes(1);
    const call = db.problem.updateMany.mock.calls[0][0];
    expect(call.where.updatedAt).toEqual(state.existing.updatedAt);
    expect(call.data.solution).toBe('RESTORED-SOLUTION');
    expect(call.data.answer).toBe('RESTORED-ANSWER');
  });

  it('enforces a supplied stale baseUpdatedAt token', async () => {
    db.reviewAttempt.findFirst.mockResolvedValue({ id: 'attempt-1' });
    db.problem.updateMany.mockResolvedValue({ count: 0 });
    db.problem.findUnique.mockResolvedValue({ updatedAt: new Date('2026-12-02T00:00:00.000Z') });

    const res = await request(app)
      .post('/problems/p1/revisions/1/restore')
      .send({ baseUpdatedAt: new Date('2026-11-30T00:00:00.000Z').toISOString() });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('STALE_REVISION');
    expect(res.body.error.details.currentUpdatedAt).toBeTruthy();
  });
});

describe('problem delete guard and transaction', () => {
  it('blocks deletion when a published exam uses the problem', async () => {
    db.examProblem.findMany.mockResolvedValue([
      { id: 'slot-1', pinnedRevisionId: null, pinnedContent: null, exam: { id: 'e1', lifecycle: 'Published', isLocked: true } },
    ]);

    const res = await request(app).delete('/problems/p1');

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PROBLEM_IN_USE');
    expect(db.examProblem.deleteMany).not.toHaveBeenCalled();
    expect(db.feedback.deleteMany).not.toHaveBeenCalled();
    expect(db.problem.delete).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('blocks deletion when a frozen pinned slot or Hall of Fame placement exists', async () => {
    db.examProblem.findMany.mockResolvedValue([
      { id: 'slot-1', pinnedRevisionId: 'rev-1', pinnedContent: null, exam: { id: 'e1', lifecycle: 'Draft', isLocked: false } },
    ]);

    const frozen = await request(app).delete('/problems/p1');
    expect(frozen.status).toBe(409);

    db.examProblem.findMany.mockResolvedValue([]);
    db.officialPlacement.findFirst.mockResolvedValue({ id: 'place-1' });
    const placed = await request(app).delete('/problems/p1');
    expect(placed.status).toBe(409);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('deletes slots, feedback, and the problem in one transaction when allowed', async () => {
    db.examProblem.findMany.mockResolvedValue([
      { id: 'slot-1', pinnedRevisionId: null, pinnedContent: null, exam: { id: 'e1', lifecycle: 'Draft', isLocked: false } },
    ]);

    const res = await request(app).delete('/problems/p1');

    expect(res.status).toBe(200);
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.examProblem.deleteMany).toHaveBeenCalledWith({ where: { problemId: 'p1' } });
    expect(db.feedback.deleteMany).toHaveBeenCalledWith({ where: { problemId: 'p1' } });
    expect(db.problem.delete).toHaveBeenCalledWith({ where: { id: 'p1' } });
  });
});
