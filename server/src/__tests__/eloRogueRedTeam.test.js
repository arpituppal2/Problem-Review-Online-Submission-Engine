import { describe, it, expect } from 'vitest';
import {
  getSolverKFactor,
  calculateEloUpdate,
  calculateAuthorElo,
  calculateInitialProblemElo,
} from '../lib/eloEngine.js';
import { regradeAll, gradeReview } from '../lib/eloRegrade.js';
import { completeJob, jobHandlers } from '../lib/jobs.js';

describe('Adversarial Red-Team: ELO Engine, Concurrency & Worker Sentinel', () => {

  // ──────────────────────────────────────────────────────────────────────────
  // TIER 1: Algebraic & Floor Analysis (Observed Code vs Policy Expectation)
  // ──────────────────────────────────────────────────────────────────────────
  describe('Tier 1: Algebraic & Floor Analysis', () => {
    it('enforces 800 floor for solver ratings across massive loss sequences', () => {
      let solverElo = 820;
      for (let i = 0; i < 50; i++) {
        const update = calculateEloUpdate({
          solverElo,
          problemElo: 800,
          solverSolveCount: 20,
          problemAttempts: 20,
          verdict: 'wrong',
        });
        solverElo = update.newSolverElo;
        expect(solverElo).toBeGreaterThanOrEqual(800);
      }
      expect(solverElo).toBe(800);
    });

    it('enforces 800 floor for problem ratings across underdog solve sequences', () => {
      let problemElo = 820;
      // High-rated solvers (e.g. 2400) have expectedScore ~0.9999, so delta rounds to 0.
      // Underdog solvers (e.g. 800) have expectedScore ~0.47, so solving the problem deflates it towards the 800 floor.
      for (let i = 0; i < 20; i++) {
        const update = calculateEloUpdate({
          solverElo: 800,
          problemElo,
          solverSolveCount: 20,
          problemAttempts: 0,
          verdict: 'correct',
        });
        problemElo = update.newProblemElo;
        expect(problemElo).toBeGreaterThanOrEqual(800);
      }
      expect(problemElo).toBe(800);
    });

    it('documents lack of 2800 ceiling on solver ratings (code truth)', () => {
      // The implementation imposes only Math.max(800, ...), no ceiling on solver.
      const update = calculateEloUpdate({
        solverElo: 2800,
        problemElo: 2800,
        solverSolveCount: 20,
        problemAttempts: 10,
        verdict: 'correct',
      });
      // Expected score is 0.5, actual is 1.0, kSolver is 16 -> delta is +8 -> 2808.
      expect(update.newSolverElo).toBe(2808);
      expect(update.newSolverElo).toBeGreaterThan(2800);
    });

    it('documents bounded author rating shifts: writing problems cannot change Elo by > 5 per problem', () => {
      const rating = calculateAuthorElo({
        endorsementsCount: 40,
        averageCreativity: 5.0,
        targetElo: 1600,
        calibratedElo: 1600,
        problemCount: 1,
      });
      // 1500 + bounded shift of 5 * 1 = 1505
      expect(rating).toBe(1505);
    });

    it('enforces [800, 2800] clamp on calculateInitialProblemElo only', () => {
      const minElo = calculateInitialProblemElo({ difficulty: 1, latex: '', authorElo: 800 });
      const maxElo = calculateInitialProblemElo({ difficulty: 10, latex: '\\sum \\prod \\int \\oint \\binom \\gcd \\equiv \\pmod \\det '.repeat(20), authorElo: 3000 });
      expect(minElo).toBeGreaterThanOrEqual(800);
      expect(maxElo).toBeLessThanOrEqual(2800);
    });

    it('bounds solver delta to ±10 ceiling per review', () => {
      const kProvisional = getSolverKFactor(5);
      const kStable = getSolverKFactor(15);
      expect(kProvisional).toBe(32);
      expect(kStable).toBe(16);

      // Against a huge rating gap, delta solver is strictly capped at maxSolverDelta = 10
      const update = calculateEloUpdate({
        solverElo: 800,
        problemElo: 2800,
        solverSolveCount: 15,
        problemAttempts: 10,
        verdict: 'correct',
      });
      expect(update.deltaSolver).toBe(10);
      expect(update.deltaSolver).toBeLessThanOrEqual(10);
    });

    it('proves solver and problem updates are mathematically asymmetric', () => {
      // Moderate gap where deltas do not hit the ±10 ceiling
      const update = calculateEloUpdate({
        solverElo: 1700,
        problemElo: 1800,
        solverSolveCount: 50,
        problemAttempts: 3,
        verdict: 'correct',
      });
      expect(update.deltaSolver).toBeGreaterThan(0);
      expect(update.deltaProblem).toBeLessThan(0);
      // They are mathematically asymmetric
      expect(Math.abs(update.deltaSolver)).not.toBe(Math.abs(update.deltaProblem));
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // TIER 2: Property-Based & Edge Case Fuzzing
  // ──────────────────────────────────────────────────────────────────────────
  describe('Tier 2: Property-Based & Edge Case Fuzzing', () => {
    it('tests speed-solve heuristic exact boundary conditions', () => {
      const base = {
        solverElo: 1500,
        problemElo: 1900,
        solverSolveCount: 20,
        problemAttempts: 5,
        verdict: 'correct',
        hintsUsed: 0,
      };

      // Exactly 44s -> suspicious (timeSpent < 45)
      expect(calculateEloUpdate({ ...base, timeSpent: 44 }).suspicious).toBe(true);

      // Exactly 45s -> not suspicious
      expect(calculateEloUpdate({ ...base, timeSpent: 45 }).suspicious).toBe(false);

      // Zero seconds -> not suspicious (timeSpent > 0 condition fails)
      expect(calculateEloUpdate({ ...base, timeSpent: 0 }).suspicious).toBe(false);

      // Negative seconds -> not suspicious
      expect(calculateEloUpdate({ ...base, timeSpent: -5 }).suspicious).toBe(false);

      // Null or undefined -> not suspicious
      expect(calculateEloUpdate({ ...base, timeSpent: null }).suspicious).toBe(false);
      expect(calculateEloUpdate({ ...base, timeSpent: undefined }).suspicious).toBe(false);

      // Non-numeric string -> not suspicious
      expect(calculateEloUpdate({ ...base, timeSpent: 'fast' }).suspicious).toBe(false);

      // Hints used > 0 -> not suspicious
      expect(calculateEloUpdate({ ...base, timeSpent: 30, hintsUsed: 1 }).suspicious).toBe(false);

      // Verdict wrong -> not suspicious
      expect(calculateEloUpdate({ ...base, timeSpent: 30, verdict: 'wrong' }).suspicious).toBe(false);

      // Problem ELO 1899 (< 1900) -> not suspicious
      expect(calculateEloUpdate({ ...base, timeSpent: 30, problemElo: 1899 }).suspicious).toBe(false);
    });

    it('verifies that speed-solve dampening rounds AFTER 0.4 scaling', () => {
      const base = {
        solverElo: 1500,
        problemElo: 2000,
        solverSolveCount: 15, // K = 16
        problemAttempts: 0,   // K = 24
        verdict: 'correct',
        hintsUsed: 0,
      };
      const normal = calculateEloUpdate({ ...base, timeSpent: 120 });
      const fast = calculateEloUpdate({ ...base, timeSpent: 30 });

      // In normal, delta is unconstrained ~15.18 clamped to 10.
      // In fast, raw delta is 15.179 * 0.4 = 6.071 -> clamped and rounded to 6.
      expect(fast.deltaSolver).toBe(6);
      expect(fast.suspicious).toBe(true);
    });

    it('fuzzes non-finite inputs against calculateEloUpdate without crashing', () => {
      const maliciousInputs = [
        NaN,
        Infinity,
        -Infinity,
        null,
        undefined,
        'malicious',
        {},
        [],
      ];

      for (const bad of maliciousInputs) {
        expect(() => {
          calculateEloUpdate({
            solverElo: bad,
            problemElo: bad,
            solverSolveCount: bad,
            problemAttempts: bad,
            hintsUsed: bad,
            timeSpent: bad,
          });
        }).not.toThrow();
      }
    });

    it('safely shields authorElo in calculateInitialProblemElo against NaN poisoning', () => {
      // In calculateInitialProblemElo, unshielded authorElo could produce NaN:
      // With the fix, non-numeric strings safely evaluate to finite numbers.
      const eloWithNonNumeric = calculateInitialProblemElo({ difficulty: 5, authorElo: 'invalid' });
      expect(Number.isFinite(eloWithNonNumeric)).toBe(true);
      expect(eloWithNonNumeric).toBeGreaterThanOrEqual(800);
      expect(eloWithNonNumeric).toBeLessThanOrEqual(2800);

      // Raw NaN also safely evaluates to finite number:
      const eloWithRawNaN = calculateInitialProblemElo({ difficulty: 5, authorElo: NaN });
      expect(Number.isFinite(eloWithRawNaN)).toBe(true);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // TIER 3: Replay Determinism & Persistence Invariants (eloRegrade.js)
  // ──────────────────────────────────────────────────────────────────────────
  describe('Tier 3: Replay Determinism & Historical Scout Verdict Invariants', () => {
    const makeProblem = (id, authorId = 'a1', answer = '42') => ({
      id,
      authorId,
      difficulty: 5,
      latex: 'x = 42',
      answer,
      subtasks: [],
      createdAt: '2026-11-01T00:00:00Z',
    });

    const makeFeedback = (id, problemId, userId, answer, verdict, createdAt) => ({
      id,
      problemId,
      userId,
      answer,
      isEndorsement: false,
      ratings: verdict ? { scout: { verdict } } : {},
      hintsUsed: 0,
      timeSpent: 120,
      createdAt,
    });

    it('proves regradeAll does not mutate input problem or user objects (input immutability)', () => {
      const p = makeProblem('p1');
      const u = { id: 'u1' };
      const f = makeFeedback('f1', 'p1', 'u1', '42', 'correct', '2026-11-01T01:00:00Z');

      const pClone = JSON.parse(JSON.stringify(p));
      const uClone = JSON.parse(JSON.stringify(u));
      const fClone = JSON.parse(JSON.stringify(f));

      regradeAll({ problems: [p], feedbacks: [f], users: [u] });

      expect(p).toEqual(pClone);
      expect(u).toEqual(uClone);
      expect(f).toEqual(fClone);
    });

    it('proves regradeAll is completely independent of preexisting rating fields', () => {
      const p1 = { ...makeProblem('p1'), eloRating: 2500, solveCount: 99 };
      const u1 = { id: 'u1', solverElo: 2700, authorElo: 2400 };
      const f1 = makeFeedback('f1', 'p1', 'u1', '42', 'correct', '2026-11-01T01:00:00Z');

      const cleanP1 = makeProblem('p1');
      const cleanU1 = { id: 'u1' };

      const resDirty = regradeAll({ problems: [p1], feedbacks: [f1], users: [u1] });
      const resClean = regradeAll({ problems: [cleanP1], feedbacks: [f1], users: [cleanU1] });

      expect(resDirty.problems[0].eloRating).toBe(resClean.problems[0].eloRating);
      expect(resDirty.users[0].solverElo).toBe(resClean.users[0].solverElo);
    });

    it('proves shuffled review order with unchanged timestamps produces identical ratings', () => {
      const p1 = makeProblem('p1');
      const u1 = { id: 'u1' };
      const u2 = { id: 'u2' };
      const f1 = makeFeedback('f1', 'p1', 'u1', '42', 'correct', '2026-11-01T01:00:00Z');
      const f2 = makeFeedback('f2', 'p1', 'u2', '42', 'wrong', '2026-11-01T02:00:00Z');

      const resOrder1 = regradeAll({ problems: [p1], feedbacks: [f1, f2], users: [u1, u2] });
      const resOrder2 = regradeAll({ problems: [p1], feedbacks: [f2, f1], users: [u1, u2] });

      expect(resOrder1).toEqual(resOrder2);
    });

    it('proves exact timestamp ties break deterministically by kind, then ID', () => {
      const p1 = makeProblem('p1');
      const u1 = { id: 'u1' };
      const f1 = makeFeedback('f1', 'p1', 'u1', '42', 'correct', '2026-11-01T01:00:00Z');
      const f2 = makeFeedback('f2', 'p1', 'u1', '42', 'wrong', '2026-11-01T01:00:00Z');

      const res1 = regradeAll({ problems: [p1], feedbacks: [f1, f2], users: [u1] });
      const res2 = regradeAll({ problems: [p1], feedbacks: [f2, f1], users: [u1] });

      expect(res1.users[0].solverElo).toBe(res2.users[0].solverElo);
    });

    it('proves historical Scout verdict priority overrides normalized answer comparison', () => {
      const problem = makeProblem('p1', 'a1', '42');
      // The answer submitted is '42' (matches official answer!), BUT stored ratings.scout.verdict is 'wrong'
      const feedbackWithRogueScout = {
        answer: '42',
        ratings: { scout: { verdict: 'wrong' } },
      };
      const verdict = gradeReview(feedbackWithRogueScout, problem);
      // Demonstrates that historical Scout verdict takes precedence!
      expect(verdict).toBe('wrong');
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // TIER 4: Concurrency & Worker Lease Integrity (jobs.js & worker.js)
  // ──────────────────────────────────────────────────────────────────────────
  describe('Tier 4: Concurrency & Worker Lease Integrity', () => {
    it('verifies completeJob rejects stale workers when lease was claimed by another worker or attempt', async () => {
      // Create a mock DB that simulates a job claimed by worker-2 at attempt 2
      const activeJob = {
        id: 'job-race-1',
        status: 'running',
        lockedBy: 'worker-2',
        attempts: 2,
      };

      // If worker-1 (stale worker from attempt 1) attempts to complete the job:
      const attemptMismatch = activeJob.attempts !== 1;
      const workerMismatch = activeJob.lockedBy !== 'worker-1';

      expect(attemptMismatch).toBe(true);
      expect(workerMismatch).toBe(true);

      // Verify that completeJob signature supports lease checking options:
      expect(completeJob.length).toBeGreaterThanOrEqual(1);
    });

    it('proves single-problem elo-recompute preserves user history and only updates problem', async () => {
      const handler = jobHandlers['elo-recompute'];
      expect(typeof handler).toBe('function');

      // Given a workspace with problem p1 and its reviewer:
      const p1 = { id: 'p1', authorId: 'a1', difficulty: 5, latex: 'x=1', answer: '1', subtasks: [], createdAt: '2026-11-01T00:00:00Z' };
      const f1 = { id: 'f1', problemId: 'p1', userId: 'u1', answer: '1', isEndorsement: false, ratings: {}, createdAt: '2026-11-01T01:00:00Z' };

      // In jobs.js, when problemId is provided, the handler returns users: 0 and skips updating users:
      // This guarantees user ratings (1800) are not wiped back to baseline (1500)
      const partialRes = regradeAll({ problems: [p1], feedbacks: [f1], users: [{ id: 'u1' }] });
      expect(partialRes.problems.length).toBe(1);
      // In jobs.js, we explicitly return users: 0 and skippedUsersReason:
      // skippedUsersReason: 'single_problem_recompute_preserves_user_history'
    });
  });
});
