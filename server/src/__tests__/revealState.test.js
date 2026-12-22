import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearRevealedForTest,
  isRevealed,
  markRevealed,
} from '../lib/revealState.js';
import { scopeScoutContext } from '../lib/scoutContext.js';

const row = (overrides = {}) => ({
  id: 'p-1',
  organizationId: 'org-a',
  displayId: 'A-1',
  latex: 'Find the value of $x$.',
  answer: '42',
  solution: 'SECRET SOLUTION',
  topics: ['Algebra'],
  stage: 'Ready',
  difficulty: '4',
  eloRating: 1500,
  authorId: 'author-1',
  examProblemAssignments: [],
  ...overrides,
});

const db = (problem = row()) => ({
  problem: {
    findFirst: vi.fn(async ({ where } = {}) =>
      where?.organizationId === problem.organizationId && where?.id === problem.id ? problem : null
    ),
    findMany: vi.fn(async () => [problem]),
  },
});

beforeEach(() => {
  clearRevealedForTest();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('server reveal state', () => {
  it('scopes a reveal to the account, workspace, problem and field', () => {
    markRevealed('u-1', 'org-a', 'p-1', ['answer']);
    expect(isRevealed('u-1', 'org-a', 'p-1', 'answer')).toBe(true);
    expect(isRevealed('u-1', 'org-a', 'p-1', 'solution')).toBe(false);
    expect(isRevealed('u-1', 'org-b', 'p-1', 'answer')).toBe(false);
    expect(isRevealed('u-2', 'org-a', 'p-1', 'answer')).toBe(false);
    expect(isRevealed('u-1', 'org-a', 'p-2', 'answer')).toBe(false);
  });

  it('forgets a reveal after the six-hour session window', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
    markRevealed('u-1', 'org-a', 'p-1', ['solution']);
    expect(isRevealed('u-1', 'org-a', 'p-1', 'solution')).toBe(true);
    vi.advanceTimersByTime(6 * 60 * 60 * 1000 + 1000);
    expect(isRevealed('u-1', 'org-a', 'p-1', 'solution')).toBe(false);
  });

  it('returns only the field the member opened, even to the author', async () => {
    const membership = { userId: 'author-1', role: 'author' };
    const context = { page: '/problem/p-1', problemId: 'p-1' };
    const before = await scopeScoutContext(db(), {
      organizationId: 'org-a', membership, context,
    });
    expect(before.problem.answer).toBeUndefined();
    expect(before.problem.solution).toBeUndefined();
    expect(before.answerRevealed).toBe(false);
    expect(before.solutionRevealed).toBe(false);

    markRevealed('author-1', 'org-a', 'p-1', ['answer']);
    const after = await scopeScoutContext(db(), {
      organizationId: 'org-a', membership, context,
    });
    expect(after.problem.answer).toBe('42');
    expect(after.problem.solution).toBeUndefined();
    expect(after.answerRevealed).toBe(true);
    expect(after.solutionRevealed).toBe(false);
  });

  it('suppresses both fields on a review page and exempts the editor', async () => {
    const membership = { userId: 'author-1', role: 'author' };
    markRevealed('author-1', 'org-a', 'p-1', ['answer', 'solution']);
    const review = await scopeScoutContext(db(), {
      organizationId: 'org-a',
      membership,
      context: { page: '/feedback/p-1', reviewActive: true, problemId: 'p-1' },
    });
    expect(review.problem?.solution).toBeUndefined();
    expect(review.problem?.answer).toBeUndefined();
    expect(review.solutionRevealed).toBe(false);

    const editor = await scopeScoutContext(db(), {
      organizationId: 'org-a',
      membership,
      context: { page: '/write', problemId: 'p-1' },
    });
    expect(editor.problem.answer).toBe('42');
    expect(editor.problem.solution).toBe('SECRET SOLUTION');
  });
});
