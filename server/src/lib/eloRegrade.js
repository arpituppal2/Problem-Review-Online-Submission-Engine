/**
 * Full ELO regrade: replays every problem creation and every review in time
 * order from a clean slate, using the same engine the live routes use.
 * Pure: takes plain rows, returns the new values. Running it twice on the same
 * data gives the same result.
 *
 * Grading an old review, in order of preference:
 *   1. Scout's stored verdict (ratings.scout.verdict)
 *   2. The reviewer's answer compared with the answer key
 *   3. Otherwise the review is ungraded: it still counts endorsements and
 *      creativity, but moves no rating (there is no evidence either way).
 */
import {
  calculateInitialProblemElo,
  calculateEloUpdate,
  authorEloFromProblems,
} from './eloEngine.js';

const VERDICTS = ['correct', 'partial', 'wrong'];
const DEFAULT_ELO = 1500;
const UNREVIEWED_CONFIDENCE = 0.65;

export const normalizeAnswer = (value) =>
  String(value || '').trim().toLowerCase().replace(/[$\s\\]+/g, '').replace(/[{}]/g, '');

export function gradeReview(feedback, problem) {
  const scoutVerdict = feedback.ratings?.scout?.verdict;
  if (VERDICTS.includes(scoutVerdict)) return scoutVerdict;
  const multipart = Array.isArray(problem.subtasks) && problem.subtasks.length > 0;
  const key = normalizeAnswer(problem.answer);
  const given = normalizeAnswer(feedback.answer);
  if (multipart || !key || !given) return null;
  return given === key ? 'correct' : 'wrong';
}

const time = (row) => new Date(row.createdAt).getTime();

/**
 * @param {{ problems: object[], feedbacks: object[], users: object[] }} data
 *   problems: { id, authorId, difficulty, latex, answer, subtasks, createdAt }
 *   feedbacks: { id, problemId, userId, answer, isEndorsement, ratings, timeSpent, hintsUsed, createdAt }
 *   users: { id }
 */
export function regradeAll({ problems = [], feedbacks = [], users = [] }) {
  const userState = new Map(users.map((u) => [u.id, { solverElo: DEFAULT_ELO, authorElo: DEFAULT_ELO, graded: 0, history: [] }]));
  const ensureUser = (id) => {
    if (!userState.has(id)) userState.set(id, { solverElo: DEFAULT_ELO, authorElo: DEFAULT_ELO, graded: 0, history: [] });
    return userState.get(id);
  };
  const problemById = new Map(problems.map((p) => [p.id, p]));
  const problemState = new Map();
  const authored = new Map();

  // Creations sort before reviews at the same instant.
  const events = [
    ...problems.map((p) => ({ kind: 0, at: time(p), row: p })),
    ...feedbacks.filter((f) => problemById.has(f.problemId)).map((f) => ({ kind: 1, at: time(f), row: f })),
  ].sort((a, b) => a.at - b.at || a.kind - b.kind || String(a.row.id).localeCompare(String(b.row.id)));

  const counts = { graded: 0, ungraded: 0, byVerdict: { correct: 0, partial: 0, wrong: 0 } };

  for (const { kind, row } of events) {
    if (kind === 0) {
      const author = ensureUser(row.authorId);
      const state = {
        id: row.id,
        difficulty: row.difficulty,
        eloRating: calculateInitialProblemElo({ difficulty: Number(row.difficulty) || 5, latex: row.latex, authorElo: author.authorElo }),
        eloConfidence: UNREVIEWED_CONFIDENCE,
        eloAttempts: 0,
        endorsements: 0,
        solveCount: 0,
        sums: { creativity: 0, difficulty: 0, quality: 0 },
        n: { creativity: 0, difficulty: 0, quality: 0 },
        ratingAverages: {},
      };
      problemState.set(row.id, state);
      if (!authored.has(row.authorId)) authored.set(row.authorId, []);
      authored.get(row.authorId).push(state);
      continue;
    }

    const problem = problemById.get(row.problemId);
    const p = problemState.get(row.problemId);
    const solver = ensureUser(row.userId);

    if (row.isEndorsement) p.endorsements += 1;
    else p.solveCount += 1;

    for (const k of ['creativity', 'difficulty', 'quality']) {
      const v = row.ratings?.[k];
      if (typeof v === 'number') {
        p.sums[k] += v;
        p.n[k] += 1;
        p.ratingAverages[k] = Math.round((p.sums[k] / p.n[k]) * 10) / 10;
      }
    }

    const verdict = gradeReview(row, problem);
    if (verdict) {
      solver.graded += 1;
      const r = calculateEloUpdate({
        solverElo: solver.solverElo,
        problemElo: p.eloRating,
        solverSolveCount: solver.graded,
        problemAttempts: p.eloAttempts,
        verdict,
        hintsUsed: Number(row.hintsUsed) || 0,
        timeSpent: row.timeSpent,
      });
      solver.solverElo = r.newSolverElo;
      solver.history.push({ timestamp: new Date(row.createdAt).toISOString(), problemId: row.problemId, newElo: r.newSolverElo });
      p.eloRating = r.newProblemElo;
      p.eloConfidence = r.newConfidence;
      p.eloAttempts = r.nextProblemAttempts;
      counts.graded += 1;
      counts.byVerdict[verdict] += 1;
    } else {
      counts.ungraded += 1;
    }

    ensureUser(problem.authorId).authorElo = authorEloFromProblems(authored.get(problem.authorId));
  }

  return {
    problems: [...problemState.values()].map(({ id, eloRating, eloConfidence, eloAttempts, endorsements, solveCount, ratingAverages }) => ({
      id, eloRating, eloConfidence, eloAttempts, endorsements, solveCount, ratingAverages,
    })),
    users: [...userState.entries()].map(([id, s]) => ({ id, solverElo: s.solverElo, authorElo: s.authorElo, eloHistory: s.history.slice(-50) })),
    counts,
  };
}
