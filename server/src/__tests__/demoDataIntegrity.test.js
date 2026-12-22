import { describe, expect, it } from 'vitest';
import {
  DEMO_ADMIN_STATS,
  DEMO_ARCHIVED,
  DEMO_EXAMS,
  DEMO_MY_FEEDBACK,
  DEMO_PROBLEMS,
  DEMO_USERS,
} from '../lib/demoData.js';

const problems = [...DEMO_PROBLEMS, ...DEMO_ARCHIVED];
const byId = new Map(problems.map((problem) => [problem.id, problem]));
const byDisplayId = new Map(problems.map((problem) => [problem.displayId, problem]));
const userIds = new Set(DEMO_USERS.map((user) => user.id));
const findProblem = (value) => byId.get(value) || byDisplayId.get(value) || null;

describe('demo seed integrity', () => {
  it('keeps every problem id and display id unique', () => {
    expect(new Set(problems.map((problem) => problem.id)).size).toBe(problems.length);
    expect(new Set(problems.map((problem) => problem.displayId)).size).toBe(problems.length);
  });

  it('only names authors and reviewers who exist in the roster', () => {
    const missing = [];
    for (const problem of problems) {
      if (!userIds.has(problem.authorId)) {
        missing.push(`${problem.displayId} author ${problem.authorId}`);
      }
      for (const review of problem.feedbacks || []) {
        const reviewerId = review.userId || review.reviewer?.id || review.user?.id;
        if (!userIds.has(reviewerId)) {
          missing.push(`${problem.displayId} reviewer ${reviewerId}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('places only seeded problems on the sample exams', () => {
    const missing = [];
    for (const exam of DEMO_EXAMS) {
      for (const slot of exam.slots || exam.problems || []) {
        const reference = typeof slot === 'string' ? slot : slot.problemId || slot.id;
        if (!findProblem(reference)) missing.push(`${exam.id}: ${reference}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("files every seeded 'Solved as' review against the problem's own key", () => {
    // These rows were hand-copied alongside the problems. When problems were
    // renumbered, several kept the answer of a neighbour: EF-0001's reviews
    // claimed 22 against a key of 6√3−3π, JK-0001 claimed 5 against 333, and
    // EF-0002 claimed 956 against 600. The review desk shows that answer, so
    // the demo reads as broken math rather than a stale fixture.
    const mismatched = [];
    for (const problem of problems) {
      for (const review of problem.feedbacks || []) {
        const match = String(review.feedback || '').match(/Solved as (.+?)\. The key checks out\./);
        if (!match) continue;
        if (match[1].trim() !== String(problem.answer || '').trim()) {
          mismatched.push(
            `${problem.displayId}: review solved as ${match[1]}, key is ${problem.answer}`
          );
        }
      }
    }
    expect(mismatched).toEqual([]);
  });

  it('writes seeded reviews as prose, not templates or raw LaTeX', () => {
    // A profile prints these notes verbatim, so a backslash or a “Solved as X”
    // template reads as a broken demo. Each solver note is also distinct: the
    // same sentence three times in one thread was the old fixture's tell.
    const problemsWithNotes = [];
    for (const problem of problems) {
      const notes = (problem.feedbacks || []).map((review) => String(review.feedback || ''));
      const templated = notes.filter((note) => /Solved as/.test(note));
      const rawLatex = notes.filter((note) => note.includes('\\'));
      expect(templated, `${problem.displayId} still has a templated review`).toEqual([]);
      expect(rawLatex, `${problem.displayId} prints raw LaTeX`).toEqual([]);
      const solverNotes = (problem.feedbacks || [])
        .filter((review) => !review.isEndorsement && String(review.answer || '') !== 'unresolved')
        .map((review) => String(review.feedback || ''));
      expect(new Set(solverNotes).size, `${problem.displayId} repeats a solver note`).toBe(
        solverNotes.length
      );
      if (notes.length) problemsWithNotes.push(problem.displayId);
    }
    expect(problemsWithNotes.length).toBeGreaterThan(15);
  });

  it("keeps the demo user's filed review on the problem it names", () => {
    for (const review of DEMO_MY_FEEDBACK) {
      const problem = findProblem(review.problemId);
      expect(problem).toBeTruthy();
      expect(review.answer).toBe(problem.answer);
    }
    const hexagonReview = DEMO_MY_FEEDBACK.find((review) => review.problemId === 'I-0008');
    expect(hexagonReview.feedback).toMatch(/hexagon/i);
  });

  it('derives the admin counters from the same seed', () => {
    expect(DEMO_ADMIN_STATS.totalUsers).toBe(DEMO_USERS.length);
    expect(DEMO_ADMIN_STATS.totalProblems).toBe(problems.length);
    expect(DEMO_ADMIN_STATS.totalExams).toBe(DEMO_EXAMS.length);
    expect(DEMO_ADMIN_STATS.totalFeedback).toBe(
      problems.reduce((sum, problem) => sum + (problem.feedbacks || []).length, 0) +
        DEMO_MY_FEEDBACK.length
    );
    expect(DEMO_ADMIN_STATS.pendingReview).toBe(
      problems.filter((problem) =>
        (problem.feedbacks || []).some((entry) => !entry.isEndorsement && !entry.resolved)
      ).length
    );
  });
});
