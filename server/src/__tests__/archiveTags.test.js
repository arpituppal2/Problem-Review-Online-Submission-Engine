import { describe, it, expect } from 'vitest';
import { cleanArchiveTags } from '../lib/archiveTags.js';

describe('cleanArchiveTags', () => {
  it('passes clean tags through', () => {
    expect(cleanArchiveTags(['LAMT 2026', 'Day 1'])).toEqual(['LAMT 2026', 'Day 1']);
  });

  it('splits comma-separated strings', () => {
    expect(cleanArchiveTags('LAMT 2026, Day 1')).toEqual(['LAMT 2026', 'Day 1']);
  });

  it('trims, collapses whitespace, drops empties', () => {
    expect(cleanArchiveTags(['  LAMT   2026  ', '', '   '])).toEqual(['LAMT 2026']);
  });

  it('dedupes case-insensitively keeping the first', () => {
    expect(cleanArchiveTags(['lamt 2026', 'LAMT 2026'])).toEqual(['lamt 2026']);
  });

  it('drops overlong tags and caps the count', () => {
    expect(cleanArchiveTags(['x'.repeat(61)])).toEqual([]);
    expect(cleanArchiveTags(Array.from({ length: 25 }, (_, i) => `t${i}`))).toHaveLength(20);
  });

  it('tolerates non-array input', () => {
    expect(cleanArchiveTags(undefined)).toEqual([]);
    expect(cleanArchiveTags(null)).toEqual([]);
    expect(cleanArchiveTags([null, 42])).toEqual(['42']);
  });
});
