import { describe, expect, it } from 'vitest';
import { redactExamPayload, redactProblem, redactProblemRow, redactScoutContext } from '../lib/reviewVisibility.js';

const SECRET = 'SECRET-';
const problem = {
  id: 'p1', authorId: 'author', latex: 'Find x',
  answer: `${SECRET}ANSWER`, solution: `${SECRET}SOLUTION`,
  notes: `${SECRET}NOTES`, sourceNotes: `${SECRET}SOURCE`,
  feedbacks: [{ id: 'f1', work: `${SECRET}WORK` }],
};

const exam = {
  id: 'e1', authorId: 'exam-author',
  packetConfig: { masterLatex: `${SECRET}MASTER` },
  slots: [{ problemId: 'p1', answer: `${SECRET}SLOT` }],
  problems: [problem],
  examProblemAssignments: [
    { problemId: 'p1', problem, pinnedContent: { ...problem } },
  ],
};

const reviewer = { userId: 'reviewer' };
const manager = { userId: 'manager', isManager: true };

describe('exam detail and assignments', () => {
  it('redacts a reviewer who has not submitted', () => {
    const result = redactExamPayload(exam, { ...reviewer, examAuthorId: 'exam-author' });
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(result.packetConfig).toBeUndefined();
    expect(result.examProblemAssignments[0].pinnedContent.solutionHidden).toBe(true);
  });

  it('redacts a manager who is not the exam author', () => {
    const result = redactExamPayload(exam, { ...manager, examAuthorId: 'exam-author' });
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(result.slots).toBeUndefined();
  });

  it('keeps the exam author’s own source', () => {
    const result = redactExamPayload(exam, { userId: 'exam-author', examAuthorId: 'exam-author' });
    expect(result.packetConfig.masterLatex).toContain(SECRET);
    expect(result.slots[0].answer).toBeUndefined();
    expect(result.slots[0].solutionHidden).toBe(true);
  });

  it('reveals only the problem the reviewer actually reviewed', () => {
    const second = { ...problem, id: 'p2' };
    const payload = {
      ...exam,
      problems: [problem, second],
      examProblemAssignments: [
        { problemId: 'p1', problem },
        { problemId: 'p2', problem: second },
      ],
    };
    const result = redactExamPayload(payload, {
      userId: 'reviewer',
      examAuthorId: 'exam-author',
      submittedProblemIds: new Set(['p2']),
    });
    expect(result.examProblemAssignments[0].problem.solution).toBeUndefined();
    expect(result.examProblemAssignments[1].problem.solution).toBe(`${SECRET}SOLUTION`);
  });
});

describe('candidates, search and Scout rows', () => {
  it('redacts unsubmitted candidate rows', () => {
    const result = redactProblemRow(problem, reviewer);
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(result.latex).toBe('Find x');
  });

  it('redacts manager search rows unless they reviewed', () => {
    expect(JSON.stringify(redactProblemRow(problem, manager))).not.toContain(SECRET);
    expect(redactProblemRow(problem, { ...manager, submittedProblemIds: new Set(['p1']) }).solution)
      .toBe(`${SECRET}SOLUTION`);
  });

  it('redacts Scout context arrays and wrapped rows', () => {
    expect(JSON.stringify(redactScoutContext([problem], reviewer))).not.toContain(SECRET);
    expect(JSON.stringify(redactScoutContext({ problems: [problem], candidates: [problem] }, reviewer)))
      .not.toContain(SECRET);
  });

  it('redacts private author notes even after a review is submitted', () => {
    const result = redactProblem(problem, {
      problem,
      userId: 'reviewer',
      hasSubmittedReview: true,
    });
    expect(result.solution).toBe(`${SECRET}SOLUTION`);
    expect(result.notes).toBeUndefined();
    expect(result.sourceNotes).toBeUndefined();
  });
});
