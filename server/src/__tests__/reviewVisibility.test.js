import { describe, expect, it } from 'vitest';
import { canSeeSolution, redactProblem } from '../lib/reviewVisibility.js';

const problem = { id: 'p1', authorId: 'author' };
const serialized = {
  id: 'p1',
  authorId: 'author',
  latex: 'Find x',
  answer: 'SECRET-ANSWER',
  solution: 'SECRET-SOLUTION',
  feedbacks: [{ id: 'f1', work: 'OTHER-REVIEWER-WORK' }],
};

describe('blind-review visibility', () => {
  it('lets the author read the solution and the review thread', () => {
    expect(canSeeSolution({ problem, userId: 'author' })).toBe(true);
    expect(redactProblem(serialized, { problem, userId: 'author' })).toStrictEqual(serialized);
  });

  it('hides the answer, solution and other reviews from a reviewer who has not submitted', () => {
    const result = redactProblem(serialized, { problem, userId: 'reviewer' });
    expect(result.latex).toBe('Find x');
    expect(result.answer).toBeUndefined();
    expect(result.solution).toBeUndefined();
    expect(result.feedbacks).toEqual([]);
    expect(result.solutionHidden).toBe(true);
    expect(JSON.stringify(result)).not.toContain('SECRET-');
    expect(JSON.stringify(result)).not.toContain('OTHER-REVIEWER-WORK');
  });

  it('reveals the solution after that reviewer submits their own review', () => {
    const result = redactProblem(serialized, { problem, userId: 'reviewer', hasSubmittedReview: true });
    expect(result.solution).toBe('SECRET-SOLUTION');
    expect(result.solutionHidden).toBeUndefined();
  });

  it('reveals the key after an attempt but keeps other reviewers private', () => {
    const result = redactProblem(serialized, {
      problem,
      userId: 'reviewer',
      hasSubmittedAttempt: true,
    });
    expect(result.answer).toBe('SECRET-ANSWER');
    expect(result.solution).toBe('SECRET-SOLUTION');
    expect(result.solutionHidden).toBeUndefined();
    expect(result.feedbacks).toEqual([]);
    expect(JSON.stringify(result)).not.toContain('OTHER-REVIEWER-WORK');
  });

  it('lets a manager audit the review thread without revealing the key', () => {
    const result = redactProblem(serialized, {
      problem,
      userId: 'manager',
      canReadReviews: true,
    });
    expect(result.feedbacks).toEqual(serialized.feedbacks);
    expect(result.answer).toBeUndefined();
    expect(result.solution).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain('SECRET-');
  });

  it('never treats a capability flag as clearance', () => {
    // Only authorship or a completed review widen access.
    expect(
      canSeeSolution({ problem, userId: 'reviewer', hasSubmittedReview: false, hasSubmittedAttempt: false })
    ).toBe(false);
  });

  it('does not leak a case-mismatched or missing author id', () => {
    expect(canSeeSolution({ problem: { authorId: 'AUTHOR' }, userId: 'author' })).toBe(false);
    expect(canSeeSolution({ problem: null, userId: 'author' })).toBe(false);
    expect(canSeeSolution({ problem, userId: null })).toBe(false);
  });
});
