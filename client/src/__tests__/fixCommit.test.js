import { describe, expect, it } from 'vitest';
import { fixCommitPayload } from '../v2/lib/fixCommit.js';

const base = {
  problem: { id: 'p1', updatedAt: '2026-11-22T20:32:00Z' },
  statement: 'Find x.',
  solution: 'The proof.',
  answer: '42',
  difficulty: 6,
  topics: ['Algebra'],
  commitMessage: 'Fix the statement',
};

describe('fix commit payload', () => {
  it('sends the answer and solution when the editor could read them', () => {
    expect(fixCommitPayload(base)).toEqual({
      latex: 'Find x.',
      difficulty: '6',
      quality: '6',
      topics: ['Algebra'],
      commitMessage: 'Fix the statement',
      baseUpdatedAt: '2026-11-22T20:32:00Z',
      solution: 'The proof.',
      answer: '42',
    });
  });

  it('leaves out the key fields when blind review hid them', () => {
    const payload = fixCommitPayload({
      ...base,
      problem: { ...base.problem, solutionHidden: true },
      solution: '',
      answer: '',
    });
    expect(payload).not.toHaveProperty('solution');
    expect(payload).not.toHaveProperty('answer');
    expect(payload.latex).toBe('Find x.');
    expect(payload.topics).toEqual(['Algebra']);
  });
});
