import { describe, it, expect } from 'vitest';
import { canSeeSolution, filterProblemForViewer, gradeLabel } from '../blindReview.js';

const problem = {
  id: 'p1',
  authorId: 'author',
  solution: 'secret solution',
  hints: ['hint'],
  answer: '42',
  answerKey: '42',
  feedbacks: [{ id: 'f1', userId: 'other', text: 'todo' }],
  attempts: [
    { userId: 'other', work: 'theirs' },
    { userId: 'me', work: 'mine' },
  ],
};

describe('canSeeSolution', () => {
  it('allows the author always', () => {
    expect(
      canSeeSolution({
        userId: 'author',
        problem,
        inReviewSession: true,
        hasSubmittedAttempt: false,
        seeSolutions: 'No',
      })
    ).toBe(true);
  });

  it('blocks reviewers in session before attempt even with seeSolutions Any', () => {
    expect(
      canSeeSolution({
        userId: 'me',
        problem,
        inReviewSession: true,
        hasSubmittedAttempt: false,
        seeSolutions: 'Any',
      })
    ).toBe(false);
  });

  it('allows after submitted attempt when seeSolutions is Any', () => {
    expect(
      canSeeSolution({
        userId: 'me',
        problem,
        inReviewSession: true,
        hasSubmittedAttempt: true,
        seeSolutions: 'Any',
      })
    ).toBe(true);
  });

  it('denies Own for non-authors outside review', () => {
    expect(
      canSeeSolution({
        userId: 'me',
        problem,
        hasSubmittedAttempt: false,
        seeSolutions: 'Own',
      })
    ).toBe(false);
  });
});

describe('filterProblemForViewer', () => {
  it('strips solution hints answer and others feedback before attempt', () => {
    const filtered = filterProblemForViewer(problem, {
      userId: 'me',
      inReviewSession: true,
      hasSubmittedAttempt: false,
      seeSolutions: 'Any',
    });
    expect(filtered.solution).toBeNull();
    expect(filtered.hints).toBeNull();
    expect(filtered.answer).toBeNull();
    expect(filtered.answerKey).toBeNull();
    expect(filtered.feedbacks).toEqual([]);
    expect(filtered.attempts).toEqual([{ userId: 'me', work: 'mine' }]);
  });

  it('passes through when allowed', () => {
    const filtered = filterProblemForViewer(problem, {
      userId: 'author',
      seeSolutions: 'No',
    });
    expect(filtered.solution).toBe('secret solution');
    expect(filtered.feedbacks).toHaveLength(1);
  });
});

describe('gradeLabel', () => {
  it('formats word plus fraction without deltas', () => {
    expect(gradeLabel(0.35)).toBe('Partial · 0.35');
    expect(gradeLabel(1)).toBe('Correct · 1.00');
    expect(gradeLabel(0)).toBe('Incorrect · 0.00');
  });
});
