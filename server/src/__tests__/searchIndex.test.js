import { describe, expect, it, beforeAll } from 'vitest';
import {
  blindQueryTokens,
  blindSearchToken,
  tokenizeForIndex,
} from '../lib/searchIndex.js';

beforeAll(() => {
  process.env.PROSE_SEARCH_INDEX_KEY = 'test-search-index-key';
});

describe('index tokenization', () => {
  it('drops LaTeX commands, punctuation and stopwords', () => {
    const tokens = tokenizeForIndex([
      'Let $n$ be a positive integer such that \\frac{1}{n} + \\sqrt{2} is rational. Find n.',
    ]);
    expect(tokens).toContain('rational');
    expect(tokens).not.toContain('frac');
    expect(tokens).not.toContain('sqrt');
    expect(tokens).not.toContain('positive');
    expect(tokens).not.toContain('integer');
    expect(tokens).not.toContain('let');
  });

  it('deduplicates repeated words', () => {
    expect(tokenizeForIndex(['triangle triangle TRIANGLE'])).toEqual(['triangle']);
  });

  it('keeps the index bounded per problem', () => {
    const words = Array.from({ length: 200 }, (_, i) => `token${i}`);
    expect(tokenizeForIndex(words).length).toBe(80);
  });

  it('ignores very short and very long words', () => {
    const tokens = tokenizeForIndex(['ab abc', 'x'.repeat(41)]);
    expect(tokens).toEqual(['abc']);
  });
});

describe('blind tokens', () => {
  it('are deterministic for the same word', () => {
    expect(blindSearchToken('triangle')).toBe(blindSearchToken('triangle'));
  });

  it('differ for different words and never contain the word', () => {
    const a = blindSearchToken('triangle');
    const b = blindSearchToken('circle');
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect(a).not.toContain('triangle');
  });

  it('produces query tokens that match stored tokens', () => {
    const stored = new Set(tokenizeForIndex(['In triangle ABC, the incircle touches BC at X.']).map(blindSearchToken));
    const query = blindQueryTokens('incircle triangle');
    expect(query).toHaveLength(2);
    expect(query.every((token) => stored.has(token))).toBe(true);
  });

  it('returns no tokens for a query made only of stopwords', () => {
    expect(blindQueryTokens('the and of')).toEqual([]);
  });
});
