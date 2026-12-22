import { describe, expect, it } from 'vitest';
import {
  serializeExam,
  serializeFeedback,
  serializeProblem,
  serializeReviewAttempt,
} from '../lib/secureRecords.js';

const REVIEWER_ID = 'reviewer-1';
const createdAt = new Date('2026-11-01T10:00:00.000Z');
const gradedAt = new Date('2026-11-01T10:05:00.000Z');

const feedbackRow = {
  id: 'f1',
  problemId: 'p1',
  userId: REVIEWER_ID,
  feedback: 'Tighten the lemma wording.',
  answer: '42',
  work: 'I reduced the equation.',
  timeSpent: 25,
  attemptsCount: 2,
  hintsUsed: 1,
  severity: 'minor',
  resolutionStatus: 'open',
  resolved: false,
  isEndorsement: false,
  createdAt,
  updatedAt: createdAt,
  user: {
    id: REVIEWER_ID,
    firstName: 'Rae',
    lastName: 'Viewer',
    email: 'rae@example.test',
    initials: 'RV',
  },
};

const baseProblem = () => ({
  id: 'p1',
  latex: 'Find x',
  answer: '42',
  solution: 'x = 42',
  notes: 'private',
  authorId: 'author',
  author: { firstName: 'Ada' },
  feedbacks: [],
});

const attemptRow = {
  id: 'a1',
  problemId: 'p1',
  userId: REVIEWER_ID,
  user: { id: REVIEWER_ID, firstName: 'Rae', lastName: 'Viewer', email: 'rae@example.test' },
  organizationId: 'org-1',
  work: 'I reduced the equation.',
  answer: '42',
  summary: 'Correct answer.',
  score: 1,
  status: 'graded',
  appealedAt: gradedAt,
  gradedAt,
  createdAt,
  updatedAt: createdAt,
  problem: { id: 'p1', authorId: 'author' },
};

describe('reviewer identity projection', () => {
  it('shows reviewer names and review dates while withholding email, edit timing and effort metrics', () => {
    const safe = serializeFeedback(feedbackRow);

    expect(safe.feedback).toBe('Tighten the lemma wording.');
    expect(safe.answer).toBe('42');
    expect(safe.work).toBe('I reduced the equation.');
    expect(safe.userId).toBe(REVIEWER_ID);
    expect(safe.user).toMatchObject({ id: REVIEWER_ID, firstName: 'Rae', lastName: 'Viewer' });
    expect(safe.user).not.toHaveProperty('email');
    expect(safe).not.toHaveProperty('timeSpent');
    expect(safe).not.toHaveProperty('attemptsCount');
    expect(safe).not.toHaveProperty('hintsUsed');
    expect(safe.createdAt).toEqual(createdAt);
    expect(safe).not.toHaveProperty('updatedAt');
    expect(safe.reviewerAnonymous).toBeUndefined();
    expect(safe.reviewerLabel).toBeUndefined();
  });

  it('keeps the reviewer’s own identity when the viewer is that reviewer', () => {
    const safe = serializeFeedback(feedbackRow, { viewerId: REVIEWER_ID });

    expect(safe.userId).toBe(REVIEWER_ID);
    expect(safe.user.firstName).toBe('Rae');
    expect(safe.timeSpent).toBe(25);
    expect(safe.createdAt).toEqual(createdAt);
    expect(safe.reviewerAnonymous).toBeUndefined();
  });

  it('shows reviewer names on nested problem feedback for every viewer', () => {
    const problem = {
      id: 'p1',
      latex: 'Find x',
      answer: '42',
      solution: 'x = 42',
      notes: 'private',
      authorId: 'author',
      author: { firstName: 'Ada' },
      feedbacks: [feedbackRow],
    };

    const asAuthor = serializeProblem(problem);
    expect(asAuthor.feedbacks).toHaveLength(1);
    expect(asAuthor.feedbacks[0].feedback).toBe('Tighten the lemma wording.');
    expect(asAuthor.feedbacks[0].userId).toBe(REVIEWER_ID);
    expect(asAuthor.feedbacks[0].user.firstName).toBe('Rae');
    expect(asAuthor.feedbacks[0].user).not.toHaveProperty('email');
    expect(asAuthor.feedbacks[0].createdAt).toEqual(createdAt);
    expect(asAuthor.feedbacks[0]).not.toHaveProperty('updatedAt');
    expect(asAuthor.feedbacks[0].reviewerAnonymous).toBeUndefined();

    const asReviewer = serializeProblem(problem, { viewerId: REVIEWER_ID });
    expect(asReviewer.feedbacks[0].userId).toBe(REVIEWER_ID);
    expect(asReviewer.feedbacks[0].user.firstName).toBe('Rae');
  });

  it('shows reviewer names on nested feedback inside an exam payload', () => {
    const safe = serializeExam({
      id: 'e1',
      name: 'Round 1',
      competition: 'ICMT',
      problems: [{ ...baseProblem(), feedbacks: [feedbackRow] }],
      examProblemAssignments: [],
    });

    expect(safe.problems[0].feedbacks[0].feedback).toBe('Tighten the lemma wording.');
    expect(safe.problems[0].feedbacks[0].userId).toBe(REVIEWER_ID);
    expect(safe.problems[0].feedbacks[0].user.firstName).toBe('Rae');
    expect(safe.problems[0].feedbacks[0].createdAt).toEqual(createdAt);
    expect(safe.problems[0].feedbacks[0].reviewerAnonymous).toBeUndefined();
  });

  it("shows the reviewer's name but hides effort, grading and appeal timestamps from the author", () => {
    const safe = serializeReviewAttempt(attemptRow, { viewerId: 'author' });

    expect(safe.score).toBe(1);
    expect(safe.summary).toBe('Correct answer.');
    expect(safe.status).toBe('graded');
    expect(safe.graded).toBe(true);
    expect(safe.appealed).toBe(true);
    expect(safe.userId).toBe(REVIEWER_ID);
    expect(safe.user.firstName).toBe('Rae');
    expect(safe.user).not.toHaveProperty('email');
    expect(safe).not.toHaveProperty('createdAt');
    expect(safe).not.toHaveProperty('gradedAt');
    expect(safe).not.toHaveProperty('appealedAt');
    expect(safe.reviewerAnonymous).toBeUndefined();
    expect(safe.reviewerLabel).toBeUndefined();
  });

  it('keeps the reviewer’s own attempt intact', () => {
    const safe = serializeReviewAttempt(attemptRow, { viewerId: REVIEWER_ID });
    expect(safe.userId).toBe(REVIEWER_ID);
    expect(safe.gradedAt).toEqual(gradedAt);
    expect(safe.appealedAt).toEqual(gradedAt);
    expect(safe.reviewerAnonymous).toBeUndefined();
  });
});
