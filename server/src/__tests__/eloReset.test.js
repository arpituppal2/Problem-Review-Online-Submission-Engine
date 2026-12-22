// Platform Elo reset: the plan is pure, a dry run writes nothing, and an author
// whose work has never been reviewed is still rated from their own problems.

import { describe, expect, it, vi } from 'vitest';
import { planEloReset, resetAllElo, RESET_REASON } from '../lib/eloReset.js';

// eloReset holds privilegedDb at module load; the test always injects its own db.
vi.mock('../lib/db.js', () => ({ default: {}, privilegedDb: null }));

vi.mock('../lib/security.js', () => ({
  readEncrypted: (_row, _plain, _cipher, fallback) => fallback,
}));

const day = (n) => new Date(`2026-01-0${n}T00:00:00.000Z`);

const PROBLEMS = [
  {
    id: 'p1',
    authorId: 'author-a',
    difficulty: 4,
    latex: 'Find $x$ if $x+1=2$.',
    answer: '1',
    subtasks: [],
    createdAt: day(1),
    feedbacks: [],
  },
  {
    id: 'p2',
    authorId: 'author-a',
    difficulty: 7,
    latex: 'Prove that $\\sqrt{2}$ is irrational.',
    answer: '',
    subtasks: [],
    createdAt: day(2),
    feedbacks: [],
  },
  {
    id: 'p3',
    authorId: 'author-b',
    difficulty: 6,
    latex: 'How many primes are below $100$?',
    answer: '25',
    subtasks: [],
    createdAt: day(3),
    feedbacks: [
      {
        id: 'f1',
        problemId: 'p3',
        userId: 'solver-c',
        answer: '25',
        isEndorsement: false,
        ratings: { creativity: 6, quality: 7 },
        timeSpent: 600,
        hintsUsed: 0,
        createdAt: day(4),
      },
    ],
  },
];

const USERS = [
  { id: 'author-a', eloHistory: [{ timestamp: day(1).toISOString(), solverElo: 1500, authorElo: 1500, reason: 'seed' }] },
  { id: 'author-b', eloHistory: [] },
  { id: 'solver-c', eloHistory: [] },
];

function fakeDb() {
  const writes = { problems: [], users: [] };
  const db = {
    problem: { findMany: vi.fn(async () => PROBLEMS) },
    user: { findMany: vi.fn(async () => USERS) },
    $transaction: vi.fn(async (fn) =>
      fn({
        problem: {
          update: async ({ where, data }) => writes.problems.push({ id: where.id, ...data }),
        },
        user: { update: async ({ where, data }) => writes.users.push({ id: where.id, ...data }) },
      })
    ),
  };
  return { db, writes };
}

describe('planEloReset', () => {
  it('plans every problem and rates authors from their own problems', () => {
    const plan = planEloReset({ problems: PROBLEMS, feedbacks: PROBLEMS[2].feedbacks, users: USERS });

    expect(plan.problems).toHaveLength(3);
    expect(plan.counts.graded).toBe(1);

    const authorA = plan.users.find((user) => user.id === 'author-a');
    expect(authorA.problemsAuthored).toBe(2);
    expect(authorA.authorElo).toBeGreaterThanOrEqual(800);
  });
});

describe('resetAllElo', () => {
  it('rates every problem and every person, including authors nobody reviewed', async () => {
    const { db, writes } = fakeDb();
    const result = await resetAllElo({ db });

    expect(result.dryRun).toBe(false);
    expect(result.problems).toBe(3);
    expect(result.authorsRated).toBe(2);
    expect(result.graded).toBe(1);
    expect(result.ungraded).toBe(0);
    expect(writes.problems).toHaveLength(3);

    // The author with no reviews still gets a rating written from their work.
    const authorA = writes.users.find((row) => row.id === 'author-a');
    expect(authorA.authorElo).toBeGreaterThanOrEqual(800);
    expect(authorA.eloHistory).toHaveLength(2);
    expect(authorA.eloHistory.at(-1).reason).toBe(RESET_REASON);

    // The solver who solved a 1800-ish problem from 1500 gains rating.
    const solverC = writes.users.find((row) => row.id === 'solver-c');
    expect(solverC.solverElo).toBeGreaterThan(1500);
    expect(solverC.solverElo).toBeLessThan(1600);
  });

  it('previews without writing and lands on the same numbers twice', async () => {
    const { db, writes } = fakeDb();
    const preview = await resetAllElo({ db, dryRun: true });

    expect(preview.dryRun).toBe(true);
    expect(preview.problems).toBe(3);
    expect(preview.usersUpdated).toBe(0);
    expect(writes.problems).toHaveLength(0);
    expect(writes.users).toHaveLength(0);

    await resetAllElo({ db });
    await resetAllElo({ db });

    const first = writes.problems.slice(0, 3);
    const second = writes.problems.slice(3, 6);
    expect(second).toEqual(first);
  });
});
