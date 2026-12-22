const isJest = typeof process !== 'undefined' && (process.env.JEST_WORKER_ID !== undefined || typeof jest !== 'undefined');
const { describe, it, expect } = isJest ? globalThis : await import('vitest');

import {
  calculateExpectedProbability,
  calculatePerformanceScore,
  getSolverKFactor,
  getProblemKFactor,
  calculateEloUpdate,
  moveTowardElo,
  calculateAuthorElo,
  getEloTier,
  difficultyToTargetElo,
  ELO_TIERS,
} from '../lib/eloEngine.js';

describe('ELO Engine', () => {
  describe('calculateExpectedProbability', () => {
    it('returns 0.5 when ratings are equal', () => {
      const prob = calculateExpectedProbability(1500, 1500);
      expect(prob).toBeCloseTo(0.5, 4);
    });

    it('defaults to 1500 when arguments are omitted', () => {
      const prob = calculateExpectedProbability();
      expect(prob).toBeCloseTo(0.5, 4);
    });

    it('returns exact logistic score when solver is 400 points higher (~0.9091)', () => {
      // E_S = 1 / (1 + 10^((1500 - 1900) / 400)) = 1 / (1 + 10^-1) = 1 / 1.1 = 0.90909...
      const prob = calculateExpectedProbability(1900, 1500);
      expect(prob).toBeCloseTo(1 / 1.1, 4);
      expect(prob).toBeCloseTo(0.9091, 3);
    });

    it('returns exact logistic score when problem is 400 points higher (~0.0909)', () => {
      // E_S = 1 / (1 + 10^((1900 - 1500) / 400)) = 1 / (1 + 10^1) = 1 / 11 = 0.090909...
      const prob = calculateExpectedProbability(1500, 1900);
      expect(prob).toBeCloseTo(1 / 11, 4);
      expect(prob).toBeCloseTo(0.0909, 3);
    });

    it('returns exact logistic score for 200 point differences (~0.7597 and ~0.2403)', () => {
      const probHigher = calculateExpectedProbability(1700, 1500);
      const probLower = calculateExpectedProbability(1500, 1700);
      expect(probHigher).toBeCloseTo(1 / (1 + Math.pow(10, -0.5)), 4);
      expect(probLower).toBeCloseTo(1 / (1 + Math.pow(10, 0.5)), 4);
      expect(probHigher + probLower).toBeCloseTo(1.0, 5);
    });

    it('satisfies complementary symmetry for arbitrary rating pairs', () => {
      const pairs = [
        [1200, 1800],
        [2100, 1650],
        [800, 2400],
        [2500, 2200],
      ];
      for (const [rS, rP] of pairs) {
        const eSolver = calculateExpectedProbability(rS, rP);
        const eProblem = calculateExpectedProbability(rP, rS);
        expect(eSolver + eProblem).toBeCloseTo(1.0, 5);
      }
    });

    it('handles extreme asymptotic rating gaps', () => {
      const probDominant = calculateExpectedProbability(3000, 1000);
      const probUnderdog = calculateExpectedProbability(1000, 3000);
      expect(probDominant).toBeGreaterThan(0.9999);
      expect(probUnderdog).toBeLessThan(0.0001);
      expect(probUnderdog).toBeGreaterThan(0);
    });
  });

  describe('calculatePerformanceScore', () => {
    it('maps Scout verdicts to {1, 0.5, 0}', () => {
      expect(calculatePerformanceScore({ verdict: 'correct' })).toBe(1.0);
      expect(calculatePerformanceScore({ verdict: 'partial' })).toBe(0.5);
      expect(calculatePerformanceScore({ verdict: 'wrong' })).toBe(0.0);
    });

    it('falls back to the boolean isCorrect when no verdict is given', () => {
      expect(calculatePerformanceScore({ isCorrect: true })).toBe(1.0);
      expect(calculatePerformanceScore({ isCorrect: false })).toBe(0.0);
      expect(calculatePerformanceScore()).toBe(0.0);
    });

    it('does not mechanically multiply hints, attempts or time into the score', () => {
      // The old model multiplied these in; hints/time now influence the
      // verdict upstream (Scout), not a multiplier here.
      const variants = [
        { verdict: 'correct', hintsUsed: 0, attemptsCount: 1, timeSpent: 60 },
        { verdict: 'correct', hintsUsed: 3, attemptsCount: 3, timeSpent: 6000 },
        { verdict: 'correct', hintsUsed: 10, attemptsCount: 15, timeSpent: 99999 },
      ];
      for (const v of variants) {
        expect(calculatePerformanceScore(v)).toBe(1.0);
      }
    });
  });

  describe('dynamic K-factors', () => {
    it('gives K_S = 32 for provisional solvers (< 10) and 16 for established (>= 10)', () => {
      expect(getSolverKFactor(0)).toBe(32);
      expect(getSolverKFactor(1)).toBe(32);
      expect(getSolverKFactor(5)).toBe(32);
      expect(getSolverKFactor(9)).toBe(32);
      expect(getSolverKFactor(10)).toBe(16);
      expect(getSolverKFactor(25)).toBe(16);
      expect(getSolverKFactor(100)).toBe(16);
      // Fallback/boundary
      expect(getSolverKFactor(-1)).toBe(32);
    });

    it('scales problem K_P down as attempts accumulate using 24 / sqrt(N + 1)', () => {
      // 24 / sqrt(0 + 1) = 24
      expect(getProblemKFactor(0)).toBe(24);
      // 24 / sqrt(3 + 1) = 24 / 2 = 12
      expect(getProblemKFactor(3)).toBe(12);
      // 24 / sqrt(8 + 1) = 24 / 3 = 8
      expect(getProblemKFactor(8)).toBe(8);
      // 24 / sqrt(15 + 1) = 24 / 4 = 6
      expect(getProblemKFactor(15)).toBe(6);
      // 24 / sqrt(35 + 1) = 24 / 6 = 4
      expect(getProblemKFactor(35)).toBe(4);
      // Negative boundary handled safely
      expect(getProblemKFactor(-5)).toBe(24);
    });
  });

  describe('calculateEloUpdate', () => {
    it('correct solve against equal opponent increases solver ELO and decreases problem ELO', () => {
      const update = calculateEloUpdate({
        solverElo: 1500,
        problemElo: 1500,
        solverSolveCount: 0,
        problemAttempts: 0,
        isCorrect: true,
        hintsUsed: 0,
        attemptsCount: 1,
      });

      // deltaSolver capped at +10, deltaProblem capped at -10
      expect(update.expectedScore).toBeCloseTo(0.5, 3);
      expect(update.actualScore).toBe(1.0);
      expect(update.deltaSolver).toBe(10);
      expect(update.deltaProblem).toBe(-10);
      expect(update.newSolverElo).toBe(1510);
      expect(update.newProblemElo).toBe(1490);
      expect(update.nextProblemAttempts).toBe(1);
    });

    it('failed solve decreases solver ELO and increases problem ELO', () => {
      const update = calculateEloUpdate({
        solverElo: 1500,
        problemElo: 1500,
        solverSolveCount: 0,
        problemAttempts: 0,
        isCorrect: false,
      });

      // deltaSolver capped at -10, deltaProblem capped at +10
      expect(update.expectedScore).toBeCloseTo(0.5, 3);
      expect(update.actualScore).toBe(0.0);
      expect(update.deltaSolver).toBe(-10);
      expect(update.deltaProblem).toBe(10);
      expect(update.newSolverElo).toBe(1490);
      expect(update.newProblemElo).toBe(1510);
    });

    it('underdog win produces large delta for provisional solver', () => {
      // 1200 solver beats 1800 problem
      const update = calculateEloUpdate({
        solverElo: 1200,
        problemElo: 1800,
        solverSolveCount: 2, // provisional (K = 32)
        problemAttempts: 8,  // K_P = 24 / sqrt(9) = 8
        isCorrect: true,
        hintsUsed: 0,
        attemptsCount: 1,
      });

      expect(update.expectedScore).toBeLessThan(0.05);
      expect(update.actualScore).toBe(1.0);
      // deltaSolver is capped at maxSolverDelta = 10
      expect(update.deltaSolver).toBe(10);
      // deltaProblem ~ -8 * (1 - ~0.03) ~ -8
      expect(update.deltaProblem).toBeLessThanOrEqual(-7);
      expect(update.newSolverElo).toBe(1200 + update.deltaSolver);
      expect(update.newProblemElo).toBe(1800 + update.deltaProblem);
    });

    it('drops a problem further when a low-rated solver solves it than a high-rated one', () => {
      const problemElo = 2000;
      const low = calculateEloUpdate({
        solverElo: 1400, problemElo, solverSolveCount: 50, problemAttempts: 0, isCorrect: true,
      });
      const high = calculateEloUpdate({
        solverElo: 2200, problemElo, solverSolveCount: 50, problemAttempts: 0, isCorrect: true,
      });

      // Both solves make the problem look easier, so both are negative…
      expect(low.deltaProblem).toBeLessThan(0);
      expect(high.deltaProblem).toBeLessThan(0);
      // …but the underdog solve is far stronger evidence.
      expect(low.deltaProblem).toBeLessThan(high.deltaProblem);
      expect(low.deltaSolver).toBeGreaterThan(high.deltaSolver);
    });

    it('raises a problem further when a high-rated solver fails it than a low-rated one', () => {
      const problemElo = 2000;
      const low = calculateEloUpdate({
        solverElo: 1400, problemElo, solverSolveCount: 50, problemAttempts: 0, isCorrect: false,
      });
      const high = calculateEloUpdate({
        solverElo: 2200, problemElo, solverSolveCount: 50, problemAttempts: 0, isCorrect: false,
      });

      // Failing a puzzle you were expected to solve is the strong signal.
      expect(low.deltaProblem).toBeGreaterThan(0);
      expect(high.deltaProblem).toBeGreaterThan(0);
      expect(high.deltaProblem).toBeGreaterThan(low.deltaProblem);
      // A 1400 solver failing a 2000 problem is expected, so it barely moves.
      expect(low.deltaProblem).toBeLessThanOrEqual(2);
    });

    it('caps a single review at ±10 problem points however large the gap', () => {
      const update = calculateEloUpdate({
        solverElo: 800, problemElo: 2800, solverSolveCount: 50, problemAttempts: 0, isCorrect: true,
      });
      expect(update.deltaProblem).toBe(-10);
    });

    it('treats an implausibly fast solve as weak evidence on both sides', () => {
      const base = {
        solverElo: 1500, problemElo: 2000, solverSolveCount: 50, problemAttempts: 10,
        isCorrect: true, hintsUsed: 0,
      };
      const normal = calculateEloUpdate({ ...base, timeSpent: 600 });
      const fast = calculateEloUpdate({ ...base, timeSpent: 30 });

      expect(normal.suspicious).toBe(false);
      expect(fast.suspicious).toBe(true);
      expect(Math.abs(fast.deltaProblem)).toBeLessThan(Math.abs(normal.deltaProblem));
      expect(Math.abs(fast.deltaSolver)).toBeLessThan(Math.abs(normal.deltaSolver));
    });

    it('ignores hints and attempt counts entirely', () => {
      const base = {
        solverElo: 1500, problemElo: 1700, solverSolveCount: 2, problemAttempts: 4, isCorrect: true,
      };
      const clean = calculateEloUpdate({ ...base, hintsUsed: 0, attemptsCount: 1, timeSpent: 600 });
      const messy = calculateEloUpdate({ ...base, hintsUsed: 3, attemptsCount: 3, timeSpent: 6000 });

      expect(messy.deltaSolver).toBe(clean.deltaSolver);
      expect(messy.deltaProblem).toBe(clean.deltaProblem);
    });

    it('scores a partial verdict between a full solve and a fail', () => {
      const base = { solverElo: 1500, problemElo: 1700, solverSolveCount: 50, problemAttempts: 10 };
      const full = calculateEloUpdate({ ...base, verdict: 'correct' });
      const part = calculateEloUpdate({ ...base, verdict: 'partial' });
      const wrong = calculateEloUpdate({ ...base, verdict: 'wrong' });

      expect(part.actualScore).toBe(0.5);
      expect(part.verdict).toBe('partial');
      expect(part.deltaSolver).toBeLessThan(full.deltaSolver);
      expect(part.deltaSolver).toBeGreaterThan(wrong.deltaSolver);
      // a partial still makes the problem look easier than a fail, but less than a full solve
      expect(full.deltaProblem).toBeLessThan(part.deltaProblem);
      expect(part.deltaProblem).toBeLessThan(wrong.deltaProblem);
    });

    it('keeps the underdog asymmetry for partial credit', () => {
      const problemElo = 2000;
      const lowPartial = calculateEloUpdate({
        solverElo: 1400, problemElo, solverSolveCount: 50, problemAttempts: 0, verdict: 'partial',
      });
      const highPartial = calculateEloUpdate({
        solverElo: 2200, problemElo, solverSolveCount: 50, problemAttempts: 0, verdict: 'partial',
      });
      // the 1400 solver getting partial is still stronger "this was easy" evidence
      expect(lowPartial.deltaProblem).toBeLessThan(highPartial.deltaProblem);
    });

    it('asymptotically increases problem confidence with attempts count', () => {
      // confidence = min(0.99, round((1 - 1 / sqrt(N + 1)) * 100) / 100)
      const u0 = calculateEloUpdate({ problemAttempts: 0, isCorrect: true });
      const u3 = calculateEloUpdate({ problemAttempts: 3, isCorrect: true });
      const u8 = calculateEloUpdate({ problemAttempts: 8, isCorrect: true });
      const u99 = calculateEloUpdate({ problemAttempts: 99, isCorrect: true });

      // nextProblemAttempts: 1 -> 1 - 1/sqrt(2) ~ 0.29
      expect(u0.newConfidence).toBeCloseTo(0.29, 2);
      // nextProblemAttempts: 4 -> 1 - 1/sqrt(5) ~ 0.55
      expect(u3.newConfidence).toBeCloseTo(0.55, 2);
      // nextProblemAttempts: 9 -> 1 - 1/sqrt(10) ~ 0.68
      expect(u8.newConfidence).toBeCloseTo(0.68, 2);
      // nextProblemAttempts: 100 -> 1 - 1/sqrt(101) ~ 0.90
      expect(u99.newConfidence).toBeCloseTo(0.90, 2);
      expect(u99.newConfidence).toBeLessThanOrEqual(0.99);
    });

    it('enforces hard rating floor of 800 for both solver and problem', () => {
      const update = calculateEloUpdate({
        solverElo: 805,
        problemElo: 805,
        solverSolveCount: 0,
        problemAttempts: 0,
        isCorrect: false,
      });

      // Bounded by maxSolverDelta = 10, solver rating clamps at 800
      expect(update.deltaSolver).toBe(-10);
      expect(update.newSolverElo).toBe(800); // clamped at 800
    });
  });

  describe('moveTowardElo', () => {
    it('adopts the estimate when a problem has no prior rating', () => {
      expect(moveTowardElo(undefined, 1875)).toBe(1875);
      expect(moveTowardElo(null, 2100)).toBe(2100);
    });

    it('moves a large gap by the bounded step instead of snapping to the estimate', () => {
      expect(moveTowardElo(2200, 1750)).toBe(2190);
      expect(moveTowardElo(1750, 2200)).toBe(1760);
    });

    it('takes a proportional step inside the cap', () => {
      expect(moveTowardElo(2000, 2020)).toBe(2004);
    });

    it('leaves the rating untouched when the estimate agrees', () => {
      expect(moveTowardElo(2000, 2000)).toBe(2000);
    });

    it('stays inside the rating range', () => {
      expect(moveTowardElo(830, 120)).toBe(824);
      expect(moveTowardElo(2700, 9999)).toBe(2710);
    });
  });

  describe('calculateAuthorElo', () => {
    it('defaults to 1500 baseline when all parameters are nominal', () => {
      const authorElo = calculateAuthorElo();
      expect(authorElo).toBe(1500);
    });

    it('bounds author Elo delta: writing problems cannot change Elo by more than 5 per problem', () => {
      const authorElo = calculateAuthorElo({
        endorsementsCount: 5,
        averageCreativity: 5.0,
        targetElo: 1600,
        calibratedElo: 1600,
      });
      // Bounded by 5 * 1 = 1505
      expect(authorElo).toBe(1505);

      const multiProblemAuthor = calculateAuthorElo({
        endorsementsCount: 10,
        averageCreativity: 5.0,
        targetElo: 1600,
        calibratedElo: 1600,
        problemCount: 5,
      });
      // 1500 + min(25, round(15)) = 1515
      expect(multiProblemAuthor).toBe(1515);
    });

    it('adjusts for creativity bounded within ±5 per problem', () => {
      const highCreativity = calculateAuthorElo({
        endorsementsCount: 0,
        averageCreativity: 7.0,
        targetElo: 1600,
        calibratedElo: 1600,
      });
      expect(highCreativity).toBe(1504);

      const lowCreativity = calculateAuthorElo({
        endorsementsCount: 0,
        averageCreativity: 3.0,
        targetElo: 1600,
        calibratedElo: 1600,
      });
      expect(lowCreativity).toBe(1496);
    });

    it('caps the calibration penalty smoothly', () => {
      const penalized = calculateAuthorElo({
        endorsementsCount: 5,
        averageCreativity: 5.0,
        targetElo: 2000,
        calibratedElo: 1600,
        problemCount: 2,
      });
      expect(penalized).toBe(1498);

      const underCalibrated = calculateAuthorElo({
        endorsementsCount: 5,
        averageCreativity: 5.0,
        targetElo: 1400,
        calibratedElo: 1800,
        problemCount: 2,
      });
      expect(underCalibrated).toBe(1498);
    });

    it('rewards reviewer polish bounded within ±5 per problem', () => {
      const polished = calculateAuthorElo({
        endorsementsCount: 0,
        averageCreativity: 5.0,
        averageQuality: 8.0,
        targetElo: 1600,
        calibratedElo: 1600,
      });
      expect(polished).toBe(1505);

      const rough = calculateAuthorElo({
        endorsementsCount: 0,
        averageCreativity: 5.0,
        averageQuality: 2.0,
        targetElo: 1600,
        calibratedElo: 1600,
      });
      expect(rough).toBe(1496);
    });

    it('clamps negative endorsements count to 0', () => {
      const authorElo = calculateAuthorElo({
        endorsementsCount: -3,
        averageCreativity: 5.0,
        targetElo: 1600,
        calibratedElo: 1600,
      });
      expect(authorElo).toBe(1500);
    });

    it('enforces minimum author ELO rating floor of 800 with bounded shifts', () => {
      const severelyPenalized = calculateAuthorElo({
        endorsementsCount: 0,
        averageCreativity: 1.0,
        targetElo: 2500,
        calibratedElo: 1000,
      });
      expect(severelyPenalized).toBe(1495);
    });
  });

  describe('getEloTier and difficultyToTargetElo', () => {
    it('maps ratings to correct tiers across all thresholds', () => {
      // Grandmaster: >= 2400
      expect(getEloTier(2600).tier).toBe('Grandmaster');
      expect(getEloTier(2400).tier).toBe('Grandmaster');

      // Master: 2200 - 2399
      expect(getEloTier(2399).tier).toBe('Master');
      expect(getEloTier(2200).tier).toBe('Master');

      // Candidate Master: 1900 - 2199
      expect(getEloTier(2199).tier).toBe('Candidate Master');
      expect(getEloTier(1900).tier).toBe('Candidate Master');

      // Expert: 1600 - 1899
      expect(getEloTier(1899).tier).toBe('Expert');
      expect(getEloTier(1600).tier).toBe('Expert');

      // Specialist: 1400 - 1599
      expect(getEloTier(1599).tier).toBe('Specialist');
      expect(getEloTier(1400).tier).toBe('Specialist');

      // Apprentice: <= 1399
      expect(getEloTier(1399).tier).toBe('Apprentice');
      expect(getEloTier(1000).tier).toBe('Apprentice');
      expect(getEloTier(500).tier).toBe('Apprentice');
      expect(getEloTier(-100).tier).toBe('Apprentice');
    });

    it('provides complete tier styling metadata for each tier', () => {
      for (const tierMeta of ELO_TIERS) {
        expect(tierMeta.tier).toBeDefined();
        expect(tierMeta.color).toBeDefined();
        expect(tierMeta.className).toMatch(/^elo-tier-/);
      }
    });

    it('safely handles non-finite or missing ratings with sensible defaults', () => {
      // Defaults to 1500 -> Specialist
      expect(getEloTier(null).tier).toBe('Specialist');
      expect(getEloTier(undefined).tier).toBe('Specialist');
      expect(getEloTier(NaN).tier).toBe('Specialist');
      expect(getEloTier('invalid').tier).toBe('Specialist');
    });

    it('maps legacy difficulty 1-10 to target ELO ratings', () => {
      // 950 + d * 150
      expect(difficultyToTargetElo(1)).toBe(1100);
      expect(difficultyToTargetElo(2)).toBe(1250);
      expect(difficultyToTargetElo(5)).toBe(1700);
      expect(difficultyToTargetElo(7)).toBe(2000);
      expect(difficultyToTargetElo(10)).toBe(2450);
    });

    it('clamps legacy difficulty above 10 and falls back to 1600 for values below 1', () => {
      expect(difficultyToTargetElo(15)).toBe(2450);
      expect(difficultyToTargetElo(0.5)).toBe(1600);
    });

    it('falls back to 1600 for invalid or unrated legacy problems', () => {
      expect(difficultyToTargetElo(null)).toBe(1600);
      expect(difficultyToTargetElo(undefined)).toBe(1600);
      expect(difficultyToTargetElo(NaN)).toBe(1600);
      expect(difficultyToTargetElo(0)).toBe(1600);
      expect(difficultyToTargetElo(-5)).toBe(1600);
      expect(difficultyToTargetElo('unrated')).toBe(1600);
    });
  });

  describe('Surrender & Edge-Case Penalties Integration', () => {
    it('applies full 0.0 actual score when user surrenders despite unlocking all 3 hints', () => {
      const surrendered = calculateEloUpdate({
        solverElo: 1600,
        problemElo: 1600,
        solverSolveCount: 5,
        problemAttempts: 2,
        isCorrect: false, // surrendered or failed
        hintsUsed: 3,
        attemptsCount: 3,
      });

      expect(surrendered.actualScore).toBe(0.0);
      expect(surrendered.deltaSolver).toBeLessThan(0);
      expect(surrendered.deltaProblem).toBeGreaterThan(0);
      expect(surrendered.newSolverElo).toBe(1600 + surrendered.deltaSolver);
      expect(surrendered.newProblemElo).toBe(1600 + surrendered.deltaProblem);
    });

    it('caps the author penalty when target difficulty is severely miscalibrated', () => {
      // Problem target: difficulty 5 -> 1700 ELO
      const targetElo = difficultyToTargetElo(5);
      expect(targetElo).toBe(1700);

      // But testsolvers empirically calibrated it at 2200 (much harder than author thought)
      const authorElo = calculateAuthorElo({
        endorsementsCount: 2,
        averageCreativity: 5.0,
        targetElo,
        calibratedElo: 2200,
      });

      // Bounded within ±5 per problem: 1500 - 5 = 1495
      expect(authorElo).toBe(1495);
    });
  });
});
