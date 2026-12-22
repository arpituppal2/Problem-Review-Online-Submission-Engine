import { describe, it, expect, vi } from 'vitest';
import { runEloRecalibrationTick, startContinuousEloRecalibrationWorker } from '../lib/continuousEloWorker.js';

describe('continuousEloWorker', () => {
  it('gracefully skips if prisma is not ready', async () => {
    const result = await runEloRecalibrationTick(null);
    expect(result.skipped).toBe(true);
  });

  it('recalibrates uncalibrated legacy problems and users in batches', async () => {
    const mockProblems = [
      {
        id: 'p1',
        displayId: 'I-0001',
        latex: 'Prove that $x^2 + y^2 = z^2$ has infinitely many primitive integer solutions.',
        difficulty: 6,
        eloConfidence: 0.0,
        eloAttempts: 0,
        feedbacks: [],
        author: { id: 'u1', solverElo: 1500, authorElo: 1500 },
      },
    ];

    const mockUsers = [
      {
        id: 'u1',
        solverElo: 1500,
        authorElo: 1500,
        eloHistory: [],
        problems: [
          {
            id: 'p1',
            displayId: 'I-0001',
            latex: 'Prove that $x^2 + y^2 = z^2$ has infinitely many primitive integer solutions.',
            eloRating: 1680,
            feedbacks: [],
          },
        ],
        feedbacks: [],
      },
    ];

    const updatedProblems = [];
    const updatedUsers = [];

    const mockPrisma = {
      problem: {
        findMany: vi.fn().mockResolvedValue(mockProblems),
        update: vi.fn().mockImplementation(({ where, data }) => {
          updatedProblems.push({ where, data });
          return Promise.resolve({ ...mockProblems[0], ...data });
        }),
      },
      user: {
        findMany: vi.fn().mockResolvedValue(mockUsers),
        update: vi.fn().mockImplementation(({ where, data }) => {
          updatedUsers.push({ where, data });
          return Promise.resolve({ ...mockUsers[0], ...data });
        }),
      },
    };

    const res = await runEloRecalibrationTick(mockPrisma, { batchSize: 5 });
    expect(res.problemsUpdated).toBe(1);
    expect(res.usersUpdated).toBe(1);
    expect(updatedProblems.length).toBe(1);
    expect(updatedProblems[0].where.id).toBe('p1');
    expect(updatedProblems[0].data.eloRating).toBeGreaterThan(1000);
    expect(updatedProblems[0].data.eloConfidence).toBeGreaterThan(0.1);

    expect(updatedUsers.length).toBe(1);
    expect(updatedUsers[0].where.id).toBe('u1');
    expect(updatedUsers[0].data.authorElo).toBeGreaterThan(1000);
    expect(Array.isArray(updatedUsers[0].data.eloHistory)).toBe(true);
  });

  it('starts worker with timer and runs without errors', () => {
    const mockPrisma = {
      problem: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([]) },
    };

    const handle = startContinuousEloRecalibrationWorker(mockPrisma, {
      initialDelayMs: 100000,
      intervalMs: 100000,
    });
    expect(handle.initial).toBeDefined();
    expect(handle.timer).toBeDefined();
    clearTimeout(handle.initial);
    clearInterval(handle.timer);
  });
});
