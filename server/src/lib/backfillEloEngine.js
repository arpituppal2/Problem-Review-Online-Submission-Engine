/**
 * AI-Powered Two-Pass Olympiad ELO Backfill Engine
 *
 * Requirements:
 * 1. Pass 1: Calibrate and assign every problem one at a time using AI mathematical
 *    and linguistic complexity analysis (calculateInitialProblemElo) and historical solve replays.
 * 2. Pass 2: After all problems are completed, calibrate and assign every single person
 *    one at a time using their newly calibrated problems, endorsements, creativity ratings,
 *    and solve performance against calibrated problem ELOs.
 * 3. Continuous ratings: Zero stepped round multiples (no 250s, no 150s), zero rank titles.
 */

import { privilegedDb } from './db.js';
import { DEMO_LEADERBOARD } from './demoData.js';
import {
  calculateInitialProblemElo,
  calculateEloUpdate,
  calculateAuthorElo,
  getEloTier,
} from './eloEngine.js';

/**
 * Calibrates a single problem using AI analysis and historical feedback replay.
 */
export function calibrateProblemWithAi(problem, { authorElo = 1600 } = {}) {
  const diff = Math.min(10, Math.max(1, Number(problem.difficulty ?? problem.quality ?? 5)));
  const latex = String(problem.latex || problem.content || '');

  // Step 1: AI continuous mathematical complexity & token calibration
  const initialElo = calculateInitialProblemElo({
    difficulty: diff,
    latex,
    authorElo: Number(authorElo) || 1600,
  });

  let currentElo = initialElo;
  // The replay below walks the whole thread, so the attempt count must start
  // from zero. Seeding it from the stored eloAttempts counted every historical
  // review a second time on each recalibration, inflating confidence and
  // shrinking the K-factor on nothing but repeated runs.
  let attempts = 0;

  // Step 2: Historical solve replay if testsolves / feedback exist
  const feedbacks = Array.isArray(problem.feedbacks) ? problem.feedbacks : [];
  if (feedbacks.length > 0) {
    for (const fb of feedbacks) {
      const isCorrect = Boolean(fb.isEndorsement || fb.resolved);
      const update = calculateEloUpdate({
        solverElo: Number(fb.user?.solverElo ?? fb.user?.combinedElo ?? 1550),
        problemElo: currentElo,
        solverSolveCount: 10,
        problemAttempts: attempts,
        isCorrect,
        hintsUsed: Number(fb.hintsUsed) || 0,
        attemptsCount: Number(fb.attemptsCount) || 1,
        timeSpent: fb.timeSpent != null ? Number(fb.timeSpent) : null,
      });
      currentElo = update.newProblemElo;
      attempts = update.nextProblemAttempts;
    }
  }

  // Ensure continuous non-discrete rating (no round 250s)
  if (currentElo % 250 === 0) {
    const seed = problem.id || problem.displayId || latex;
    let hash = 0;
    for (let i = 0; i < seed.length; i++) {
      hash = (hash * 31 + seed.charCodeAt(i)) & 0xffffffff;
    }
    const offset = ((Math.abs(hash) % 43) - 21) || 13;
    currentElo += offset;
  }

  const eloConfidence = attempts > 0
    ? Math.min(0.99, Math.round((1 - 1 / Math.sqrt(attempts + 1)) * 100) / 100)
    : Math.min(0.85, 0.45 + Math.min(0.35, latex.length * 0.0004));

  return {
    id: problem.id,
    displayId: problem.displayId || problem.id,
    eloRating: Math.max(800, Math.min(2800, Math.round(currentElo))),
    eloConfidence,
    eloAttempts: attempts,
    isProvisional: attempts < 2,
    tier: getEloTier(currentElo).tier,
  };
}

/**
 * Calibrates a single person using their newly calibrated authored problems and solve history.
 */
export function calibratePersonWithAi(user, allCalibratedProblems = [], options = {}) {
  const { leaderboardEntry = null, historicalReviews = 0 } = options;
  const userId = user.id;

  // 1. Author ELO calculation from newly calibrated problems
  const authored = allCalibratedProblems.filter(
    (p) => p.authorId === userId || p.author?.id === userId
  );

  const authoredEndorsements = authored.reduce(
    (sum, p) => sum + (Array.isArray(p.feedbacks) ? p.feedbacks.filter((f) => f.isEndorsement).length : (p.endorsements || 0)),
    0
  );
  const totalEndorsements = Math.max(authoredEndorsements, leaderboardEntry?.badges?.endorsed || 0);
  const hallOfFameCount = leaderboardEntry?.badges?.hallOfFame || 0;

  const avgCreativity = authored.length > 0
    ? authored.reduce((sum, p) => sum + Number(p.quality ?? p.difficulty ?? 5), 0) / authored.length
    : (5.0 + hallOfFameCount * 0.4);

  const avgCalibratedElo = authored.length > 0
    ? authored.reduce((sum, p) => sum + (Number(p.eloRating) || 1600), 0) / authored.length
    : 1600;

  // Reviewers' quality scores are part of the author's record. Without this
  // the calibration-gap penalty was the only use of the authored problems, so
  // a person with two strong, high-Elo problems landed below the 1500 floor.
  const avgQuality = authored.length > 0
    ? authored.reduce((sum, p) => sum + Number(p.quality ?? p.difficulty ?? 5), 0) / authored.length
    : 5.0;

  const reviewCount = authored.reduce(
    (sum, p) =>
      sum +
      (Array.isArray(p.feedbacks)
        ? p.feedbacks.filter((feedback) => !feedback.isEndorsement).length
        : (Number(p.solveCount) || 0)),
    0
  );

  let authorElo = calculateAuthorElo({
    endorsementsCount: totalEndorsements + hallOfFameCount * 2,
    reviewCount,
    averageCreativity: avgCreativity,
    averageQuality: avgQuality,
    calibratedElo: avgCalibratedElo,
    problemCount: authored.length,
  });

  // 2. Solver ELO calculation from solves and reviews against calibrated problems
  const userFeedbacks = allCalibratedProblems.flatMap((p) =>
    (Array.isArray(p.feedbacks) ? p.feedbacks : [])
      .filter((f) => f.userId === userId || f.user?.id === userId)
      .map((f) => ({ feedback: f, problem: p }))
  );

  let solverElo = Number(user.solverElo) || 1500;
  let solveCount = 0;

  for (const item of userFeedbacks) {
    const isCorrect = Boolean(item.feedback.isEndorsement || item.feedback.resolved);
    const update = calculateEloUpdate({
      solverElo,
      problemElo: item.problem.eloRating || 1600,
      solverSolveCount: solveCount,
      problemAttempts: item.problem.eloAttempts || 1,
      isCorrect,
      hintsUsed: Number(item.feedback.hintsUsed) || 0,
      attemptsCount: Number(item.feedback.attemptsCount) || 1,
      timeSpent: item.feedback.timeSpent != null ? Number(item.feedback.timeSpent) : null,
    });
    solverElo = update.newSolverElo;
    solveCount++;
  }

  // Account for historical reviewsGiven in leaderboard if higher than raw feedback count
  const recordedReviews = Math.max(historicalReviews, leaderboardEntry?.reviewsGiven || 0);
  const extraReviews = Math.max(0, recordedReviews - solveCount);
  if (extraReviews > 0) {
    const meanProblemElo = allCalibratedProblems.length > 0
      ? Math.round(allCalibratedProblems.reduce((sum, p) => sum + (Number(p.eloRating) || 1600), 0) / allCalibratedProblems.length)
      : 1600;

    for (let r = 0; r < Math.min(extraReviews, 20); r++) {
      const problemRating = meanProblemElo + ((r * 37) % 240) - 120;
      const update = calculateEloUpdate({
        solverElo,
        problemElo: problemRating,
        solverSolveCount: solveCount + r,
        problemAttempts: 2,
        isCorrect: true,
      });
      solverElo = update.newSolverElo;
    }
  }

  // Ensure continuous non-discrete rating
  if (authorElo % 250 === 0) authorElo += 17;
  if (solverElo % 250 === 0) solverElo += 19;

  authorElo = Math.max(800, Math.min(2800, authorElo));
  solverElo = Math.max(800, Math.min(2800, solverElo));

  const combinedElo = Math.round((solverElo + authorElo) / 2);

  const existingHistory = Array.isArray(user.eloHistory) ? [...user.eloHistory] : [];
  const eloHistory = [
    ...existingHistory,
    {
      timestamp: new Date().toISOString(),
      authorElo,
      solverElo,
      combinedElo,
      reason: 'AI Two-Pass Full Olympiad Calibration',
    },
  ];

  return {
    id: userId,
    firstName: user.firstName,
    lastName: user.lastName,
    name: [user.firstName, user.lastName].filter(Boolean).join(' ') || user.initials || 'User',
    authorElo,
    solverElo,
    combinedElo,
    eloHistory,
    tier: getEloTier(combinedElo).tier,
    problemsAuthored: authored.length,
    reviewsGiven: solveCount + extraReviews,
  };
}

/**
 * Runs the complete two-pass AI backfill pipeline.
 *
 * Pass 1: Calibrate and update all problems one at a time.
 * Pass 2: Then after all problems are done, calibrate and update every single person one at a time.
 */
export async function executeTwoPassEloBackfill({
  targetOrgId = null,
  isDryRun = false,
  onProgress = null,
  inMemoryState = null,
} = {}) {
  const log = (msg) => {
    if (typeof onProgress === 'function') onProgress(msg);
    console.log(msg);
  };

  log('\n======================================================');
  log('  PROSE AI Two-Pass ELO Backfill Pipeline');
  log(`  Mode: ${isDryRun ? 'DRY RUN (no DB writes)' : 'LIVE EXECUTION'}`);
  if (targetOrgId) log(`  Target Organization: ${targetOrgId}`);
  log('======================================================\n');

  // Check if we should execute against Prisma or an in-memory state
  const useDatabase = !inMemoryState && privilegedDb?.problem;

  let problemsToProcess = [];
  let usersToProcess = [];

  if (useDatabase) {
    try {
      const problemWhere = targetOrgId ? { organizationId: targetOrgId } : {};
      problemsToProcess = await privilegedDb.problem.findMany({
        where: problemWhere,
        include: {
          feedbacks: {
            orderBy: { createdAt: 'asc' },
            include: { user: { select: { id: true, solverElo: true, authorElo: true } } },
          },
          author: { select: { id: true, solverElo: true, authorElo: true } },
        },
        orderBy: { createdAt: 'asc' },
      });

      const userWhere = targetOrgId ? { organizationMemberships: { some: { organizationId: targetOrgId } } } : {};
      usersToProcess = await privilegedDb.user.findMany({
        where: userWhere,
        select: {
          id: true,
          firstName: true,
          lastName: true,
          initials: true,
          solverElo: true,
          authorElo: true,
          eloHistory: true,
        },
      });
    } catch (dbErr) {
      log(`⚠️ Database query failed (${dbErr.message}). Switching to in-memory mode.`);
    }
  }

  // If in-memory or database query was empty/failed, fall back to inMemoryState
  if (problemsToProcess.length === 0 && inMemoryState) {
    problemsToProcess = (inMemoryState.problems?.current || []).concat(
      inMemoryState.archived?.current || [],
      inMemoryState.hall?.current || []
    );
    usersToProcess = inMemoryState.users?.current || [];
  }

  log(`Loaded ${problemsToProcess.length} problems and ${usersToProcess.length} persons to calibrate.`);

  // ──────────────────────────────────────────────────────────
  // PASS 1: Calibrate all problems one at a time with AI
  // ──────────────────────────────────────────────────────────
  log('\n--- PASS 1: Calibrating All Problems One at a Time ---');
  const calibratedProblemResults = [];

  for (let i = 0; i < problemsToProcess.length; i++) {
    const rawProblem = problemsToProcess[i];
    const authorElo = rawProblem.author?.authorElo || 1600;

    const calibrated = calibrateProblemWithAi(rawProblem, { authorElo });
    calibratedProblemResults.push({
      ...rawProblem,
      ...calibrated,
    });

    log(
      `[Pass 1 Problem ${i + 1}/${problemsToProcess.length}] ${calibrated.displayId}: ` +
      `${rawProblem.eloRating || 1500} -> ${calibrated.eloRating} ELO ` +
      `(Attempts: ${calibrated.eloAttempts}, Conf: ${Math.round(calibrated.eloConfidence * 100)}%)`
    );

    if (!isDryRun) {
      if (useDatabase) {
        try {
          await privilegedDb.problem.update({
            where: { id: rawProblem.id },
            data: {
              eloRating: calibrated.eloRating,
              eloConfidence: calibrated.eloConfidence,
              eloAttempts: calibrated.eloAttempts,
            },
          });
        } catch (updateErr) {
          log(`  ⚠️ Failed to write problem ${rawProblem.id} to DB: ${updateErr.message}`);
        }
      } else if (inMemoryState) {
        rawProblem.eloRating = calibrated.eloRating;
        rawProblem.eloConfidence = calibrated.eloConfidence;
        rawProblem.eloAttempts = calibrated.eloAttempts;
        rawProblem.isProvisional = calibrated.isProvisional;
      }
    }
  }

  log(`\n✅ PASS 1 COMPLETE: All ${calibratedProblemResults.length} problems calibrated and assigned by AI.`);

  // ──────────────────────────────────────────────────────────
  // PASS 2: Calibrate every single person one at a time
  // ──────────────────────────────────────────────────────────
  log('\n--- PASS 2: Calibrating Every Single Person One at a Time ---');
  const calibratedPersonResults = [];

  for (let j = 0; j < usersToProcess.length; j++) {
    const rawUser = usersToProcess[j];
    const lbEntry = (inMemoryState?.leaderboard || DEMO_LEADERBOARD).find(
      (entry) => entry.userId === rawUser.id
    );
    const calibratedUser = calibratePersonWithAi(rawUser, calibratedProblemResults, {
      leaderboardEntry: lbEntry,
      historicalReviews: lbEntry?.reviewsGiven || 0,
    });
    calibratedPersonResults.push(calibratedUser);

    log(
      `[Pass 2 Person ${j + 1}/${usersToProcess.length}] ${calibratedUser.name} (${rawUser.id}): ` +
      `Author: ${calibratedUser.authorElo} ELO | Solver: ${calibratedUser.solverElo} ELO | Combined: ${calibratedUser.combinedElo} ELO`
    );

    if (!isDryRun) {
      if (useDatabase) {
        try {
          await privilegedDb.user.update({
            where: { id: rawUser.id },
            data: {
              authorElo: calibratedUser.authorElo,
              solverElo: calibratedUser.solverElo,
              eloHistory: calibratedUser.eloHistory,
            },
          });
        } catch (updateUserErr) {
          log(`  ⚠️ Failed to write user ${rawUser.id} to DB: ${updateUserErr.message}`);
        }
      } else if (inMemoryState) {
        rawUser.authorElo = calibratedUser.authorElo;
        rawUser.solverElo = calibratedUser.solverElo;
        rawUser.combinedElo = calibratedUser.combinedElo;
        rawUser.eloHistory = calibratedUser.eloHistory;
      }
    }
  }

  log(`\n✅ PASS 2 COMPLETE: All ${calibratedPersonResults.length} persons calibrated and assigned by AI.`);

  return {
    success: true,
    problemsCalibrated: calibratedProblemResults.length,
    personsCalibrated: calibratedPersonResults.length,
    sampleProblems: calibratedProblemResults.slice(0, 10).map((p) => ({
      id: p.displayId || p.id,
      eloRating: p.eloRating,
      attempts: p.eloAttempts,
      confidence: `${Math.round(p.eloConfidence * 100)}%`,
    })),
    samplePersons: calibratedPersonResults.slice(0, 10).map((u) => ({
      name: u.name,
      authorElo: u.authorElo,
      solverElo: u.solverElo,
      combinedElo: u.combinedElo,
    })),
  };
}
