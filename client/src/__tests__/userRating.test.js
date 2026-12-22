// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { combinedRatingOf } from '../v2/domain/rating.js';

describe("the member rating the footer shows", () => {
  it("averages the solver and author ratings the session carries", () => {
    expect(combinedRatingOf({ solverElo: 1518, authorElo: 1518 })).toBe(1518);
    expect(combinedRatingOf({ solverElo: 1500, authorElo: 1600 })).toBe(1550);
    expect(combinedRatingOf({ solverElo: 1588, authorElo: 918 })).toBe(1253);
  });

  it("prefers an explicit combinedElo and ignores a zero placeholder", () => {
    expect(combinedRatingOf({ combinedElo: 1623, solverElo: 1, authorElo: 2 })).toBe(1623);
    expect(combinedRatingOf({ combinedElo: 0, solverElo: 1518, authorElo: 1518 })).toBe(1518);
  });

  it("keeps a stale rating on the shared 800-2800 ladder", () => {
    expect(combinedRatingOf({ combinedElo: 3165 })).toBe(2800);
    expect(combinedRatingOf({ solverElo: 2900, authorElo: 2800 })).toBe(2800);
    expect(combinedRatingOf({ solverElo: 600, authorElo: 600 })).toBe(800);
  });

  it("reads one-sided and missing ratings without inventing a number", () => {
    expect(combinedRatingOf({ solverElo: 1518 })).toBe(1518);
    expect(combinedRatingOf({ authorElo: 1518 })).toBe(1518);
    expect(combinedRatingOf({})).toBe(null);
    expect(combinedRatingOf(null)).toBe(null);
  });

  it("is not shown in the name-only account footer", () => {
    const app = readFileSync("src/v2/App.jsx", "utf8");
    expect(app.length).toBeGreaterThan(1000);
    expect(app).not.toContain("combinedRatingOf(user)");
    expect(app).not.toContain("ratingLabel");
    const menu = readFileSync("src/v2/shell/AccountMenu.jsx", "utf8");
    expect(menu).not.toContain("ratingLabel");
  });
});
