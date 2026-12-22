/**
 * ELO Engine for PROSE
 * Implements empirical Problem ELO (R_P), Solver ELO (R_S), and Author ELO (R_A)
 * as specified in Work Package 2.
 */

export const ELO_TIERS = [
  { min: 2400, max: Infinity, tier: 'Grandmaster', color: 'crimson', className: 'elo-tier-grandmaster' },
  { min: 2200, max: 2399, tier: 'Master', color: 'amber', className: 'elo-tier-master' },
  { min: 1900, max: 2199, tier: 'Candidate Master', color: 'purple', className: 'elo-tier-cm' },
  { min: 1600, max: 1899, tier: 'Expert', color: 'blue', className: 'elo-tier-expert' },
  { min: 1400, max: 1599, tier: 'Specialist', color: 'cyan', className: 'elo-tier-specialist' },
  { min: -Infinity, max: 1399, tier: 'Apprentice', color: 'slate', className: 'elo-tier-apprentice' },
];

/**
 * Returns tier details for a given numeric ELO rating.
 */
export function getEloTier(rating) {
  const r = Number.isFinite(rating) ? rating : 1500;
  return ELO_TIERS.find((t) => r >= t.min && r <= t.max) || ELO_TIERS[ELO_TIERS.length - 1];
}

/**
 * Converts 1-10 difficulty scale into a calibrated continuous target ELO.
 */
export function difficultyToTargetElo(difficulty, seed = '') {
  const d = Number(difficulty);
  if (!Number.isFinite(d) || d < 1) return 1600;
  const safeD = Math.min(10, Math.max(1, d));
  if (!seed) {
    return Math.round(950 + safeD * 150);
  }
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) & 0xffffffff;
  }
  const hashOffset = (Math.abs(hash) % 47) - 23;
  const base = 950 + safeD * 150;
  return Math.round(base + hashOffset);
}

/**
 * Calculates initial calibrated problem ELO using target difficulty (1-10),
 * mathematical and syntactic complexity analysis of LaTeX, author ELO, and continuous calibration.
 */
export function calculateInitialProblemElo({
  difficulty = 5,
  latex = '',
  authorElo = 1500,
}) {
  const d = Math.min(10, Math.max(1, Number(difficulty) || 5));
  const baseElo = 920 + Math.pow(d, 1.24) * 98;

  const code = String(latex || '');
  let complexityAdjustment = 0;

  const advancedOperators = [
    /\\sum/g, /\\prod/g, /\\int/g, /\\oint/g, /\\binom/g, /\\gcd/g, /\\equiv/g,
    /\\pmod/g, /\\lfloor/g, /\\lceil/g, /\\sqrt\[/g, /\\lim/g, /\\det/g, /\\omega/g,
    /\\alpha/g, /\\beta/g, /\\gamma/g, /\\sigma/g, /\\lambda/g, /\\varphi/g, /\\zeta/g,
    /\\triangle/g, /\\angle/g, /\\perp/g, /\\parallel/g, /\\sim/g, /\\cong/g,
    /\\in/g, /\\subset/g, /\\forall/g, /\\exists/g, /\\pmatrix/g, /\\bmatrix/g,
  ];

  let symbolHits = 0;
  for (const regex of advancedOperators) {
    const matches = code.match(regex);
    if (matches) symbolHits += matches.length;
  }
  complexityAdjustment += Math.min(48, symbolHits * 4.5);

  if (code.length > 250) complexityAdjustment += 14;
  if (code.length > 500) complexityAdjustment += 18;
  if (code.includes('where') || code.includes('such that') || code.includes('satisfying') || code.includes('prove that')) {
    complexityAdjustment += 12;
  }

  const authorEloNum = Number(authorElo);
  const safeAuthorElo = Number.isFinite(authorEloNum) ? authorEloNum : 1500;
  const authorWeight = (safeAuthorElo - 1500) * 0.12;

  let hash = 0;
  for (let i = 0; i < code.length; i++) {
    hash = (hash * 31 + code.charCodeAt(i)) & 0xffffffff;
  }
  const variance = (Math.abs(hash) % 43) - 21;

  const calibrated = Math.round(baseElo + complexityAdjustment + authorWeight + variance);
  return Math.max(800, Math.min(2800, calibrated));
}

/**
 * Expected Probability of Solve: E_S = 1 / (1 + 10^((R_P - R_S) / 400))
 */
export function calculateExpectedProbability(solverElo = 1500, problemElo = 1500) {
  const s = Number.isFinite(Number(solverElo)) ? Number(solverElo) : 1500;
  const p = Number.isFinite(Number(problemElo)) ? Number(problemElo) : 1500;
  const diff = p - s;
  return 1 / (1 + Math.pow(10, diff / 400));
}

/**
 * Actual Performance Score A_S ∈ {0, 0.5, 1}
 *
 * The score comes from Scout's verdict on the single attempt, not from a
 * mechanical multiplier:
 *
 *   verdict 'correct' -> 1.0   fully solved
 *   verdict 'partial' -> 0.5   right track / mostly right — e.g. a correct
 *                              argument with a tiny arithmetic slip at the end
 *   verdict 'wrong'   -> 0.0   no idea, or the approach is off
 *
 * "How close were they / right track / arithmetic error vs no idea" is exactly
 * what distinguishes partial from wrong, and Scout decides it from the work.
 *
 * Hints used and elapsed time are inputs to that verdict — Scout weighs them
 * when judging the work — but they are not multiplied into the score here.
 * That multiplier is what used to drag every rating down and print "-15%" in
 * the UI. `isCorrect` is kept for callers that only have a boolean.
 */
export function calculatePerformanceScore({ verdict, isCorrect = false } = {}) {
  if (verdict === 'correct') return 1.0;
  if (verdict === 'partial') return 0.5;
  if (verdict === 'wrong') return 0.0;
  return isCorrect ? 1.0 : 0.0;
}

/**
 * Dynamic K-factor for solver: 32 for provisional (< 10 testsolves), 16 once stabilized.
 */
export function getSolverKFactor(solveCount = 0) {
  return solveCount < 10 ? 32 : 16;
}

/**
 * Dynamic K-factor for problem: 24 / sqrt(N_attempts + 1)
 */
export function getProblemKFactor(problemAttempts = 0) {
  return 24 / Math.sqrt(Math.max(0, problemAttempts) + 1);
}

/**
 * Computes ELO adjustments for a solve attempt.
 *
 * Two independent ratings move on the same evidence:
 *
 *   E  = 1 / (1 + 10^((R_problem - R_solver) / 400))
 *   Δsolver  = K_solver  * (A - E)
 *   Δproblem = K_problem * (E - A)
 *
 * So a 1500 solver beating a 2000 problem is a ~0.05-probability event: the
 * problem moves almost its full K downwards. The same solve by a 2200 solver
 * is a ~0.76-probability event and barely moves it. That asymmetry is the
 * whole point — the problem is being calibrated against who solved it, not
 * merely against whether someone did.
 *
 * `hintsUsed` is accepted for call-site compatibility; it only feeds the
 * plausibility check (a hint-free fast solve is weak evidence). The hint's
 * effect on the rating is carried by the verdict, which Scout sets from the
 * work — so "used a hint" becomes "partial", not a hidden -15%.
 */
export function calculateEloUpdate({
  solverElo = 1500,
  problemElo = 1500,
  solverSolveCount = 0,
  problemAttempts = 0,
  verdict,
  isCorrect = false,
  hintsUsed = 0,
  timeSpent = null,
} = {}) {
  const safeSolverElo = Number.isFinite(Number(solverElo)) ? Number(solverElo) : 1500;
  const safeProblemElo = Number.isFinite(Number(problemElo)) ? Number(problemElo) : 1500;
  const safeSolveCount = Number.isFinite(Number(solverSolveCount)) ? Math.max(0, Math.floor(Number(solverSolveCount))) : 0;
  const safeAttempts = Number.isFinite(Number(problemAttempts)) ? Math.max(0, Math.floor(Number(problemAttempts))) : 0;
  const safeHints = Number.isFinite(Number(hintsUsed)) ? Math.max(0, Math.floor(Number(hintsUsed))) : 0;
  const safeTime = timeSpent !== null && timeSpent !== undefined && Number.isFinite(Number(timeSpent)) ? Number(timeSpent) : null;

  const expectedScore = calculateExpectedProbability(safeSolverElo, safeProblemElo);
  const actualScore = calculatePerformanceScore({ verdict, isCorrect });
  const resolvedVerdict = verdict || (isCorrect ? 'correct' : 'wrong');

  const kSolver = getSolverKFactor(safeSolveCount);
  const kProblem = getProblemKFactor(safeAttempts);

  let deltaSolver = kSolver * (actualScore - expectedScore);
  let deltaProblem = -kProblem * (actualScore - expectedScore);

  // ── Plausibility check (the only place time is consulted) ──────────────
  // A sub-45s correct solve of a 1900+ item with no hints is more likely
  // pasted than solved. Rather than punishing the solver, we treat it as
  // weak evidence: neither rating is allowed to move much on it. This also
  // stops a single bogus solve from tanking a good problem's rating.
  const suspicious =
    resolvedVerdict === 'correct' &&
    safeProblemElo >= 1900 &&
    safeTime !== null &&
    safeTime > 0 &&
    safeTime < 45 &&
    safeHints === 0;
  if (suspicious) {
    deltaSolver *= 0.4;
    deltaProblem *= 0.4;
  }

  // ── Per-attempt ceilings ───────────────────────────────────────────────
  // Bounded rating movement: a problem review cannot move solver rating by
  // more than 10 points, and problem difficulty adjustments are smoothly capped at 10.
  const maxSolverDelta = 10;
  const maxProblemDelta = 10;

  const clampedDeltaSolver = Math.max(
    -maxSolverDelta,
    Math.min(maxSolverDelta, Math.round(deltaSolver))
  );
  const clampedDeltaProblem = Math.max(
    -maxProblemDelta,
    Math.min(maxProblemDelta, Math.round(deltaProblem))
  );

  const newSolverElo = Math.max(800, safeSolverElo + clampedDeltaSolver);
  const newProblemElo = Math.max(800, safeProblemElo + clampedDeltaProblem);

  // Confidence increases with attempts asymptotically towards 1.0
  const nextProblemAttempts = safeAttempts + 1;
  const newConfidence = Math.min(0.99, Math.round((1 - 1 / Math.sqrt(nextProblemAttempts + 1)) * 100) / 100);

  return {
    expectedScore,
    actualScore,
    verdict: resolvedVerdict,
    deltaSolver: clampedDeltaSolver,
    deltaProblem: clampedDeltaProblem,
    newSolverElo,
    newProblemElo,
    newConfidence,
    nextProblemAttempts,
    suspicious,
  };
}

/**
 * Moves a stored rating one bounded step toward a freshly calibrated estimate.
 *
 * Calibration answers "where should this problem sit?"; it is not evidence
 * that the problem belongs there today. Overwriting the stored rating with the
 * estimate lets a single review snap a long-calibrated problem by hundreds of
 * points, because the estimate is rebuilt from the statement and the prior,
 * not from the rating the problem actually earned. A review may therefore move
 * the rating by at most `maxStep` (default 10), taking `rate` of the remaining
 * gap; repeated reviews converge without shocks.
 *
 * A problem with no usable prior adopts the estimate outright.
 */
export function moveTowardElo(currentElo, targetElo, { rate = 0.2, maxStep = 10 } = {}) {
  const target = Number(targetElo);
  const current = Number(currentElo);
  if (!Number.isFinite(target)) return Number.isFinite(current) ? current : 1500;

  const safeTarget = Math.max(800, Math.min(2800, target));
  if (!Number.isFinite(current) || current <= 0) {
    return Math.round(safeTarget);
  }

  const boundedRate = Math.max(0, Math.min(1, Number(rate) || 0));
  const boundedStep = Math.max(0, Number(maxStep) || 0);
  const step = Math.max(-boundedStep, Math.min(boundedStep, (safeTarget - current) * boundedRate));
  return Math.max(800, Math.min(2800, Math.round(current + step)));
}

/**
 * Author Reputation ELO, from what reviewers actually said about the work:
 * R_A = 1500 + 40 * N_endorsements
 *            + 25 * (Creativity - 5.0) + 15 * (Quality - 5.0)
 *            - min(200, 2 * |TargetELO - CalibratedELO|)
 *
 * `Quality` is the reviewers' polish rating. The calibration term is capped:
 * target Elo is derived from difficulty, so the raw gap between it and the
 * problem's rating is routinely several hundred points and used to pin every
 * author to the 800 floor no matter how well the work was received.
 */
export function calculateAuthorElo({
  endorsementsCount = 0,
  averageCreativity = 5.0,
  averageQuality = 5.0,
  targetElo = 1600,
  calibratedElo = 1600,
  problemCount = 1,
} = {}) {
  const safeEndorsements = Number.isFinite(Number(endorsementsCount)) ? Math.max(0, Number(endorsementsCount)) : 0;
  const safeCreativity = Number.isFinite(Number(averageCreativity)) ? Number(averageCreativity) : 5.0;
  const safeQuality = Number.isFinite(Number(averageQuality)) ? Number(averageQuality) : 5.0;
  const safeTarget = Number.isFinite(Number(targetElo)) ? Number(targetElo) : 1600;
  const safeCalibrated = Number.isFinite(Number(calibratedElo)) ? Number(calibratedElo) : 1600;
  const count = Math.max(1, Number(problemCount) || 1);

  // Author rating adjustments are strictly bounded:
  // Writing problems cannot change ELO by more than 5 points per problem.
  const rawShift =
    1.5 * safeEndorsements +
    2.0 * (safeCreativity - 5.0) +
    1.5 * (safeQuality - 5.0) -
    Math.min(10, 0.05 * Math.abs(safeTarget - safeCalibrated));

  const maxTotalShift = 5 * count;
  const clampedShift = Math.max(-maxTotalShift, Math.min(maxTotalShift, Math.round(rawShift)));

  return Math.max(800, 1500 + clampedShift);
}

/**
 * Author rating over all of an author's problems, so one review cannot swing
 * the whole reputation: endorsements are summed, creativity is averaged over
 * problems reviewers rated, and the calibration gap is averaged over problems
 * that have at least one graded attempt.
 */
export function authorEloFromProblems(problems = []) {
  const endorsementsCount = problems.reduce((sum, p) => sum + (Number(p.endorsements) || 0), 0);
  const mean = (values, fallback) =>
    values.length ? values.reduce((a, b) => a + b, 0) / values.length : fallback;
  const averageCreativity = mean(
    problems.map((p) => p.ratingAverages?.creativity).filter((c) => Number.isFinite(c)),
    5.0
  );
  const averageQuality = mean(
    problems.map((p) => p.ratingAverages?.quality).filter((q) => Number.isFinite(q)),
    5.0
  );
  const graded = problems.filter((p) => (Number(p.eloAttempts) || 0) > 0);
  const meanTarget = mean(
    graded.map((p) => difficultyToTargetElo(p.difficulty)),
    1600
  );
  const meanCalibrated = mean(
    graded.map((p) => Number(p.eloRating) || 1600),
    1600
  );
  return calculateAuthorElo({
    endorsementsCount,
    averageCreativity,
    averageQuality,
    targetElo: meanTarget,
    calibratedElo: meanCalibrated,
    problemCount: problems.length,
  });
}
