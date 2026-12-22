/**
 * Platform-wide Elo reset.
 *
 * One job: put every rating back on the evidence that exists. Problem Elo,
 * solver Elo and author Elo are rebuilt by replaying every problem creation
 * and every review in time order from a clean slate, on the same engine the
 * live routes use (eloRegrade.regradeAll). Nothing is blanked, nothing is
 * sampled, and no model is called — the 40 RPM calibration queue is untouched,
 * so a reset costs no budget, and two runs over the same data give the same
 * numbers.
 *
 * The author pass is why this is not just a job enqueue. The live replay only
 * refreshes an author when a review lands on one of their problems, so an
 * author whose work has never been reviewed would sit at the 1500 default
 * after a reset. Here every author with problems is rated from those problems
 * — endorsements, the reviewers' creativity and quality averages, and the
 * calibration gap of the graded ones — whether or not a review ever arrived.
 */
import { privilegedDb } from './db.js';
import { readEncrypted } from './security.js';
import { regradeAll } from './eloRegrade.js';
import { authorEloFromProblems } from './eloEngine.js';

const HISTORY_CAP = 200;
const BATCH_SIZE = 50;
export const RESET_REASON = 'Owner reset — full replay';

const problemSelect = {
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
};

/** Reads the rows the replay grades on, decrypting the fields it needs. */
export async function loadEloEvidence(db) {
  const problems = await db.problem.findMany({
    select: problemSelect,
    orderBy: { createdAt: 'asc' },
  });
  const users = await db.user.findMany({ select: { id: true, eloHistory: true } });

  const plain = problems.map((problem) => ({
    ...problem,
    latex: readEncrypted(problem, 'latex', 'latexCiphertext', problem.latex || ''),
    answer: readEncrypted(problem, 'answer', 'answerCiphertext', problem.answer || ''),
    feedbacks: (problem.feedbacks || []).map((feedback) => ({
      ...feedback,
      answer: readEncrypted(feedback, 'answer', 'answerCiphertext', feedback.answer || ''),
    })),
  }));

  return {
    problems: plain,
    feedbacks: plain.flatMap((problem) => problem.feedbacks || []),
    users,
  };
}

/**
 * Computes the reset without writing anything: the numbers the live engine
 * would reach if every review were replayed from the beginning. Pure — the
 * same evidence always produces the same plan.
 */
export function planEloReset({ problems = [], feedbacks = [], users = [] } = {}) {
  const replayed = regradeAll({ problems, feedbacks, users });

  const byId = new Map(problems.map((problem) => [problem.id, problem]));
  const authoredByUser = new Map();
  const planned = replayed.problems.map((row) => {
    const source = byId.get(row.id) || {};
    const full = { ...row, difficulty: source.difficulty, authorId: source.authorId };
    if (source.authorId) {
      if (!authoredByUser.has(source.authorId)) authoredByUser.set(source.authorId, []);
      authoredByUser.get(source.authorId).push(full);
    }
    return full;
  });

  const people = replayed.users.map((user) => {
    const authored = authoredByUser.get(user.id);
    return {
      ...user,
      authorElo: authored?.length ? authorEloFromProblems(authored) : user.authorElo,
      problemsAuthored: authored?.length || 0,
    };
  });

  return { problems: planned, users: people, counts: replayed.counts };
}

/** Batched writes, so a large bank never rides on one long transaction. */
async function writeEloPlan(db, problems, users) {
  for (let i = 0; i < problems.length; i += BATCH_SIZE) {
    const chunk = problems.slice(i, i + BATCH_SIZE);
    await db.$transaction(async (tx) => {
      for (const problem of chunk) {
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
  }

  for (let i = 0; i < users.length; i += BATCH_SIZE) {
    const chunk = users.slice(i, i + BATCH_SIZE);
    await db.$transaction(async (tx) => {
      for (const user of chunk) {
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
  }
}

/**
 * Rebuilds every problem and every person from the stored evidence.
 * `dryRun` plans the whole thing and writes nothing, so the owner can see the
 * shape of a reset before committing to it.
 */
export async function resetAllElo({ db = privilegedDb, dryRun = false } = {}) {
  if (!db?.problem?.findMany || !db?.user?.findMany) {
    throw new Error('resetAllElo needs a privileged database handle');
  }

  const startedAt = Date.now();
  const evidence = await loadEloEvidence(db);
  const plan = planEloReset(evidence);

  // Ratings are appended to, never overwritten: the history keeps the reset
  // as one dated entry rather than erasing what came before it.
  const previousHistory = new Map(
    evidence.users.map((user) => [user.id, Array.isArray(user.eloHistory) ? user.eloHistory : []])
  );
  const stamp = new Date().toISOString();
  const people = plan.users.map((user) => ({
    id: user.id,
    solverElo: user.solverElo,
    authorElo: user.authorElo,
    eloHistory: [
      ...(previousHistory.get(user.id) || []).slice(-(HISTORY_CAP - 1)),
      {
        timestamp: stamp,
        solverElo: user.solverElo,
        authorElo: user.authorElo,
        combinedElo: Math.round((user.solverElo + user.authorElo) / 2),
        reason: RESET_REASON,
      },
    ],
  }));

  if (!dryRun) {
    await writeEloPlan(db, plan.problems, people);
  }

  return {
    dryRun,
    problems: plan.problems.length,
    people: plan.users.length,
    usersUpdated: dryRun ? 0 : people.length,
    authorsRated: plan.users.filter((user) => user.problemsAuthored > 0).length,
    peopleWithoutEvidence: plan.users.filter(
      (user) => user.problemsAuthored === 0 && user.solverElo === 1500
    ).length,
    graded: plan.counts.graded,
    ungraded: plan.counts.ungraded,
    byVerdict: plan.counts.byVerdict,
    durationMs: Date.now() - startedAt,
  };
}
