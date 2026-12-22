/**
 * Rating engine caller map (WP-03).
 *
 * This is the machine-checked half of docs/v2/RATING-ENGINE.md. It records
 * every production importer of eloEngine.js, the function(s) it uses, and the
 * persisted fields that importer is allowed to move. The contract test fails
 * when a caller is added, removed or re-pointed without updating this map and
 * the document.
 *
 * No behaviour is defined here; the engine remains authoritative.
 */

export const ELO_ENGINE_SURFACE = [
  'ELO_TIERS',
  'getEloTier',
  'difficultyToTargetElo',
  'calculateInitialProblemElo',
  'calculateExpectedProbability',
  'calculatePerformanceScore',
  'getSolverKFactor',
  'getProblemKFactor',
  'calculateEloUpdate',
  'calculateAuthorElo',
  'authorEloFromProblems',
  'moveTowardElo',
];

export const RATING_CALLERS = [
  {
    file: 'src/routes/problem.js',
    functions: ['calculateInitialProblemElo'],
    role: 'Assigns the first eloRating when a problem is created.',
    persistence: ['Problem.eloRating'],
  },
  {
    file: 'src/routes/demo.js',
    functions: ['calculateInitialProblemElo'],
    role: 'Legacy demo route entry point; demo rows never enter a real workspace.',
    persistence: ['Problem.eloRating'],
  },
  {
    file: 'src/lib/eloAppeal.js',
    functions: ['calculateInitialProblemElo'],
    role: 'Deterministic fallback when an Elo appeal is generated without the model; the approved proposal is the only writer.',
    persistence: ['Problem.eloRating'],
  },
  {
    file: 'src/routes/feedback.js',
    functions: ['calculateEloUpdate'],
    role: 'Calibrates solver and problem ratings when review feedback is formally filed.',
    persistence: ['User.solverElo', 'Problem.eloRating'],
  },
  {
    file: 'src/lib/eloCalibration.js',
    functions: ['moveTowardElo'],
    role: 'Moves a stored rating one bounded step toward a calibration estimate instead of replacing it.',
    persistence: ['Problem.eloRating', 'Problem.eloConfidence', 'Problem.eloAttempts'],
  },
  {
    file: 'src/lib/continuousEloWorker.js',
    functions: ['moveTowardElo'],
    role: 'Legacy recalibration batch applies the same bounded step so a sweep cannot snap ratings.',
    persistence: ['Problem.eloRating'],
  },
  {
    file: 'src/lib/backfillEloEngine.js',
    functions: [
      'calculateInitialProblemElo',
      'calculateEloUpdate',
      'calculateAuthorElo',
      'getEloTier',
    ],
    role: 'Two-pass legacy calibration: replay stored feedback into problem ratings, then derive author/solver/combined ratings.',
    persistence: [
      'Problem.eloRating',
      'Problem.eloConfidence',
      'Problem.eloAttempts',
      'User.solverElo',
      'User.authorElo',
      'User.combinedElo',
      'User.eloHistory',
    ],
  },
  {
    file: 'src/lib/eloRegrade.js',
    functions: [
      'calculateInitialProblemElo',
      'calculateEloUpdate',
      'authorEloFromProblems',
    ],
    role: 'Deterministic full replay: rebuilds problem and solver ratings from problem creation and review events, then derives author ratings.',
    persistence: [
      'Problem.eloRating',
      'Problem.eloConfidence',
      'Problem.eloAttempts',
      'Problem.endorsements',
      'Problem.solveCount',
      'Problem.ratingAverages',
      'User.solverElo',
      'User.authorElo',
      'User.eloHistory',
    ],
  },
  {
    file: 'src/lib/eloReset.js',
    functions: ['authorEloFromProblems'],
    role:
      'Owner-triggered full reset: replays stored creation and review evidence, then rates every author from their problems, reviewed or not.',
    persistence: [
      'Problem.eloRating',
      'Problem.eloConfidence',
      'Problem.eloAttempts',
      'Problem.endorsements',
      'Problem.solveCount',
      'Problem.ratingAverages',
      'User.solverElo',
      'User.authorElo',
      'User.eloHistory',
    ],
  },
];

export const RATING_PERSISTENCE = {
  Problem: ['eloRating', 'eloConfidence', 'eloAttempts', 'endorsements', 'solveCount', 'ratingAverages'],
  User: ['solverElo', 'authorElo', 'eloHistory'],
  Feedback: ['ratings'],
};

/**
 * combinedElo is derived, not a column: round((solverElo + authorElo) / 2).
 * It is written into eloHistory snapshots and API projections.
 */
export const COMBINED_ELO_FORMULA = 'Math.round((solverElo + authorElo) / 2)';

/**
 * Grading precedence used by eloRegrade.gradeReview(). A review with no
 * verdict, no comparable answer, or a multipart problem is ungraded and moves
 * no rating.
 */
export const GRADING_PRECEDENCE = [
  'ratings.scout.verdict (correct | partial | wrong)',
  'normalized answer equality against the answer key',
  'ungraded (no rating movement)',
];
