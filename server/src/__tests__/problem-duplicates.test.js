import { describe, expect, it } from 'vitest';
import { canonicalStatement, canonicalStatementHash } from '../lib/problemDuplicates.js';

describe('canonical statement identity', () => {
  it('ignores how the statement was typed', () => {
    const a = 'Find the sum of all primes   $p$ such that $p < 20$.';
    const b = '  Find the sum of all primes $p$ such that\n\t$p < 20$.  ';
    expect(canonicalStatementHash(a)).toBe(canonicalStatementHash(b));
  });

  it('stays conservative about spacing inside math', () => {
    // "2 3" and "23" mean different things, so only runs of space collapse.
    expect(canonicalStatementHash('What is $2 3$?')).not.toBe(canonicalStatementHash('What is $23$?'));
  });

  it('drops TeX comments that never render', () => {
    const a = 'Prove that $n^2$ is even.\n% TODO tidy this up';
    const b = 'Prove that $n^2$ is even.';
    expect(canonicalStatementHash(a)).toBe(canonicalStatementHash(b));
  });

  it('treats display delimiters as the same math', () => {
    const a = 'Compute \\[\\sum_{k=1}^{n} k\\] for $n = 4$.';
    const b = 'Compute $\\sum_{k=1}^{n} k$ for $n = 4$.';
    expect(canonicalStatementHash(a)).toBe(canonicalStatementHash(b));
  });

  it('keeps genuinely different problems apart', () => {
    expect(canonicalStatementHash('How many divisors does $12$ have?')).not.toBe(
      canonicalStatementHash('How many divisors does $18$ have?')
    );
  });

  it('has no fingerprint for an empty statement', () => {
    expect(canonicalStatementHash('   \n % just a comment')).toBeNull();
    expect(canonicalStatement('% nothing renders here')).toBe('');
  });
});
