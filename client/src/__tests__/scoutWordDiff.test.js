import { describe, expect, it } from 'vitest';
import { computeWordDiff } from '../v2/scout/scoutWordDiff.js';

describe('scoutWordDiff', () => {
  it('keeps a single typo compact with short context and ellipses', () => {
    const words = Array.from({ length: 40 }, (_, index) => `word${index}`);
    const before = words.join(' ');
    const after = words.map((word, index) => (index === 20 ? 'fixed' : word)).join(' ');

    const diff = computeWordDiff(before, after);

    expect(diff.useCompact).toBe(true);
    expect(diff.ratio).toBeCloseTo(1 / 40, 5);
    const text = diff.segments.map((segment) => segment.text).join(' ');
    expect(text).toContain('…');
    expect(text).toContain('word16');
    expect(text).toContain('word24');
    expect(text).not.toContain('word0 ');
    expect(diff.segments.filter((segment) => segment.type !== 'same').map((segment) => segment.text)).toEqual([
      'word20',
      'fixed',
    ]);
  });

  it('counts a replaced word once in the change ratio', () => {
    const before = 'one two three four five six seven eight nine ten';
    const fourChanged = 'one two three four five six 7 8 9 10';
    const fiveChanged = 'one two three four five 6 7 8 9 10';

    const partial = computeWordDiff(before, fourChanged);
    expect(partial.ratio).toBeCloseTo(0.4, 5);
    expect(partial.useCompact).toBe(true);

    const half = computeWordDiff(before, fiveChanged);
    expect(half.ratio).toBeCloseTo(0.5, 5);
    expect(half.useCompact).toBe(false);
  });

  it('finds two distant typos in a long field through anchors', () => {
    const words = Array.from({ length: 520 }, (_, index) => `token${index}`);
    const before = words.join(' ');
    const after = words
      .map((word, index) => (index === 10 ? 'firstfix' : index === 510 ? 'secondfix' : word))
      .join(' ');

    const diff = computeWordDiff(before, after);

    expect(diff.useCompact).toBe(true);
    expect(diff.changedWords).toBe(4);
    expect(diff.segments.filter((segment) => segment.type !== 'same').map((segment) => segment.text)).toEqual([
      'token10',
      'firstfix',
      'token510',
      'secondfix',
    ]);
  });

  it('does not mark an unchanged field as compact', () => {
    const diff = computeWordDiff('Same text here', 'Same text here');
    expect(diff.changedWords).toBe(0);
    expect(diff.useCompact).toBe(false);
  });
});
