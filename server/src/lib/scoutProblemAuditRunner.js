/**
 * Runs queued Scout problem-audit jobs in the API process when no separate
 * worker is available. The worker process already polls the whole queue, so
 * both sides use the same database lease and only one claims the job.
 */
import { randomUUID } from 'node:crypto';
import { privilegedDb } from './db.js';
import {
  claimNextJobByKind,
  completeJob,
  failJob,
  processJob,
  requeueStuckJobs,
} from './jobs.js';
import { SCOUT_PROBLEM_AUDIT_JOB_KIND } from './scoutProblemAudit.js';

export const runScoutProblemAuditQueueOnce = async ({
  db = privilegedDb,
  workerId = `api-audit-${process.pid || '0'}`,
  claimJob = claimNextJobByKind,
  requeueStuck = requeueStuckJobs,
} = {}) => {
  const job = await claimJob(SCOUT_PROBLEM_AUDIT_JOB_KIND, workerId);
  if (!job) {
    // In an API-only deployment no worker process calls requeueStuckJobs. If
    // an earlier API process died while holding the single active audit job,
    // release it after the normal stuck timeout so the queue can continue.
    try {
      await requeueStuck();
    } catch (error) {
      console.warn('Scout audit stuck-job requeue error:', error?.message || error);
    }
    return null;
  }
  try {
    const result = await processJob(job);
    await completeJob(job.id, result, { lockedBy: workerId, attempts: job.attempts });
    return { jobId: job.id, result };
  } catch (error) {
    await failJob(job.id, error, job.attempts, { lockedBy: workerId });
    throw error;
  }
};

export function startScoutProblemAuditRunner(
  db = privilegedDb,
  {
    pollMs = 2000,
    initialDelayMs = 5000,
    workerId = `api-audit-${randomUUID().slice(0, 8)}`,
  } = {}
) {
  let stopped = false;
  let running = false;
  let timer = null;
  const run = async () => {
    if (stopped || running) return;
    running = true;
    try {
      await runScoutProblemAuditQueueOnce({ db, workerId });
    } catch (error) {
      console.warn('Scout audit runner error:', error?.message || error);
    } finally {
      running = false;
    }
  };
  const loop = () => {
    if (stopped) return;
    timer = setTimeout(async () => {
      await run();
      loop();
    }, pollMs);
    if (typeof timer.unref === 'function') timer.unref();
  };
  const initial = setTimeout(async () => {
    await run();
    loop();
  }, initialDelayMs);
  if (typeof initial.unref === 'function') initial.unref();
  return {
    initial,
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
    run,
  };
}
