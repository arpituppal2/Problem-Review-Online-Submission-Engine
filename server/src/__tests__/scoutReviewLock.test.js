import { describe, it, expect, vi } from 'vitest';
import {
  REVIEW_LOCK,
  isReviewPage,
  isReviewLocked,
  resolveSkill,
  buildScoutChatMessages,
  executeScout,
} from '../lib/scoutSkills.js';

describe('scout review lock', () => {
  it('detects review and testsolve paths', () => {
    expect(isReviewPage('/review/abc')).toBe(true);
    expect(isReviewPage('/feedback/abc')).toBe(true);
    expect(isReviewPage('/give-feedback/abc')).toBe(true);
    expect(isReviewPage('/testsolve/abc')).toBe(true);
    expect(isReviewPage('/write')).toBe(false);
    expect(isReviewPage('/exams/1')).toBe(false);
  });

  it('locks when server marks reviewActive even if client claims /write', () => {
    const context = { page: '/write', reviewActive: true };
    expect(isReviewLocked(context)).toBe(true);
    expect(resolveSkill('turn my notes into a full problem', context, 'draft-problem')).toBe('chat');
    expect(resolveSkill('find a problem for an empty slot', context, 'exam-suggest')).toBe('chat');
  });

  it('includes REVIEW_LOCK in chat prompts on review pages', () => {
    const messages = buildScoutChatMessages({
      message: 'Explain the notation',
      context: { page: '/review/p1', latex: 'Let $n$ be a positive integer.' },
    });
    expect(messages[0].content).toContain(REVIEW_LOCK);
    expect(messages[0].content).toContain('Skill: chat');
  });

  it('never puts solution or answer key into model messages', async () => {
    const callModel = vi.fn(async () => 'The notation means the set of integers.');
    await executeScout({
      message: 'Explain the notation',
      context: {
        page: '/write',
        reviewActive: true,
        latex: 'Let $S$ be a set.',
        draft: { latex: 'Let $S$ be a set.' },
        solution: 'SECRET-SOLUTION-KEY-9f2a',
        answer: 'SECRET-ANSWER-42',
      },
      callModel,
    });

    expect(callModel).toHaveBeenCalledTimes(1);
    const blob = JSON.stringify(callModel.mock.calls);
    expect(blob).toContain(REVIEW_LOCK);
    expect(blob).toContain('Let $S$ be a set.');
    expect(blob).not.toContain('SECRET-SOLUTION-KEY-9f2a');
    expect(blob).not.toContain('SECRET-ANSWER-42');
  });

  it('refuses approach comparisons, archive similarity and scorecards before any model call under review lock', async () => {
    for (const [message, code] of [
      ['Compare equal tangents vs. coordinate bash for this.', 'HINT_REQUEST'],
      ['Check if this is similar to an AIME problem.', 'REVIEW_LOCK_SEARCH'],
      ["Score this problem's quality and difficulty.", 'REVIEW_LOCK_QUALITY'],
    ]) {
      const callModel = vi.fn(async () => 'should never be called');
      const result = await executeScout({
        message,
        context: { page: '/review/BO-0001', reviewActive: true, latex: 'Let $S$ be a set.' },
        callModel,
      });
      expect(callModel, message).not.toHaveBeenCalled();
      expect(result.refusal, message).toBe(code);
      expect(result.reply, message).toMatch(/while it is under review|while a problem is under review/i);
      expect(result.reply, message).not.toMatch(/quality scorecard\{|<\|/i);
    }
  });

  it('audits wording and LaTeX under REVIEW_LOCK without hinting at the solution or calling the model', async () => {
    const callModel = vi.fn(async () => 'should never be called');
    const result = await executeScout({
      message: 'Check the problem statement for ambiguous wording or LaTeX errors.',
      context: {
        page: '/review/BO-0001',
        reviewActive: true,
        latex: 'In $\\triangle ABC$, $AB=13$ and $BC=14$. Find $ED$ in simplest form.',
        solution: 'SECRET-SOLUTION-KEY',
      },
      callModel,
    });
    expect(callModel).not.toHaveBeenCalled();
    expect(result.reply).toMatch(/Wording and LaTeX audit/i);
    expect(result.reply).toMatch(/domain and quantifier/i);
    expect(result.reply).toMatch(/did not evaluate or hint/i);
    expect(JSON.stringify(result)).not.toContain('SECRET');

    const malformed = await executeScout({
      message: 'Check the problem statement for ambiguous wording or LaTeX errors.',
      context: {
        page: '/review/BO-0001',
        reviewActive: true,
        latex: 'Find all $x$ such that $x^2 = 4$ and $\\frac{1}{2$ is shown.',
      },
      callModel,
    });
    expect(callModel).not.toHaveBeenCalled();
    expect(malformed.reply).toMatch(/unbalanced LaTeX braces/i);
    expect(malformed.reply).toMatch(/missing variable domain/i);
    expect(malformed.reply).not.toMatch(/no obvious wording/i);
  });

  it('spends no model call on a hint request while the problem is under review', async () => {
    const callModel = vi.fn(async () => 'should never be called');
    const result = await executeScout({
      message: 'Give me a hint for this one',
      context: {
        page: '/review/p1',
        latex: 'Let $S$ be a set.',
        solution: 'SECRET-SOLUTION-KEY-9f2a',
        answer: 'SECRET-ANSWER-42',
      },
      callModel,
    });

    expect(callModel).not.toHaveBeenCalled();
    expect(result.success).toBe(true);
    expect(result.reply).toMatch(/will not (?:solve|give)/i);
    expect(JSON.stringify(result)).not.toContain('SECRET');
  });
});
