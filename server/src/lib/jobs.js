/**
 * Postgres-backed job queue (PROSE V2 §10.6).
 * Enqueue via Prisma; workers claim with FOR UPDATE SKIP LOCKED.
 */
import prisma from './db.js';
const privilegedDb = prisma.$privileged || prisma;
import { readEncrypted } from './security.js';
import { gradeAnswer } from './reviewGrading.js';
import { regradeAll } from './eloRegrade.js';
import {
  isScoutQueuedWorkAllowed,
  SCOUT_QUEUED_WORK_DISABLED,
} from './scoutQueuedWork.js';
import { cleanupScoutConversations } from './scoutConversations.js';
import {
  processScoutProblemAuditJob,
  SCOUT_PROBLEM_AUDIT_JOB_KIND,
} from './scoutProblemAudit.js';

export const JOB_KINDS = Object.freeze([
  'compile',
  'grade-attempt',
  'embedding',
  'notify-email',
  'scout-cleanup',
  'scout-problem-audit',
  'elo-recompute',
]);

export const JOB_STATUSES = Object.freeze(['queued', 'running', 'done', 'failed']);

const STUCK_MS = 5 * 60 * 1000;
export const JOB_MAX_ATTEMPTS = 5;
export const JOB_RETRY_BASE_MS = 30_000;
const JOB_RETRY_MAX_MS = 30 * 60 * 1000;

/**
 * Enqueue a job. Returns the created Job row.
 * @param {{ kind: string, payload?: object, runAt?: Date }} opts
 */
export async function enqueueJob({ kind, payload = {}, runAt = new Date(), db = privilegedDb }) {
  if (!JOB_KINDS.includes(kind)) {
    throw new Error(`unknown job kind: ${kind}`);
  }
  if (!db?.job?.create) {
    return { id: 'noop-job', kind, payload, status: 'queued' };
  }
  return db.job.create({
    data: {
      kind,
      payload,
      status: 'queued',
      runAt,
      attempts: 0,
    },
  });
}

/**
 * Claim the next due queued job for this worker (SKIP LOCKED).
 * @param {string} lockedBy worker id
 * @returns {Promise<object|null>}
 */
export async function claimNextJob(lockedBy) {
  const rows = await prisma.$queryRaw`
    UPDATE "Job"
    SET
      status = 'running',
      "lockedAt" = now(),
      "lockedBy" = ${lockedBy},
      attempts = attempts + 1
    WHERE id = (
      SELECT id FROM "Job"
      WHERE status = 'queued' AND "runAt" <= now()
      ORDER BY "runAt"
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING *
  `;
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

/**
 * Claim the next due queued job of one kind. Used by the API process to run
 * Scout's background audit even when no separate worker process is deployed.
 * The same row lease and SKIP LOCKED guard apply, so a worker and API copy
 * cannot claim the same audit job.
 */
export async function claimNextJobByKind(kind, lockedBy) {
  if (!kind) throw new Error('job kind is required');
  const rows = await prisma.$queryRaw`
    UPDATE "Job"
    SET
      status = 'running',
      "lockedAt" = now(),
      "lockedBy" = ${lockedBy},
      attempts = attempts + 1
    WHERE id = (
      SELECT id FROM "Job"
      WHERE kind = ${kind} AND status = 'queued' AND "runAt" <= now()
      ORDER BY "runAt"
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING *
  `;
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

/**
 * Mark a running job done with an optional result payload.
 * Validates lease ownership (lockedBy and attempts generation) to prevent stolen leases.
 */
export async function completeJob(id, result = null, { lockedBy = null, attempts = null } = {}) {
  if (lockedBy !== null || attempts !== null) {
    const current = await prisma.job.findUnique({
      where: { id },
      select: { status: true, lockedBy: true, attempts: true },
    }).catch(() => null);
    if (!current) throw new Error(`Job ${id} not found`);
    if (current.status !== 'running') {
      throw new Error(`Job ${id} is not running (status: ${current.status})`);
    }
    if (lockedBy !== null && current.lockedBy !== lockedBy) {
      throw new Error(`Worker lost lease on job ${id} (claimed by ${current.lockedBy}, not ${lockedBy})`);
    }
    if (attempts !== null && current.attempts !== attempts) {
      throw new Error(`Job ${id} attempt generation mismatch (expected ${attempts}, got ${current.attempts})`);
    }
  }

  return prisma.job.update({
    where: { id },
    data: {
      status: 'done',
      result: result === undefined ? null : result,
      error: null,
      lockedAt: null,
      lockedBy: null,
    },
  });
}

/**
 * Mark a running job failed with retry backoff.
 * Validates lease ownership (lockedBy) to prevent stale updates.
 */
export async function failJob(id, error, attempts = 0, { lockedBy = null } = {}) {
  const message = error instanceof Error ? error.message : String(error || 'failed');
  const attemptCount = Number(attempts) || 0;

  if (lockedBy !== null) {
    const current = await prisma.job.findUnique({
      where: { id },
      select: { status: true, lockedBy: true },
    }).catch(() => null);
    if (current && (current.status !== 'running' || current.lockedBy !== lockedBy)) {
      throw new Error(`Worker lost lease on job ${id} (current lease: worker=${current.lockedBy}, status=${current.status})`);
    }
  }

  if (attemptCount < JOB_MAX_ATTEMPTS) {
    const delay = Math.min(
      JOB_RETRY_MAX_MS,
      JOB_RETRY_BASE_MS * 2 ** Math.max(0, attemptCount - 1)
    );
    return prisma.job.update({
      where: { id },
      data: {
        status: 'queued',
        error: message.slice(0, 4000),
        runAt: new Date(Date.now() + delay),
        lockedAt: null,
        lockedBy: null,
      },
    });
  }
  return prisma.job.update({
    where: { id },
    data: {
      status: 'failed',
      error: message.slice(0, 4000),
      lockedAt: null,
      lockedBy: null,
    },
  });
}

/** Queue depth by status, for worker health. */
export async function queueStats() {
  const rows = await prisma.job.groupBy({ by: ['status'], _count: { _all: true } });
  const stats = { queued: 0, running: 0, done: 0, failed: 0 };
  for (const row of rows || []) {
    if (row?.status in stats) stats[row.status] = row._count?._all ?? 0;
  }
  return stats;
}

/**
 * Re-queue jobs stuck in running longer than STUCK_MS (startup + periodic).
 * @returns {Promise<number>} count re-queued
 */
export async function requeueStuckJobs(olderThanMs = STUCK_MS) {
  const cutoff = new Date(Date.now() - olderThanMs);
  const result = await prisma.job.updateMany({
    where: {
      status: 'running',
      lockedAt: { lt: cutoff },
    },
    data: {
      status: 'queued',
      lockedAt: null,
      lockedBy: null,
    },
  });
  return result.count;
}

/**
 * Stub handler map — Phase 8 foundations only log; real work lands later.
 * @type {Record<string, (job: object) => Promise<object|null>>}
 */
export const jobHandlers = {
  async compile(job) {
    return { stub: true, kind: job.kind, note: 'compile handler not wired yet' };
  },
  async 'grade-attempt'(job) {
    const attemptId = job?.payload?.attemptId;
    if (!attemptId) throw new Error('grade-attempt requires payload.attemptId');
    const attempt = await prisma.reviewAttempt.findUnique({
      where: { id: attemptId },
      include: {
        problem: { select: { id: true, answer: true, answerCiphertext: true } },
      },
    });
    if (!attempt) return { skipped: 'attempt_not_found', attemptId };
    if (attempt.status === 'graded' && attempt.score !== null && attempt.score !== undefined) {
      return { skipped: 'already_graded', attemptId, score: attempt.score };
    }
    const answer = readEncrypted(attempt, 'answer', 'answerCiphertext', attempt.answer || '');
    const officialAnswer = readEncrypted(
      attempt.problem || {},
      'answer',
      'answerCiphertext',
      attempt.problem?.answer || ''
    );
    const grade = gradeAnswer({
      answer,
      officialAnswer,
      appealed: Boolean(attempt.appealedAt),
    });
    const updated = await prisma.reviewAttempt.update({
      where: { id: attemptId },
      data: {
        score: grade.score,
        summary: grade.summary,
        status: grade.status,
        gradedAt: new Date(),
      },
    });
    return { attemptId, score: updated.score, status: updated.status };
  },
  async embedding(job) {
    return { stub: true, kind: job.kind };
  },
  async 'notify-email'(job) {
    return { stub: true, kind: job.kind };
  },
  async 'scout-cleanup'(job) {
    const organizationId = job?.payload?.organizationId;
    if (!organizationId) throw new Error('scout-cleanup requires payload.organizationId');
    const result = await cleanupScoutConversations(prisma, { organizationId });
    return {
      organizationId,
      deleted: result.deleted,
      cutoff: result.cutoff.toISOString(),
    };
  },
  async [SCOUT_PROBLEM_AUDIT_JOB_KIND](job) {
    return processScoutProblemAuditJob(job?.payload || {}, { db: privilegedDb });
  },
  async 'elo-recompute'(job) {
    const organizationId = job?.payload?.organizationId;
    if (!organizationId) throw new Error('elo-recompute requires payload.organizationId');
    const problemId = job?.payload?.problemId || null;

    const problems = await prisma.problem.findMany({
      where: { organizationId, ...(problemId ? { id: problemId } : {}) },
      select: {
        id: true,
        authorId: true,
        difficulty: true,
        latex: true,
        latexCiphertext: true,
        answer: true,
        answerCiphertext: true,
        subtasks: true,
        createdAt: true,
        feedbacks: {
          select: {
            id: true,
            problemId: true,
            userId: true,
            answer: true,
            answerCiphertext: true,
            isEndorsement: true,
            ratings: true,
            timeSpent: true,
            hintsUsed: true,
            createdAt: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    const users = await prisma.user.findMany({
      where: { organizationMemberships: { some: { organizationId } } },
      select: { id: true },
    });

    const plainProblems = problems.map((problem) => ({
      ...problem,
      latex: readEncrypted(problem, 'latex', 'latexCiphertext', problem.latex || ''),
      answer: readEncrypted(problem, 'answer', 'answerCiphertext', problem.answer || ''),
      feedbacks: (problem.feedbacks || []).map((feedback) => ({
        ...feedback,
        answer: readEncrypted(feedback, 'answer', 'answerCiphertext', feedback.answer || ''),
      })),
    }));
    const feedbacks = plainProblems.flatMap((problem) => problem.feedbacks || []);
    const result = regradeAll({ problems: plainProblems, feedbacks, users });

    // Single-problem recompute recalibrates only that problem;
    // it MUST NOT overwrite global user rating rows with a 1-problem slice!
    if (problemId) {
      await prisma.$transaction(async (tx) => {
        for (const problem of result.problems) {
          await tx.problem.update({
            where: { id: problem.id },
            data: {
              eloRating: problem.eloRating,
              eloConfidence: problem.eloConfidence,
              eloAttempts: problem.eloAttempts,
              endorsements: problem.endorsements,
              solveCount: problem.solveCount,
              ratingAverages: problem.ratingAverages,
            },
          });
        }
      });
      return {
        organizationId,
        problemId,
        problems: result.problems.length,
        users: 0,
        skippedUsersReason: 'single_problem_recompute_preserves_user_history',
        counts: result.counts,
      };
    }

    // Full workspace recompute: identify users who belong solely to this workspace
    // to prevent cross-workspace rating clobbering for multi-org users.
    const allMemberships = prisma.organizationMembership?.findMany
      ? await prisma.organizationMembership.findMany({
          where: { userId: { in: result.users.map((u) => u.id) } },
          select: { userId: true, organizationId: true },
        })
      : result.users.map((u) => ({ userId: u.id, organizationId }));
    const userOrgs = new Map();
    for (const m of allMemberships) {
      if (!userOrgs.has(m.userId)) userOrgs.set(m.userId, new Set());
      userOrgs.get(m.userId).add(m.organizationId);
    }
    const safeUsersToUpdate = result.users.filter((u) => {
      const orgs = userOrgs.get(u.id);
      return orgs && orgs.size === 1 && orgs.has(organizationId);
    });

    await prisma.$transaction(async (tx) => {
      for (const problem of result.problems) {
        await tx.problem.update({
          where: { id: problem.id },
          data: {
            eloRating: problem.eloRating,
            eloConfidence: problem.eloConfidence,
            eloAttempts: problem.eloAttempts,
            endorsements: problem.endorsements,
            solveCount: problem.solveCount,
            ratingAverages: problem.ratingAverages,
          },
        });
      }
      for (const user of safeUsersToUpdate) {
        await tx.user.update({
          where: { id: user.id },
          data: {
            solverElo: user.solverElo,
            authorElo: user.authorElo,
            eloHistory: user.eloHistory,
          },
        });
      }
    });

    return {
      organizationId,
      problemId: null,
      problems: result.problems.length,
      usersUpdated: safeUsersToUpdate.length,
      usersSkippedMultiOrg: result.users.length - safeUsersToUpdate.length,
      counts: result.counts,
    };
  },
};

export async function enqueueScoutCleanup(
  organizationId,
  { db = privilegedDb, runAt = new Date() } = {}
) {
  if (!organizationId) {
    throw new Error('scout cleanup requires an organizationId');
  }
  if (!(await isScoutQueuedWorkAllowed(organizationId, db))) {
    return { enqueued: false, reason: SCOUT_QUEUED_WORK_DISABLED };
  }
  const existing = await db.job.findFirst({
    where: {
      kind: 'scout-cleanup',
      status: { in: ['queued', 'running'] },
      payload: { path: ['organizationId'], equals: organizationId },
    },
    select: { id: true },
  });
  if (existing) {
    return { enqueued: false, reason: 'already_queued', jobId: existing.id };
  }
  const job = await enqueueJob({
    kind: 'scout-cleanup',
    payload: { organizationId },
    runAt,
    db,
  });
  return { enqueued: true, jobId: job.id };
}

export async function enqueueGradeAttempt(
  attemptId,
  { db = privilegedDb, runAt = new Date() } = {}
) {
  if (!attemptId) {
    throw new Error('grade attempt requires an attemptId');
  }
  const existing = await db.job.findFirst({
    where: {
      kind: 'grade-attempt',
      status: { in: ['queued', 'running'] },
      payload: { path: ['attemptId'], equals: attemptId },
    },
    select: { id: true },
  }).catch(() => null);
  if (existing) {
    return { enqueued: false, reason: 'already_queued', jobId: existing.id };
  }
  const job = await enqueueJob({
    kind: 'grade-attempt',
    payload: { attemptId },
    runAt,
    db,
  });
  return { enqueued: true, jobId: job.id };
}

export async function enqueueEloRecompute(
  organizationId,
  { problemId = null, db = privilegedDb, runAt = new Date() } = {}
) {
  if (!organizationId) {
    throw new Error('elo recompute requires an organizationId');
  }
  const existing = await db.job.findFirst({
    where: {
      kind: 'elo-recompute',
      status: { in: ['queued', 'running'] },
      payload: { path: ['organizationId'], equals: organizationId },
    },
    select: { id: true },
  }).catch(() => null);
  if (existing) {
    return { enqueued: false, reason: 'already_queued', jobId: existing.id };
  }
  const job = await enqueueJob({
    kind: 'elo-recompute',
    payload: { organizationId, ...(problemId ? { problemId } : {}) },
    runAt,
    db,
  });
  return { enqueued: true, jobId: job.id };
}

export async function processJob(job) {
  // The owner kill switch is checked at execution time as well as at enqueue
  // time: a job queued before the switch was paused must not run afterward.
  if (job.kind === 'scout-cleanup') {
    const organizationId = job?.payload?.organizationId;
    if (!organizationId) {
      throw new Error('scout-cleanup requires payload.organizationId');
    }
    if (!(await isScoutQueuedWorkAllowed(organizationId))) {
      return { skipped: SCOUT_QUEUED_WORK_DISABLED, organizationId };
    }
  }
  const handler = jobHandlers[job.kind];
  if (!handler) {
    throw new Error(`no handler for kind: ${job.kind}`);
  }
  return handler(job);
}
