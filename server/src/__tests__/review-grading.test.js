import { describe, expect, it } from 'vitest';
import { gradeAnswer, normalizeAnswer } from '../lib/reviewGrading.js';

describe('review grading', () => {
  it('normalizes LaTeX punctuation and whitespace', () => {
    expect(normalizeAnswer('$ \\frac{1}{2} $')).toBe(normalizeAnswer('\\dfrac{1}{2}'));
    expect(normalizeAnswer('42.')).toBe('42');
  });

  it('awards full credit for a matching answer', () => {
    expect(gradeAnswer({ answer: '$42$', officialAnswer: '42' })).toMatchObject({ score: 1, status: 'graded' });
  });

  it('awards zero, with an explanation, for a different answer', () => {
    const grade = gradeAnswer({ answer: '41', officialAnswer: '42' });
    expect(grade.score).toBe(0);
    expect(grade.status).toBe('graded');
    expect(grade.summary).toMatch(/does not match/i);
  });

  it('never invents a grade when the problem has no official answer', () => {
    const grade = gradeAnswer({ answer: 'anything', officialAnswer: '' });
    expect(grade.score).toBeNull();
    expect(grade.status).toBe('failed');
    expect(grade.summary).toMatch(/human grade/i);
  });

  it('re-grades once and says so', () => {
    expect(gradeAnswer({ answer: '42', officialAnswer: '42', appealed: true }).summary).toMatch(/re-grade/i);
  });
});

describe('review grading — symbolic equivalence', () => {
  it('credits a decimal that equals the recorded fraction', () => {
    const grade = gradeAnswer({ answer: '0.75', officialAnswer: '3/4' });
    expect(grade.score).toBe(1);
    expect(grade.summary).toMatch(/mathematically equivalent/i);
  });

  it('credits a rationalised surd', () => {
    expect(gradeAnswer({ answer: '\\sqrt{2}/2', officialAnswer: '1/\\sqrt{2}' }).score).toBe(1);
  });

  it('credits a π multiple written differently', () => {
    expect(gradeAnswer({ answer: '0.25\\pi', officialAnswer: '\\pi/4' }).score).toBe(1);
  });

  it('credits an unordered set', () => {
    expect(gradeAnswer({ answer: '{3, 1, 2}', officialAnswer: '\\{1,2,3\\}' }).score).toBe(1);
  });

  it('still fails a genuinely different answer', () => {
    const grade = gradeAnswer({ answer: '4/5', officialAnswer: '3/4' });
    expect(grade.score).toBe(0);
    expect(grade.summary).toMatch(/does not match/i);
  });

  it('keeps the appeal wording for an equivalent re-grade', () => {
    const grade = gradeAnswer({ answer: '0.5', officialAnswer: '1/2', appealed: true });
    expect(grade.score).toBe(1);
    expect(grade.summary).toMatch(/re-grade/i);
  });
});

describe('review grading — arithmetic error detection vs way off', () => {
  it('detects a sign error as a minor arithmetic slip', () => {
    const grade = gradeAnswer({ answer: '-14', officialAnswer: '14', detectArithmetic: true });
    expect(grade.score).toBe(0.7);
    expect(grade.isArithmeticError).toBe(true);
    expect(grade.verdict).toBe('arithmetic_error');
    expect(grade.summary).toMatch(/sign error/i);
  });

  it('detects an off-by-one error as a minor arithmetic slip', () => {
    const grade = gradeAnswer({ answer: '15', officialAnswer: '14', detectArithmetic: true });
    expect(grade.score).toBe(0.7);
    expect(grade.isArithmeticError).toBe(true);
    expect(grade.summary).toMatch(/off by 1/i);
  });

  it('detects an off-by-two error as a minor arithmetic slip', () => {
    const grade = gradeAnswer({ answer: '12', officialAnswer: '14', detectArithmetic: true });
    expect(grade.score).toBe(0.7);
    expect(grade.isArithmeticError).toBe(true);
  });

  it('detects a reciprocal fraction as an arithmetic error', () => {
    const grade = gradeAnswer({ answer: '4/3', officialAnswer: '3/4', detectArithmetic: true });
    expect(grade.score).toBe(0.7);
    expect(grade.isArithmeticError).toBe(true);
    expect(grade.summary).toMatch(/reciprocal/i);
  });

  it('detects a factor of 2 arithmetic slip', () => {
    const grade = gradeAnswer({ answer: '28', officialAnswer: '14', detectArithmetic: true });
    expect(grade.score).toBe(0.7);
    expect(grade.isArithmeticError).toBe(true);
    expect(grade.summary).toMatch(/factor of 2/i);
  });

  it('detects digit transposition', () => {
    const grade = gradeAnswer({ answer: '41', officialAnswer: '14', detectArithmetic: true });
    expect(grade.score).toBe(0.7);
    expect(grade.isArithmeticError).toBe(true);
    expect(grade.summary).toMatch(/transposition/i);
  });

  it('awards zero credit for placeholder answers like "test" and classifies as way off', () => {
    const grade = gradeAnswer({ answer: 'test', officialAnswer: '14', detectArithmetic: true });
    expect(grade.score).toBe(0);
    expect(grade.isPlaceholder).toBe(true);
    expect(grade.verdict).toBe('way_off');
    expect(grade.summary).toMatch(/placeholder/i);
  });

  it('awards zero credit for completely unrelated answers', () => {
    const grade = gradeAnswer({ answer: '9999', officialAnswer: '14', detectArithmetic: true });
    expect(grade.score).toBe(0);
    expect(grade.isArithmeticError).toBeFalsy();
    expect(grade.verdict).toBe('way_off');
  });
});
