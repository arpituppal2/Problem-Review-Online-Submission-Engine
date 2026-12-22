import { describe, expect, it, vi } from 'vitest';
import {
  buildCalibrationMessages,
  calibrationFingerprint,
  calibrateProblem,
  calibrateProblemById,
  extractJsonObject,
  parseCalibration,
} from '../lib/eloCalibration.js';

vi.mock('../lib/nvidiaNimClient.js', () => ({
  callNvidiaNim: vi.fn().mockResolvedValue({
    content: '{"calibratedElo":1500,"confidence":0.6}',
  }),
}));

const problem = {
  id: 'p1',
  difficulty: 7,
  latex: 'Let $n$ be a positive integer. Prove that ...',
  solution: 'Induct on $n$.',
  answer: '42',
  topics: ['Number Theory'],
  feedbacks: [
    { ratings: { creativity: 4, quality: 5, difficulty: 4 }, isEndorsement: true },
    { ratings: { creativity: 3, quality: 4, difficulty: 5, scout: { verdict: 'partial' } } },
  ],
};

const deterministic = () => ({
  id: 'p1',
  displayId: 'I-1',
  eloRating: 1830,
  eloConfidence: 0.72,
  eloAttempts: 2,
  isProvisional: false,
  tier: 'Candidate Master',
});

describe('calibration response parsing', () => {
  it('accepts a fenced JSON object', () => {
    expect(extractJsonObject('```json\n{"calibratedElo": 1900}\n```')).toEqual({ calibratedElo: 1900 });
  });

  it('accepts JSON with a leading sentence', () => {
    expect(extractJsonObject('Calibration: {"calibratedElo": 1750}')).toEqual({ calibratedElo: 1750 });
  });

  it('rejects prose without an object', () => {
    expect(extractJsonObject('The problem is quite hard.')).toBeNull();
  });

  it('clamps an out-of-range estimate', () => {
    expect(parseCalibration('{"calibratedElo": 9999, "confidence": 4}')).toEqual({
      calibratedElo: 2800,
      confidence: 0.95,
      anchor: '',
      reasoning: '',
    });
  });

  it('refuses a response without a usable number', () => {
    expect(parseCalibration('{"reasoning":"hard"}')).toBeNull();
  });
});

describe('model-primary calibration', () => {
  it('uses the model estimate when it is valid', async () => {
    const caller = vi.fn().mockResolvedValue({
      content: '{"calibratedElo": 2010, "confidence": 0.6, "benchmarkAnchor": "AIME 7-9", "reasoning": "Deep lemma."}',
    });
    const result = await calibrateProblem(problem, { caller, fallback: deterministic, authorElo: 1700 });

    expect(result.source).toBe('ai');
    expect(result.eloRating).toBe(1956);
    expect(result.eloConfidence).toBe(0.6);
    expect(result.anchor).toBe('AIME 7-9');
    expect(caller).toHaveBeenCalledTimes(1);
  });

  it('falls back to the deterministic engine when the model fails', async () => {
    const caller = vi.fn().mockRejectedValue(new Error('NVIDIA NIM returned HTTP 503'));
    const result = await calibrateProblem(problem, { caller, fallback: deterministic });

    expect(result.source).toBe('deterministic');
    expect(result.eloRating).toBe(1830);
    expect(result.eloConfidence).toBe(0.72);
  });

  it('falls back when the model returns an unusable answer', async () => {
    const caller = vi.fn().mockResolvedValue({ content: 'I think it is hard.' });
    const result = await calibrateProblem(problem, { caller, fallback: deterministic });

    expect(result.source).toBe('deterministic');
    expect(result.eloRating).toBe(1830);
  });

  it('never lets the model invent more confidence than the evidence supports', async () => {
    const caller = vi.fn().mockResolvedValue({ content: '{"calibratedElo": 1900, "confidence": 0.95}' });
    const result = await calibrateProblem(problem, { caller, fallback: deterministic });

    expect(result.eloConfidence).toBeLessThanOrEqual(0.72);
  });

  it('pulls an extreme model estimate back toward the statement prior', async () => {
    const caller = vi.fn().mockResolvedValue({ content: '{"calibratedElo": 2800, "confidence": 0.6}' });
    const result = await calibrateProblem(problem, { caller, fallback: deterministic });

    expect(result.eloRating).toBe(2509);
    expect(result.eloRating).toBeLessThan(2800);
  });
});

describe('bounded persistence', () => {
  it('nudges a long-calibrated problem toward the estimate instead of overwriting it', async () => {
    const updates = [];
    const db = {
      problem: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'p-long',
          displayId: 'I-9',
          difficulty: 3,
          latex: 'Find $x$.',
          solution: '$x = 1$.',
          answer: '1',
          eloRating: 2200,
          eloAttempts: 8,
          eloConfidence: 0.9,
          feedbacks: [],
          author: { id: 'a1', authorElo: 1500 },
        }),
        update: vi.fn().mockImplementation(({ data }) => {
          updates.push(data);
          return data;
        }),
      },
    };

    const result = await calibrateProblemById('p-long', { db });

    expect(updates).toHaveLength(1);
    expect(updates[0].eloRating).toBeGreaterThanOrEqual(2190);
    expect(updates[0].eloRating).toBeLessThanOrEqual(2210);
    expect(result.eloRating).toBe(updates[0].eloRating);
    // The replay rebuilds the count; it must not re-add the stored 8.
    expect(updates[0].eloAttempts).toBe(0);
  });
});

describe('calibration inputs', () => {
  it('changes the fingerprint when the author prior or evidence changes', () => {
    const base = calibrationFingerprint(problem);
    expect(calibrationFingerprint({ ...problem, difficulty: 8 })).not.toBe(base);
    expect(calibrationFingerprint({ ...problem, feedbacks: [] })).not.toBe(base);
  });

  it('sends one fixed, structured request with the evidence', () => {
    const messages = buildCalibrationMessages(problem, { authorElo: 1710, priorElo: 1800 });
    expect(messages).toHaveLength(2);
    expect(messages[0].content).toMatch(/Return one JSON object/);
    expect(messages[1].content).toContain('<author_difficulty_1_to_10>7</author_difficulty_1_to_10>');
    expect(messages[1].content).toContain('<author_elo>1710</author_elo>');
    expect(messages[1].content).toContain('<deterministic_prior>1800</deterministic_prior>');
    expect(messages[1].content).toContain('"perceivedDifficulty":4.5');
    expect(messages[0].content).toContain('Do not default to 2800');
  });
});
