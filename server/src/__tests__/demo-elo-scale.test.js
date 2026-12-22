import { describe, expect, it } from 'vitest';
import { DEMO_ARCHIVED, DEMO_PROBLEMS, demoEloForDifficulty } from '../lib/demoData.js';

describe('demo problem Elo sits on the difficulty scale', () => {
  it('maps 1–10 difficulty across 800–2800', () => {
    expect(demoEloForDifficulty(1)).toBe(800);
    expect(demoEloForDifficulty(3)).toBe(1244);
    expect(demoEloForDifficulty(6)).toBe(1911);
    expect(demoEloForDifficulty(10)).toBe(2800);
    expect(demoEloForDifficulty(null)).toBe(null);
  });

  it('keeps every rated demo problem near its difficulty band', () => {
    const rated = [...DEMO_PROBLEMS, ...DEMO_ARCHIVED].filter((problem) =>
      Number.isFinite(Number(problem.eloRating))
    );
    expect(rated.length).toBeGreaterThan(0);
    for (const problem of rated) {
      const baseline = demoEloForDifficulty(problem.difficulty);
      expect(
        Math.abs(problem.eloRating - baseline),
        `${problem.displayId} difficulty ${problem.difficulty}: ${problem.eloRating} vs ${baseline}`
      ).toBeLessThanOrEqual(150);
    }
  });
});
