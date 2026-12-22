/**
 * Continuous Background ELO Recalibration Worker
 *
 * Ensures that upon deploying V2, every legacy problem and user without
 * calibrated ELO is gradually and continuously recalibrated in the background
 * without manual intervention or database CPU spikes.
 *
 * Trickle Strategy:
 * 1. Process small batches (5 problems, 2-3 users per tick) to prevent table locking.
 * 2. Uses non-blocking unref timers.
 * 3. Idempotent: once a problem or user has calibrated ELO with confidence,
 *    it is not reprocessed unless new solves/feedbacks arrive.
 */

import { calibrateProblemWithAi, calibratePersonWithAi } from './backfillEloEngine.js';
import { moveTowardElo } from './eloEngine.js';

let isTickRunning = false;

/**
 * Runs a single throttled recalibration tick.
 */
export async function runEloRecalibrationTick(prisma, { batchSize = 5 } = {}) {
  if (isTickRunning) return { skipped: true, reason: 'Tick already in progress' };
  isTickRunning = true;

  try {
    if (!prisma?.problem || !prisma?.user) {
      return { skipped: true, reason: 'Prisma client not ready' };
    }

    // 1. Find uncalibrated legacy problems:
    // Either eloConfidence is 0 or less than 0.1, or default 1500 with zero attempts
    const uncalibratedProblems = await prisma.problem.findMany({
      where: {
        OR: [
          { eloConfidence: { lte: 0.1 } },
          { eloAttempts: 0, eloConfidence: 0.0 },
        ],
      },
      include: {
        feedbacks: {
          orderBy: { createdAt: 'asc' },
          include: { user: { select: { id: true, solverElo: true, authorElo: true } } },
        },
        author: { select: { id: true, solverElo: true, authorElo: true } },
      },
      take: batchSize,
      orderBy: { createdAt: 'asc' },
    });

    let problemsUpdated = 0;
    if (uncalibratedProblems.length > 0) {
      for (const p of uncalibratedProblems) {
        const calibrated = calibrateProblemWithAi(p, {
          authorElo: p.author?.authorElo || 1500,
        });

        await prisma.problem.update({
          where: { id: p.id },
          data: {
            eloRating: moveTowardElo(p.eloRating, calibrated.eloRating),
            eloConfidence: calibrated.eloConfidence,
            eloAttempts: calibrated.eloAttempts,
          },
        });
        problemsUpdated++;
      }
      console.log(`[ELO Background Worker] Recalibrated ${problemsUpdated} legacy problem(s).`);
    }

    // 2. Find legacy users whose ratings have not yet been calibrated
    const legacyUsers = await prisma.user.findMany({
      where: {
        OR: [
          { solverElo: 1500, authorElo: 1500 },
        ],
      },
      include: {
        problems: {
          select: {
            id: true,
            displayId: true,
            latex: true,
            eloRating: true,
            feedbacks: { select: { id: true, isEndorsement: true } },
          },
        },
        feedbacks: {
          select: {
            id: true,
            resolved: true,
            isEndorsement: true,
            problem: { select: { id: true, eloRating: true } },
          },
        },
      },
      take: Math.max(2, Math.floor(batchSize / 2)),
    });

    let usersUpdated = 0;
    for (const u of legacyUsers) {
      // Calibrate user ratings based on their newly calibrated problems and feedback
      const calibratedPerson = calibratePersonWithAi(u, u.problems || []);

      await prisma.user.update({
        where: { id: u.id },
        data: {
          authorElo: calibratedPerson.authorElo,
          solverElo: calibratedPerson.solverElo,
          eloHistory: calibratedPerson.eloHistory,
        },
      });
      usersUpdated++;
    }

    if (usersUpdated > 0) {
      console.log(`[ELO Background Worker] Recalibrated ${usersUpdated} legacy user(s).`);
    }

    return {
      problemsUpdated,
      usersUpdated,
      hasMore: uncalibratedProblems.length === batchSize,
    };
  } catch (error) {
    console.warn('[ELO Background Worker] Tick encountered an error:', error?.message || error);
    return { error: error?.message };
  } finally {
    isTickRunning = false;
  }
}

/**
 * Starts the continuous ELO recalibration background worker.
 */
export function startContinuousEloRecalibrationWorker(prisma, {
  intervalMs = 30 * 1000,
  initialDelayMs = 15 * 1000,
  batchSize = 5,
} = {}) {
  let timer;

  const run = () => {
    runEloRecalibrationTick(prisma, { batchSize }).catch((err) => {
      console.warn('[ELO Background Worker] Run failure:', err?.message || err);
    });
  };

  const initial = setTimeout(run, initialDelayMs);
  if (typeof initial?.unref === 'function') initial.unref();

  timer = setInterval(run, intervalMs);
  if (typeof timer?.unref === 'function') timer.unref();

  console.log('[ELO Background Worker] Continuous legacy ELO recalibration worker initialized.');
  return { initial, timer };
}
