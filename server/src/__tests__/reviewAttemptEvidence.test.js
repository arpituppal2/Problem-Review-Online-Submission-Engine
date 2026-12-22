import { describe, expect, it } from 'vitest';
import { attachReviewAttempts } from '../lib/reviewAttemptEvidence.js';

describe('attachReviewAttempts', () => {
  it('attaches each reviewer’s answer, work, grade and status', () => {
    const feedbacks = [{ id: 'f1', userId: 'reviewer-1' }];
    const attempts = [
      {
        userId: 'reviewer-1',
        answer: '289',
        work: 'Checked the congruences, then squared 17.',
        score: 1,
        status: 'graded',
      },
    ];

    expect(attachReviewAttempts(feedbacks, attempts)).toEqual([
      {
        id: 'f1',
        userId: 'reviewer-1',
        attempt: {
          answer: '289',
          work: 'Checked the congruences, then squared 17.',
          score: 1,
          status: 'graded',
        },
      },
    ]);
  });

  it('keeps an incorrect attempt with its fractional score', () => {
    const [row] = attachReviewAttempts(
      [{ id: 'f1', userId: 'reviewer-2' }],
      [{ userId: 'reviewer-2', answer: '41', work: 'Arithmetic slip.', score: 0.2 }]
    );

    expect(row.attempt.score).toBe(0.2);
    expect(row.attempt.answer).toBe('41');
  });

  it('leaves reviews without an attempt untouched', () => {
    const feedbacks = [
      { id: 'f1', userId: 'reviewer-1' },
      { id: 'f2', userId: 'reviewer-2' },
    ];
    const result = attachReviewAttempts(feedbacks, [{ userId: 'reviewer-1', answer: '1', score: 1 }]);

    expect(result[0].attempt.answer).toBe('1');
    expect(result[1]).toBe(feedbacks[1]);
  });

  it('returns the original rows when there is no attempt evidence', () => {
    const feedbacks = [{ id: 'f1', userId: 'reviewer-1' }];
    expect(attachReviewAttempts(feedbacks, [])).toBe(feedbacks);
  });
});
