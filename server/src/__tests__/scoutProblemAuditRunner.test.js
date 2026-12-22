import { beforeEach, describe, expect, it, vi } from 'vitest';

const jobs = vi.hoisted(() => ({
  claimNextJobByKind: vi.fn(),
  completeJob: vi.fn(),
  failJob: vi.fn(),
  processJob: vi.fn(),
  requeueStuckJobs: vi.fn(),
}));

vi.mock('../lib/jobs.js', () => jobs);
vi.mock('../lib/scoutProblemAudit.js', () => ({
  SCOUT_PROBLEM_AUDIT_JOB_KIND: 'scout-problem-audit',
}));
vi.mock('../lib/db.js', () => ({ default: {}, privilegedDb: {} }));

const { runScoutProblemAuditQueueOnce } = await import(
  '../lib/scoutProblemAuditRunner.js'
);

beforeEach(() => {
  vi.clearAllMocks();
  jobs.requeueStuckJobs.mockResolvedValue(0);
});

describe('API Scout audit job runner', () => {
  it('releases stuck jobs when the queue has no claimable audit job', async () => {
    jobs.claimNextJobByKind.mockResolvedValue(null);
    await expect(
      runScoutProblemAuditQueueOnce({ workerId: 'api-test' })
    ).resolves.toBeNull();
    expect(jobs.claimNextJobByKind).toHaveBeenCalledWith(
      'scout-problem-audit',
      'api-test'
    );
    expect(jobs.requeueStuckJobs).toHaveBeenCalledTimes(1);
  });

  it('does not touch stuck jobs while it is processing a claimed job', async () => {
    jobs.claimNextJobByKind.mockResolvedValue({ id: 'job-1', attempts: 0 });
    jobs.processJob.mockResolvedValue({ outcome: 'clean' });
    await expect(
      runScoutProblemAuditQueueOnce({ workerId: 'api-test' })
    ).resolves.toEqual({ jobId: 'job-1', result: { outcome: 'clean' } });
    expect(jobs.requeueStuckJobs).not.toHaveBeenCalled();
    expect(jobs.completeJob).toHaveBeenCalledWith(
      'job-1',
      { outcome: 'clean' },
      { lockedBy: 'api-test', attempts: 0 }
    );
  });

  it('fails the job and rethrows when processing fails', async () => {
    const error = new Error('model down');
    jobs.claimNextJobByKind.mockResolvedValue({ id: 'job-2', attempts: 2 });
    jobs.processJob.mockRejectedValue(error);
    await expect(
      runScoutProblemAuditQueueOnce({ workerId: 'api-test' })
    ).rejects.toThrow('model down');
    expect(jobs.failJob).toHaveBeenCalledWith(
      'job-2',
      error,
      2,
      { lockedBy: 'api-test' }
    );
  });
});
