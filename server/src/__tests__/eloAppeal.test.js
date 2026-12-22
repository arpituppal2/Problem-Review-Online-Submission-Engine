import { describe, expect, it, vi } from 'vitest';
import {
  deterministicEloAppeal,
  generateEloAppeal,
  parseEloAppeal,
  validateEloAppealRequest,
} from '../lib/eloAppeal.js';

const REASON =
  'The statement needs an AM-GM step, a substitution, and a final parity check. That is more than the bank average, and the reviews say the same thing.';

const problem = {
  id: 'p1',
  latex: 'Let $a,b,c>0$ with $a+b+c=3$. Find the minimum of $\\sum \\frac{a}{b^2+1}$.',
  solution: 'By AM-GM and the substitution $x = b^2+1$, the minimum is $3/2$.',
  answer: '3/2',
  topics: ['Algebra'],
  difficulty: '6',
  eloRating: 1500,
  feedbacks: [],
};

describe('validateEloAppealRequest', () => {
  it('requires one of the three directions', () => {
    expect(validateEloAppealRequest({ direction: 'sideways', reason: REASON }).ok).toBe(false);
  });

  it('rejects a short reason and accepts one at the limit', () => {
    expect(validateEloAppealRequest({ direction: 'higher', reason: 'x'.repeat(99) })).toMatchObject({
      ok: false,
      code: 'ELO_APPEAL_REASON_TOO_SHORT',
    });
    const accepted = validateEloAppealRequest({
      direction: 'higher',
      reason: ` ${'x'.repeat(100)} `,
    });
    expect(accepted).toMatchObject({ ok: true, direction: 'higher' });
    expect(accepted.reason).toHaveLength(100);
  });
});

describe('parseEloAppeal', () => {
  it('normalises a fenced response into one line', () => {
    const parsed = parseEloAppeal(
      '```json\n{"proposedElo":2050,"confidence":0.78,"explanation":"The solution needs a substitution\\nand a parity check."}\n```',
      { currentElo: 1938, direction: 'higher' }
    );
    expect(parsed).toEqual({
      proposedElo: 2050,
      confidence: 0.78,
      explanation: 'The solution needs a substitution and a parity check.',
    });
  });

  it('rejects a proposal that contradicts the requested direction', () => {
    expect(
      parseEloAppeal('{"proposedElo":1800,"explanation":"Too easy."}', {
        currentElo: 1938,
        direction: 'higher',
      })
    ).toBeNull();
    expect(
      parseEloAppeal('{"proposedElo":2050,"explanation":"Too hard."}', {
        currentElo: 1938,
        direction: 'lower',
      })
    ).toBeNull();
  });

  it('rejects a missing explanation, number, or confidence', () => {
    expect(parseEloAppeal('{"proposedElo":2050}', {})).toBeNull();
    expect(parseEloAppeal('{"explanation":"It is higher."}', {})).toBeNull();
    expect(
      parseEloAppeal('{"proposedElo":2050,"explanation":"It is higher."}', {})
    ).toBeNull();
  });

  it('accepts a percentage and clamps confidence to the rating band', () => {
    expect(
      parseEloAppeal(
        '{"proposedElo":2050,"confidence":72,"explanation":"Strong solution evidence."}',
        { currentElo: 1938, direction: 'higher' }
      ).confidence
    ).toBe(0.72);
    expect(
      parseEloAppeal(
        '{"proposedElo":2050,"confidence":0.99,"explanation":"Strong solution evidence."}',
        { currentElo: 1938, direction: 'higher' }
      ).confidence
    ).toBe(0.95);
  });
});

describe('deterministicEloAppeal', () => {
  it('never proposes a lower number when the appeal asks for higher', () => {
    const proposal = deterministicEloAppeal(problem, {
      direction: 'higher',
      currentElo: 1500,
      authorElo: 1500,
    });
    expect(proposal.proposedElo).toBeGreaterThan(1500);
    expect(proposal.confidence).toBeGreaterThanOrEqual(0.45);
    expect(proposal.confidence).toBeLessThanOrEqual(0.8);
    expect(proposal.explanation).toMatch(/points low/);
  });

  it('never proposes a higher number when the appeal asks for lower', () => {
    const proposal = deterministicEloAppeal(problem, {
      direction: 'lower',
      currentElo: 2100,
      authorElo: 1500,
    });
    expect(proposal.proposedElo).toBeLessThan(2100);
    expect(proposal.explanation).toMatch(/points high/);
  });

  it('stays inside 800–2800 at the edges', () => {
    expect(
      deterministicEloAppeal(problem, {
        direction: 'higher',
        currentElo: 2800,
        authorElo: 1500,
      }).proposedElo
    ).toBe(2800);
    expect(
      deterministicEloAppeal(problem, {
        direction: 'lower',
        currentElo: 800,
        authorElo: 1500,
      }).proposedElo
    ).toBe(800);
  });
});

describe('generateEloAppeal', () => {
  it('uses a usable model response', async () => {
    const caller = vi.fn().mockResolvedValue({
      content: '{"proposedElo":2075,"confidence":0.74,"explanation":"The AM-GM plus parity route is mid-AIME."}',
    });
    const proposal = await generateEloAppeal(
      problem,
      { direction: 'higher', reason: REASON, currentElo: 1500, authorElo: 1500 },
      { caller }
    );
    expect(proposal).toMatchObject({
      proposedElo: 2075,
      confidence: 0.74,
      source: 'ai',
    });
  });

  it('falls back to the deterministic proposal when the model is offline', async () => {
    const caller = vi.fn().mockRejectedValue(new Error('offline'));
    const proposal = await generateEloAppeal(
      problem,
      { direction: 'higher', reason: REASON, currentElo: 1500, authorElo: 1500 },
      { caller }
    );
    expect(proposal.source).toBe('deterministic');
    expect(proposal.proposedElo).toBeGreaterThan(1500);
  });

  it('does not accept an unusable direction-breaking response', async () => {
    const caller = vi.fn().mockResolvedValue({
      content: '{"proposedElo":1400,"confidence":0.8,"explanation":"It should be lower."}',
    });
    const proposal = await generateEloAppeal(
      problem,
      { direction: 'higher', reason: REASON, currentElo: 1500, authorElo: 1500 },
      { caller }
    );
    expect(proposal.source).toBe('deterministic');
    expect(proposal.proposedElo).toBeGreaterThan(1500);
  });
});
