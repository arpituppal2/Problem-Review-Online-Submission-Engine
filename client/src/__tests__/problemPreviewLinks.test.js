import { describe, expect, it } from 'vitest';
import { isInternalProblemLink, isProblemPreviewPath } from '../lib/problemPreviewLinks.js';

describe('problem preview links', () => {
  it('recognizes root-relative and same-origin absolute problem URLs only', () => {
    const origin = 'https://app.example';
    expect(isProblemPreviewPath('/problem/DR-0001')).toBe(true);
    expect(isProblemPreviewPath('/problems/DR-0002/?x=1#top')).toBe(true);
    expect(isProblemPreviewPath('/problem/DR-0001/fix')).toBe(false);
    expect(isInternalProblemLink('/problem/DR-0001', origin)).toBe(true);
    expect(isInternalProblemLink('/problems/DR-0002?x=1#top', origin)).toBe(true);
    expect(isInternalProblemLink('https://app.example/problem/DR-0003', origin)).toBe(true);
    expect(isInternalProblemLink('https://app.example/problem/DR-0001/fix', origin)).toBe(false);
    expect(isInternalProblemLink('https://other.example/problem/DR-0001', origin)).toBe(false);
    expect(isInternalProblemLink('//app.example/problem/DR-0001', origin)).toBe(false);
    expect(isInternalProblemLink('/review/DR-0001', origin)).toBe(false);
    expect(isInternalProblemLink('/problem/DR-0001')).toBe(true);
    expect(isInternalProblemLink('https://app.example/problem/DR-0003', '')).toBe(false);
  });
});
