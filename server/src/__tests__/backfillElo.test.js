import { describe, it, expect } from 'vitest';
import {
  calibrateProblemWithAi,
  calibratePersonWithAi,
  executeTwoPassEloBackfill,
} from '../lib/backfillEloEngine.js';

describe('AI Two-Pass ELO Backfill Engine', () => {
  describe('Pass 1: Problem AI Calibration', () => {
    it('calibrates continuous non-discrete rating from difficulty and LaTeX symbols', () => {
      const problem = {
        id: 'test-prob-1',
        displayId: 'P-101',
        difficulty: '7',
        latex: '\\sum_{k=1}^n \\binom{n}{k} \\gcd(k, n) \\equiv 0 \\pmod{p}',
      };

      const result = calibrateProblemWithAi(problem, { authorElo: 1700 });
      expect(result.id).toBe('test-prob-1');
      expect(result.eloRating).toBeGreaterThan(1800);
      expect(result.eloRating).toBeLessThan(2500);
      // Ensure continuous non-discrete rating (not a round 250 multiple)
      expect(result.eloRating % 250).not.toBe(0);
      expect(result.isProvisional).toBe(true);
      expect(result.eloConfidence).toBeGreaterThanOrEqual(0.45);
    });

    it('replays feedback solve attempts chronologically to refine empirical ELO', () => {
      const problem = {
        id: 'test-prob-2',
        displayId: 'P-102',
        difficulty: '5',
        latex: 'Let ABC be a triangle with circumcenter O.',
        feedbacks: [
          { isEndorsement: true, resolved: true, user: { solverElo: 1600 } },
          { isEndorsement: true, resolved: true, user: { solverElo: 1650 } },
          { isEndorsement: true, resolved: true, user: { solverElo: 1700 } },
        ],
      };

      const result = calibrateProblemWithAi(problem);
      expect(result.eloAttempts).toBe(3);
      expect(result.isProvisional).toBe(false);
      expect(result.eloConfidence).toBeGreaterThanOrEqual(0.5);
    });
  });

  describe('Pass 2: Person AI Calibration', () => {
    it('calibrates author, solver, and combined continuous ELO from newly calibrated problems', () => {
      const user = {
        id: 'user-alice',
        firstName: 'Alice',
        lastName: 'Chen',
        solverElo: 1500,
        authorElo: 1500,
      };

      const calibratedProblems = [
        {
          id: 'p1',
          authorId: 'user-alice',
          difficulty: '6',
          quality: '7',
          eloRating: 1842,
          feedbacks: [{ isEndorsement: true, userId: 'other-user' }],
        },
        {
          id: 'p2',
          authorId: 'user-alice',
          difficulty: '8',
          quality: '8',
          eloRating: 2218,
          feedbacks: [{ isEndorsement: true, userId: 'other-user' }],
        },
        {
          id: 'p3',
          authorId: 'other-author',
          eloRating: 1650,
          feedbacks: [{ isEndorsement: true, resolved: true, userId: 'user-alice' }],
        },
      ];

      const result = calibratePersonWithAi(user, calibratedProblems, {
        historicalReviews: 5,
      });

      expect(result.id).toBe('user-alice');
      expect(result.problemsAuthored).toBe(2);
      expect(result.authorElo).toBeGreaterThan(1500);
      expect(result.solverElo).toBeGreaterThan(1500);
      expect(result.combinedElo).toBe(Math.round((result.authorElo + result.solverElo) / 2));
      expect(result.eloHistory.length).toBeGreaterThan(0);
      expect(result.eloHistory[result.eloHistory.length - 1].reason).toContain('AI Two-Pass');
    });
  });

  describe('Full Pipeline Execution', () => {
    it('executes two-pass backfill sequentially on in-memory dataset', async () => {
      const mockState = {
        problems: {
          current: [
            { id: 'prob-1', displayId: 'P-1', difficulty: '4', latex: 'Simple problem', authorId: 'u1' },
            { id: 'prob-2', displayId: 'P-2', difficulty: '8', latex: '\\int_0^1 \\sum x^n dx', authorId: 'u2' },
          ],
        },
        archived: { current: [] },
        hall: { current: [] },
        users: {
          current: [
            { id: 'u1', firstName: 'Author', lastName: 'One', solverElo: 1500, authorElo: 1500 },
            { id: 'u2', firstName: 'Author', lastName: 'Two', solverElo: 1500, authorElo: 1500 },
          ],
        },
      };

      const progressLogs = [];
      const result = await executeTwoPassEloBackfill({
        inMemoryState: mockState,
        onProgress: (msg) => progressLogs.push(msg),
      });

      expect(result.success).toBe(true);
      expect(result.problemsCalibrated).toBe(2);
      expect(result.personsCalibrated).toBe(2);

      // Verify Pass 1 ran before Pass 2
      const pass1Idx = progressLogs.findIndex((log) => log.includes('PASS 1'));
      const pass2Idx = progressLogs.findIndex((log) => log.includes('PASS 2'));
      expect(pass1Idx).toBeGreaterThanOrEqual(0);
      expect(pass2Idx).toBeGreaterThan(pass1Idx);

      // Verify problems were updated with continuous ratings
      expect(mockState.problems.current[0].eloRating).toBeGreaterThan(1000);
      expect(mockState.problems.current[1].eloRating).toBeGreaterThan(2000);

      // Verify users were updated with continuous ratings
      expect(mockState.users.current[0].combinedElo).toBeGreaterThan(1000);
      expect(mockState.users.current[1].combinedElo).toBeGreaterThan(1000);
    });
  });
});
