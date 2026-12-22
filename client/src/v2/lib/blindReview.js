/**
 * Client-side blind-review visibility helpers (plan §11.4 / §9.5).
 * Server serializers are the real boundary; this mirrors the rule so UI never
 * flashes solution / hints / answer key / other attempts before an attempt exists.
 */

/**
 * @param {object} opts
 * @param {string|null|undefined} opts.userId
 * @param {object|null|undefined} opts.problem
 * @param {boolean} [opts.hasSubmittedAttempt] — viewer already submitted work on this problem
 * @param {boolean} [opts.inReviewSession] — viewer is on /review/:id for this problem (or assigned)
 * @param {'No'|'Own'|'Any'|string|null} [opts.seeSolutions]
 */
export function canSeeSolution({
  userId,
  problem,
  hasSubmittedAttempt = false,
  inReviewSession = false,
  seeSolutions = 'No',
} = {}) {
  if (!problem) return false;
  const authorId = problem.authorId ?? problem.author?.id ?? null;
  if (userId && authorId && String(userId) === String(authorId)) return true;

  // Blind review lock: never reveal while reviewing without a submitted attempt,
  // even when seeSolutions is Any (§8.4 / §11.4).
  if ((inReviewSession || problem.inReviewSession) && !hasSubmittedAttempt) {
    return false;
  }

  const level = String(seeSolutions || 'No').toLowerCase();
  if (level === 'any') return true;
  if (level === 'own') return Boolean(userId && authorId && String(userId) === String(authorId));
  return false;
}

const SENSITIVE_KEYS = [
  'solution',
  'solutionLatex',
  'hints',
  'hint',
  'answer',
  'answerKey',
  'officialAnswer',
  'answerLatex',
];

/**
 * Strip sensitive fields when the viewer must not see them yet.
 * Also clears other users' attempts / feedback bodies.
 */
export function filterProblemForViewer(problem, opts = {}) {
  if (!problem || typeof problem !== 'object') return problem;
  if (canSeeSolution({ ...opts, problem })) return problem;

  const out = { ...problem };
  for (const key of SENSITIVE_KEYS) {
    if (key in out) out[key] = null;
  }

  if (Array.isArray(out.feedbacks)) {
    out.feedbacks = [];
  }
  if (Array.isArray(out.attempts)) {
    const uid = opts.userId;
    out.attempts = uid
      ? out.attempts.filter((a) => String(a.userId) === String(uid))
      : [];
  }
  if (Array.isArray(out.otherReviews)) out.otherReviews = [];
  if (Array.isArray(out.reviewAttempts)) {
    const uid = opts.userId;
    out.reviewAttempts = uid
      ? out.reviewAttempts.filter((a) => String(a.userId) === String(uid))
      : [];
  }

  return out;
}

/** Word + fraction for a 0–1 grade (e.g. "Partial · 0.35"). Never a delta. */
export function gradeLabel(score) {
  const n = Number(score);
  if (!Number.isFinite(n)) return 'Ungraded';
  const frac = n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  if (n >= 0.95) return `Correct · ${frac === '1' ? '1.00' : Number(n).toFixed(2)}`;
  if (n <= 0.05) return `Incorrect · ${Number(n).toFixed(2)}`;
  return `Partial · ${Number(n).toFixed(2)}`;
}
