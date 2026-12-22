import { describe, expect, it } from 'vitest';

import { countProblemsByTag } from '../lib/tagCounts.js';

describe('countProblemsByTag', () => {
  it('counts each problem once per tag and normalizes casing', () => {
    const result = countProblemsByTag([
      { topics: ['Algebra', 'Geometry', 'algebra'] },
      { topics: ['Algebra'] },
      { topics: ['Number Theory', ' Geometry '] },
      { topics: [] },
      {},
    ]);

    expect(result.counts).toEqual({
      algebra: 2,
      geometry: 2,
      'number theory': 1,
    });
    expect(result.totalProblems).toBe(5);
    expect(result.taggedProblems).toBe(3);
  });

  it('returns an empty map for an empty bank', () => {
    expect(countProblemsByTag([])).toEqual({
      counts: {},
      totalProblems: 0,
      taggedProblems: 0,
    });
    expect(countProblemsByTag(null).counts).toEqual({});
  });
});