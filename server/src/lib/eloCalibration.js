/**
 * Server-side problem calibration.
 *
 * One job owns the calibrated difficulty of a problem:
 *
 *   primary  — Nemotron reads the statement, solution, answer, tags, the
 *              author's 1–10 prior, the author's Elo and the reviewer evidence,
 *              then returns a bounded estimate.
 *   fallback — the deterministic engine, with the same evidence replayed. It
 *              runs whenever the model is missing, slow, or returns something
 *              unusable.
 *
 * Nothing here is reachable from the browser. The only public surface is the
 * number stored on the problem, so there is no request body to forge and no
 * "recalibrate" button that can spend the workspace's model budget.
 *
 * The model as a whole is capped at 40 requests per minute for all users, so
 * every call goes through one in-process queue, is deduplicated per problem,
 * and is skipped when the calibration inputs have not changed.
 */

import crypto from 'node:crypto';
import prisma from './db.js';
import { callNvidiaNim } from './nvidiaNimClient.js';
import { calibrateProblemWithAi } from './backfillEloEngine.js';
import { moveTowardElo } from './eloEngine.js';
import { readEncrypted } from './security.js';

export const ELO_MIN = 800;
export const ELO_MAX = 2800;
export const GLOBAL_RPM = 40;
const MIN_INTERVAL_MS = Math.ceil(60_000 / GLOBAL_RPM);

const clampElo = (value, fallback) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(ELO_MIN, Math.min(ELO_MAX, Math.round(n)));
};

const clampConfidence = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0.5;
  return Math.max(0.05, Math.min(0.95, Math.round(n * 100) / 100));
};

/* The inputs that can change an estimate. A review that leaves the numbers
   untouched does not deserve a second model call. */
export function calibrationFingerprint(problem = {}) {
  const parts = [
    problem.id || '',
    problem.updatedAt ? String(problem.updatedAt) : '',
    problem.difficulty ?? '',
    problem.eloAttempts ?? '',
    problem.endorsements ?? '',
    problem.solveCount ?? '',
    String(problem.latex || '').length,
    String(problem.solution || '').length,
    Array.isArray(problem.feedbacks) ? problem.feedbacks.length : 0,
    JSON.stringify(problem.ratingAverages || {}),
  ];
  return crypto.createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 24);
}

/* Models occasionally wrap JSON in a fence or add a sentence before it. Accept
   a fenced block or the outermost object, nothing looser. */
export function extractJsonObject(raw = '') {
  const text = String(raw || '').trim();
  if (!text) return null;
  try {
    const direct = JSON.parse(text);
    return direct && typeof direct === 'object' ? direct : null;
  } catch {
    // fall through
  }
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced?.[1]) {
    try {
      const parsed = JSON.parse(fenced[1].trim());
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      // fall through
    }
  }
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first !== -1 && last > first) {
    try {
      const parsed = JSON.parse(text.slice(first, last + 1));
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      // fall through
    }
  }
  return null;
}

/**
 * Validate what the model said. A response without a usable number is not a
 * calibration — it must fall through to the deterministic floor, not be
 * rounded into one.
 */
export function parseCalibration(raw, fallbackElo = 1500) {
  const parsed = typeof raw === 'string' ? extractJsonObject(raw) : raw;
  if (!parsed || typeof parsed !== 'object') return null;
  const numeric = Number(parsed.calibratedElo ?? parsed.elo ?? parsed.rating);
  if (!Number.isFinite(numeric)) return null;
  return {
    calibratedElo: clampElo(numeric, clampElo(fallbackElo, 1500)),
    confidence: clampConfidence(parsed.confidence),
    anchor: typeof parsed.benchmarkAnchor === 'string' ? parsed.benchmarkAnchor.slice(0, 120) : '',
    reasoning: typeof parsed.reasoning === 'string' ? parsed.reasoning.slice(0, 400) : '',
  };
}

const reviewEvidence = (problem = {}) => {
  const feedbacks = Array.isArray(problem.feedbacks) ? problem.feedbacks : [];
  const ratings = { creativity: [], quality: [], difficulty: [] };
  let solved = 0;
  let partial = 0;
  let missed = 0;

  feedbacks.forEach((fb) => {
    const row = fb?.ratings && typeof fb.ratings === 'object' ? fb.ratings : {};
    for (const key of Object.keys(ratings)) {
      if (Number.isFinite(Number(row[key]))) ratings[key].push(Number(row[key]));
    }
    const verdict = row?.scout?.verdict;
    if (verdict === 'correct' || fb?.isEndorsement) solved += 1;
    else if (verdict === 'partial') partial += 1;
    else missed += 1;
  });

  const mean = (list) =>
    list.length ? Math.round((list.reduce((a, b) => a + b, 0) / list.length) * 10) / 10 : null;

  return {
    reviews: feedbacks.length,
    solved,
    partial,
    missed,
    averages: {
      creativity: mean(ratings.creativity),
      quality: mean(ratings.quality),
      perceivedDifficulty: mean(ratings.difficulty),
    },
  };
};

/**
 * One fixed structured request. The prompt is not user-facing and accepts no
 * free-form instruction, so a reviewer cannot steer the estimate by typing a
 * message into a field.
 */
export function buildCalibrationMessages(problem = {}, { authorElo = 1500, priorElo = 1600 } = {}) {
  const system = [
    'You calibrate the difficulty of math competition problems.',
    'Return one JSON object and nothing else.',
    'calibratedElo is an integer on the 800-2800 scale:',
    '800-1000 elementary and AMC 8 early; 1000-1250 AMC 8 late and AMC 10 early;',
    '1250-1500 AMC 10/12 core; 1500-1750 AMC 12 hard and AIME 1-5;',
    '1750-2000 AIME 6-12; 2000-2250 USAMO 1-3 and olympiad shortlist easy;',
    '2250-2500 USAMO 4-6 and IMO 1-2; 2500-2800 IMO 3-6 and the hardest shortlist.',
    'Use the whole range. Do not default to 2800: reserve it for a genuine IMO 3-6.',
    'Most competition problems belong between 1000 and 2000, and an easy item must be allowed below 1000.',
    'The author 1-10 prior is weak context. Author Elo is not evidence of this problem\'s difficulty and must not raise the estimate.',
    'Reviewer evidence outranks both; weigh the deterministic prior only as a sanity check.',
    'Do not reward length or notation for its own sake.',
    'Schema: {"calibratedElo":number,"confidence":number,"benchmarkAnchor":string,"reasoning":string}',
  ].join(' ');

  const user = [
    `<statement>${String(problem.latex || '').slice(0, 4000)}</statement>`,
    `<solution>${String(problem.solution || '').slice(0, 4000)}</solution>`,
    `<answer>${String(problem.answer || '').slice(0, 500)}</answer>`,
    `<tags>${JSON.stringify(problem.topics || [])}</tags>`,
    `<author_difficulty_1_to_10>${Number(problem.difficulty) || 5}</author_difficulty_1_to_10>`,
    `<author_elo>${Number(authorElo) || 1500}</author_elo>`,
    `<deterministic_prior>${clampElo(priorElo, 1600)}</deterministic_prior>`,
    `<review_evidence>${JSON.stringify(reviewEvidence(problem))}</review_evidence>`,
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/**
 * Model-led, prior-anchored. `caller` and `fallback` are injectable so the
 * policy can be tested without a network or a database.
 */
export async function calibrateProblem(problem = {}, { caller = callNvidiaNim, fallback = calibrateProblemWithAi, authorElo = 1500 } = {}) {
  const deterministic = fallback(problem, { authorElo });

  let ai;
  try {
    const response = await caller({
      messages: buildCalibrationMessages(problem, {
        authorElo,
        priorElo: deterministic.eloRating,
      }),
      maxTokens: 420,
      temperature: 0.2,
    });
    ai = parseCalibration(response?.content, deterministic.eloRating);
  } catch {
    ai = null;
  }

  if (!ai) {
    return {
      ...deterministic,
      source: 'deterministic',
      anchor: '',
      reasoning: 'Model unavailable; deterministic engine used.',
    };
  }

  return {
    ...deterministic,
    // The model may identify a hard idea the statement's surface hides, but it
    // may not detach completely from the statement-based prior. A 70/30 anchor
    // keeps several hard items from all collapsing onto 2800 while preserving
    // the model's judgement.
    eloRating: clampElo(ai.calibratedElo * 0.7 + deterministic.eloRating * 0.3, deterministic.eloRating),
    // The deterministic pass already knows how much evidence exists; the model
    // may lower confidence but not invent it.
    eloConfidence: Math.min(clampConfidence(ai.confidence), Math.max(0.45, deterministic.eloConfidence)),
    source: 'ai',
    anchor: ai.anchor,
    reasoning: ai.reasoning,
  };
}

/* ── Queue ─────────────────────────────────────────────────────────────
   One process-wide chain, so two reviews cannot burst past the global model
   budget. Deduplicated by problem: a burst of reviews on one problem produces
   one calibration, not one per review. */

let lastModelCallAt = 0;
let chain = Promise.resolve();
const pending = new Map();
const lastFingerprint = new Map();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function resetCalibrationQueueForTests() {
  lastModelCallAt = 0;
  chain = Promise.resolve();
  pending.clear();
  lastFingerprint.clear();
}

/**
 * Load, calibrate and persist one problem. This is the only writer.
 */
export async function calibrateProblemById(problemId, { db = prisma, organizationId = null } = {}) {
  if (!problemId) return { skipped: true, reason: 'missing_problem' };

  const problem = await db.problem.findFirst({
    where: { id: problemId, ...(organizationId ? { organizationId } : {}) },
    include: {
      author: { select: { id: true, solverElo: true, authorElo: true } },
      feedbacks: {
        select: {
          isEndorsement: true,
          ratings: true,
          timeSpent: true,
          attemptsCount: true,
          hintsUsed: true,
          user: { select: { solverElo: true } },
        },
      },
    },
  });
  if (!problem) return { skipped: true, reason: 'not_found' };

  const plain = {
    ...problem,
    latex: readEncrypted(problem, 'latex', 'latexCiphertext', ''),
    solution: readEncrypted(problem, 'solution', 'solutionCiphertext', ''),
    answer: readEncrypted(problem, 'answer', 'answerCiphertext', ''),
  };

  const fingerprint = calibrationFingerprint(plain);
  if (lastFingerprint.get(problemId) === fingerprint) {
    return { skipped: true, reason: 'unchanged' };
  }

  const wait = Math.max(0, MIN_INTERVAL_MS - (Date.now() - lastModelCallAt));
  if (wait > 0) await sleep(wait);
  lastModelCallAt = Date.now();

  const result = await calibrateProblem(plain, {
    authorElo: Number(problem.author?.authorElo) || 1500,
  });

  // The estimate is a target, not a replacement. A review may only nudge the
  // stored rating one bounded step toward it; see moveTowardElo.
  const eloRating = moveTowardElo(problem.eloRating, result.eloRating);

  await db.problem.update({
    where: { id: problemId },
    data: {
      eloRating,
      eloConfidence: result.eloConfidence,
      eloAttempts: result.eloAttempts,
    },
  });

  lastFingerprint.set(problemId, fingerprint);
  return { ...result, eloRating };
}

export function enqueueProblemCalibration(problemId, options = {}) {
  if (!problemId) return Promise.resolve({ skipped: true, reason: 'missing_problem' });
  if (pending.has(problemId)) return pending.get(problemId);

  const run = chain
    .then(() => calibrateProblemById(problemId, options))
    .finally(() => pending.delete(problemId));

  chain = run.catch(() => {});
  pending.set(problemId, run);
  return run;
}
