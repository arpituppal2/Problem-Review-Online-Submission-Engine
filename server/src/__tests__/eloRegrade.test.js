import { describe, expect, it } from 'vitest';
import { gradeReview, regradeAll } from '../lib/eloRegrade.js';

const t = (min) => new Date(Date.UTC(2026, 0, 1, 0, min)).toISOString();

const data = () => ({
  users: [{ id: 'author' }, { id: 'alice' }, { id: 'bob' }],
  problems: [
    { id: 'p1', authorId: 'author', difficulty: 4, latex: 'Find $x$.', answer: '\\frac{1}{2}', createdAt: t(0) },
    { id: 'p2', authorId: 'author', difficulty: 7, latex: 'Prove it.', answer: '', createdAt: t(1) },
  ],
  feedbacks: [
    { id: 'f1', problemId: 'p1', userId: 'alice', answer: ' \\frac{1}{2} ', ratings: { creativity: 8 }, createdAt: t(2) },
    { id: 'f2', problemId: 'p1', userId: 'bob', answer: '3', ratings: { creativity: 6 }, isEndorsement: true, createdAt: t(3) },
    { id: 'f3', problemId: 'p2', userId: 'alice', answer: 'proof', ratings: { scout: { verdict: 'partial' } }, createdAt: t(4) },
    { id: 'f4', problemId: 'p2', userId: 'bob', answer: 'proof', ratings: {}, createdAt: t(5) },
  ],
});

describe('regradeAll', () => {
  it('grades by Scout verdict first, then the answer key, else leaves the review ungraded', () => {
    const p1 = { answer: '\\frac{1}{2}' };
    expect(gradeReview({ answer: '1/2', ratings: { scout: { verdict: 'correct' } } }, p1)).toBe('correct');
    expect(gradeReview({ answer: '$\\frac{1}{2}$' }, p1)).toBe('correct');
    expect(gradeReview({ answer: '2' }, p1)).toBe('wrong');
    expect(gradeReview({ answer: 'x' }, { answer: '' })).toBeNull();
    expect(gradeReview({ answer: 'x' }, { answer: '5', subtasks: [{ answer: '5' }] })).toBeNull();
  });

  it('replays from scratch, moves ratings only on graded reviews, and is repeatable', () => {
    const first = regradeAll(data());
    expect(first.counts).toEqual({ graded: 3, ungraded: 1, byVerdict: { correct: 1, partial: 1, wrong: 1 } });

    const user = (id) => first.users.find((u) => u.id === id);
    expect(user('alice').solverElo).toBeGreaterThan(1500);
    expect(user('bob').solverElo).toBeLessThan(1500);
    expect(user('alice').eloHistory).toHaveLength(2);
    expect(user('bob').eloHistory).toHaveLength(1);

    const p1 = first.problems.find((p) => p.id === 'p1');
    expect(p1).toMatchObject({ eloAttempts: 2, endorsements: 1, solveCount: 1, ratingAverages: { creativity: 7 } });
    expect(first.problems.find((p) => p.id === 'p2').eloAttempts).toBe(1);
    expect(user('author').authorElo).not.toBe(1500);

    expect(regradeAll(data())).toEqual(first);
  });

  it('does not depend on input order', () => {
    const shuffled = data();
    shuffled.feedbacks.reverse();
    shuffled.problems.reverse();
    expect(regradeAll(shuffled)).toEqual(regradeAll(data()));
  });
});
