import { describe, it, expect } from 'vitest';
import { rankProblemMatches } from '../v2/lib/problemSearch.js';

const bank = [
  { code: 'I-0014', topic: 'Combinatorics', stage: 'Endorsed' },
  { code: 'I-0001', topic: 'Algebra', stage: 'Idea' },
  { code: 'BO-0002', topic: 'Algebra', stage: 'Needs Review' },
  { code: 'FM-0001', topic: 'Geometry', stage: 'Draft' },
];

describe('exam picker problem search', () => {
  it('ranks a real ID first and tolerates a dropped dash', () => {
    expect(rankProblemMatches(bank, 'i0014')[0].code).toBe('I-0014');
  });

  it('matches every topic, not just the first row label', () => {
    expect(
      rankProblemMatches([{ code: 'X-1', topics: ['Number Theory', 'Algebra'] }], 'algebra').map(
        (problem) => problem.code
      )
    ).toEqual(['X-1']);
  });

  it('matches a stored stage so a director can ask for review work', () => {
    expect(rankProblemMatches(bank, 'endorsed').map((problem) => problem.code)).toEqual(['I-0014']);
    expect(rankProblemMatches(bank, 'needs review').map((problem) => problem.code)).toEqual([
      'BO-0002',
    ]);
  });

  it('matches statement text from the bank row and keeps unrelated rows out', () => {
    expect(
      rankProblemMatches([{ code: 'Y-7', title: 'A set has 6 elements.' }], 'elements').map(
        (problem) => problem.code
      )
    ).toEqual(['Y-7']);
    expect(rankProblemMatches(bank, 'circumference')).toEqual([]);
  });
});
