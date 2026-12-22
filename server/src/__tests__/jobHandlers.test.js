import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  reviewAttempt: { findUnique: vi.fn(), update: vi.fn() },
  problem: { findMany: vi.fn(), update: vi.fn() },
  user: { findMany: vi.fn(), update: vi.fn() },
  organization: { findUnique: vi.fn() },
  scoutConversation: { deleteMany: vi.fn() },
  job: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), groupBy: vi.fn() },
  $transaction: vi.fn(),
}));

vi.mock('../lib/db.js', () => ({ default: db, privilegedDb: db }));
vi.mock('../lib/security.js', () => ({
  readEncrypted: (row, field, _cipher, fallback) => row?.[field] ?? fallback ?? '',
}));

const {
  enqueueScoutCleanup,
  enqueueGradeAttempt,
  enqueueEloRecompute,
  jobHandlers,
  failJob,
  processJob,
  queueStats,
  JOB_MAX_ATTEMPTS,
} = await import('../lib/jobs.js');

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (callback) => callback(db));
  db.problem.update.mockResolvedValue({});
  db.user.update.mockResolvedValue({});
  db.job.update.mockResolvedValue({});
  db.job.findFirst.mockResolvedValue(null);
  db.job.create.mockResolvedValue({ id: 'job-1' });
  db.scoutConversation.deleteMany.mockResolvedValue({ count: 2 });
});

describe('grade-attempt job', () => {
  it('grades a pending attempt and is idempotent once graded', async () => {
    db.reviewAttempt.findUnique.mockResolvedValue({
      id: 'a1',
      status: 'failed',
      score: null,
      answer: '$42$',
      appealedAt: null,
      problem: { id: 'p1', answer: '42' },
    });
    db.reviewAttempt.update.mockResolvedValue({ score: 1, status: 'graded' });

    const result = await jobHandlers['grade-attempt']({ payload: { attemptId: 'a1' } });
    expect(result).toMatchObject({ attemptId: 'a1', score: 1, status: 'graded' });
    expect(db.reviewAttempt.update).toHaveBeenCalledWith({
      where: { id: 'a1' },
      data: expect.objectContaining({ score: 1, status: 'graded', summary: 'Correct answer.' }),
    });

    db.reviewAttempt.findUnique.mockResolvedValue({
      id: 'a1',
      status: 'graded',
      score: 1,
      problem: { id: 'p1', answer: '42' },
    });
    db.reviewAttempt.update.mockClear();
    const again = await jobHandlers['grade-attempt']({ payload: { attemptId: 'a1' } });
    expect(again).toMatchObject({ skipped: 'already_graded', score: 1 });
    expect(db.reviewAttempt.update).not.toHaveBeenCalled();
  });

  it('skips a deleted attempt and refuses a payload without an id', async () => {
    db.reviewAttempt.findUnique.mockResolvedValue(null);
    expect(await jobHandlers['grade-attempt']({ payload: { attemptId: 'missing' } })).toMatchObject({
      skipped: 'attempt_not_found',
    });
    await expect(jobHandlers['grade-attempt']({ payload: {} })).rejects.toThrow(/attemptId/);
  });
});

describe('elo-recompute job', () => {
  const problem = {
    id: 'p1',
    authorId: 'author',
    difficulty: '4',
    latex: 'Find x',
    answer: '42',
    subtasks: [],
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    feedbacks: [
      {
        id: 'f1',
        problemId: 'p1',
        userId: 'solver',
        answer: '42',
        isEndorsement: false,
        ratings: { quality: 4 },
        timeSpent: 5,
        hintsUsed: 0,
        createdAt: new Date('2026-01-02T00:00:00.000Z'),
      },
    ],
  };

  it('recomputes problems and users in one transaction, identically on a retry', async () => {
    db.problem.findMany.mockResolvedValue([problem]);
    db.user.findMany.mockResolvedValue([{ id: 'author' }, { id: 'solver' }]);

    const first = await jobHandlers['elo-recompute']({ payload: { organizationId: 'org-1' } });
    expect(first.counts.graded).toBe(1);
    expect(db.problem.update).toHaveBeenCalledTimes(1);
    expect(db.user.update).toHaveBeenCalledTimes(2);
    const firstCalls = JSON.stringify({
      problems: db.problem.update.mock.calls,
      users: db.user.update.mock.calls,
    });

    db.problem.update.mockClear();
    db.user.update.mockClear();
    const second = await jobHandlers['elo-recompute']({ payload: { organizationId: 'org-1' } });
    expect(second.counts).toEqual(first.counts);
    expect(
      JSON.stringify({
        problems: db.problem.update.mock.calls,
        users: db.user.update.mock.calls,
      })
    ).toBe(firstCalls);
  });

  it('requires an organization', async () => {
    await expect(jobHandlers['elo-recompute']({ payload: {} })).rejects.toThrow(/organizationId/);
  });
});

describe('Scout queued-work gate', () => {
  it('runs cleanup when queued work is allowed and skips a paused workspace', async () => {
    db.organization.findUnique.mockResolvedValue({
      settings: { scoutQueuedWorkEnabled: true },
    });
    await expect(
      processJob({ kind: 'scout-cleanup', payload: { organizationId: 'org-1' } })
    ).resolves.toMatchObject({ organizationId: 'org-1', deleted: 2 });
    expect(db.scoutConversation.deleteMany).toHaveBeenCalledWith({
      where: {
        organizationId: 'org-1',
        updatedAt: { lt: expect.any(Date) },
      },
    });

    db.organization.findUnique.mockResolvedValue({
      settings: { scoutQueuedWorkEnabled: false },
    });
    await expect(
      processJob({ kind: 'scout-cleanup', payload: { organizationId: 'org-1' } })
    ).resolves.toMatchObject({ skipped: 'scout_queued_work_disabled' });
  });

  it('requires an organization id for Scout cleanup', async () => {
    await expect(processJob({ kind: 'scout-cleanup', payload: {} })).rejects.toThrow(
      /organizationId/
    );
  });

  it('does not enqueue when queued Scout work is off', async () => {
    db.organization.findUnique.mockResolvedValue({
      settings: { scoutQueuedWorkEnabled: false },
    });
    await expect(enqueueScoutCleanup('org-1')).resolves.toMatchObject({
      enqueued: false,
      reason: 'scout_queued_work_disabled',
    });
    expect(db.job.create).not.toHaveBeenCalled();
  });

  it('enqueues one cleanup row and suppresses duplicate queued rows', async () => {
    db.organization.findUnique.mockResolvedValue({
      settings: { scoutQueuedWorkEnabled: true },
    });
    db.job.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'job-1' });

    const first = await enqueueScoutCleanup('org-1');
    expect(first).toMatchObject({ enqueued: true, jobId: 'job-1' });
    expect(db.job.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'scout-cleanup',
        payload: { organizationId: 'org-1' },
        status: 'queued',
      }),
    });

    db.job.create.mockClear();
    const second = await enqueueScoutCleanup('org-1');
    expect(second).toMatchObject({ enqueued: false, reason: 'already_queued' });
    expect(db.job.create).not.toHaveBeenCalled();
  });
});

describe('job producers (grade-attempt and elo-recompute)', () => {
  it('enqueueGradeAttempt creates a job and suppresses duplicates', async () => {
    const first = await enqueueGradeAttempt('attempt-1', { db });
    expect(first).toMatchObject({ enqueued: true, jobId: 'job-1' });
    expect(db.job.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'grade-attempt',
        payload: { attemptId: 'attempt-1' },
      }),
    });

    db.job.findFirst.mockResolvedValueOnce({ id: 'existing-job' });
    db.job.create.mockClear();
    const second = await enqueueGradeAttempt('attempt-1', { db });
    expect(second).toMatchObject({ enqueued: false, reason: 'already_queued', jobId: 'existing-job' });
    expect(db.job.create).not.toHaveBeenCalled();
  });

  it('enqueueEloRecompute creates a job and suppresses duplicates', async () => {
    const first = await enqueueEloRecompute('org-1', { problemId: 'p1', db });
    expect(first).toMatchObject({ enqueued: true, jobId: 'job-1' });
    expect(db.job.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'elo-recompute',
        payload: { organizationId: 'org-1', problemId: 'p1' },
      }),
    });

    db.job.findFirst.mockResolvedValueOnce({ id: 'existing-elo-job' });
    db.job.create.mockClear();
    const second = await enqueueEloRecompute('org-1', { db });
    expect(second).toMatchObject({ enqueued: false, reason: 'already_queued', jobId: 'existing-elo-job' });
    expect(db.job.create).not.toHaveBeenCalled();
  });

  it('validates required arguments', async () => {
    await expect(enqueueGradeAttempt('', { db })).rejects.toThrow(/attemptId/);
    await expect(enqueueEloRecompute('', { db })).rejects.toThrow(/organizationId/);
  });
});

describe('queue reliability', () => {
  it('re-queues a failed job with backoff until the attempt cap', async () => {
    const result = await failJob('j1', new Error('temporary'), 1);
    expect(result).toBeDefined();
    expect(db.job.update).toHaveBeenLastCalledWith({
      where: { id: 'j1' },
      data: expect.objectContaining({ status: 'queued', error: 'temporary' }),
    });
    const runAt = db.job.update.mock.calls[0][0].data.runAt;
    expect(runAt.getTime()).toBeGreaterThan(Date.now());

    await failJob('j2', new Error('permanent'), JOB_MAX_ATTEMPTS);
    expect(db.job.update).toHaveBeenLastCalledWith({
      where: { id: 'j2' },
      data: expect.objectContaining({ status: 'failed', error: 'permanent' }),
    });
  });

  it('reports queue depth for health checks', async () => {
    db.job.groupBy.mockResolvedValue([
      { status: 'queued', _count: { _all: 2 } },
      { status: 'running', _count: { _all: 1 } },
    ]);
    expect(await queueStats()).toEqual({ queued: 2, running: 1, done: 0, failed: 0 });
  });
});
