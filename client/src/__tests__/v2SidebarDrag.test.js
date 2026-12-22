import { describe, expect, it } from 'vitest';
import {
  SIDE_MIN,
  SIDE_MAX,
  SIDE_MAX_NARROW,
  sideMaxFor,
  SIDE_FOLD_BAND,
  SIDE_COLLAPSE_BELOW,
  clampSideWidth,
  sideDragOutcome,
} from '../v2/shell/sidebarPrefs.js';

describe('Sidebar drag', () => {
  it('keeps a dead band under the minimum before it folds', () => {
    expect(SIDE_FOLD_BAND).toBeGreaterThan(0);
    expect(SIDE_COLLAPSE_BELOW).toBe(SIDE_MIN - SIDE_FOLD_BAND);
    // Narrowest usable width and up to the minimum: still a resize, so the
    // rail parks at SIDE_MIN instead of folding on the first pixel.
    expect(sideDragOutcome(SIDE_MIN)).toBe('resize');
    expect(sideDragOutcome(SIDE_MIN - 1)).toBe('resize');
    expect(sideDragOutcome(SIDE_COLLAPSE_BELOW + 1)).toBe('resize');
    // Only past the whole band does it fold.
    expect(sideDragOutcome(SIDE_COLLAPSE_BELOW - 1)).toBe('fold');
  });

  it('needs the minimum cleared before the rail comes back', () => {
    // Folded, the band is mirrored: the hand has to pass SIDE_MIN again, so a
    // fold cannot flicker while the pointer hovers the threshold.
    expect(sideDragOutcome(SIDE_MIN - 1, { folded: true })).toBe('hold');
    expect(sideDragOutcome(SIDE_MIN, { folded: true })).toBe('hold');
    expect(sideDragOutcome(SIDE_MIN + 1, { folded: true })).toBe('unfold');
  });

  it('holds the width while the re-open slide is still playing', () => {
    expect(sideDragOutcome(SIDE_MIN + 40, { reopening: true })).toBe('hold');
    expect(sideDragOutcome(SIDE_COLLAPSE_BELOW - 40, { reopening: true })).toBe('hold');
  });

  it('still tracks a plain resize across the whole range', () => {
    expect(sideDragOutcome(244)).toBe('resize');
    expect(sideDragOutcome(SIDE_MAX + 60)).toBe('resize');
  });

  it('keeps the reading width on a narrow window and widens on a wide one', () => {
    // 244 is the reading width a narrow window can afford; a wide one may give
    // the rail the 300px a long workspace name needs.
    expect(SIDE_MAX_NARROW).toBe(244);
    expect(SIDE_MAX).toBe(300);
    expect(sideMaxFor(1024)).toBe(SIDE_MAX_NARROW);
    expect(sideMaxFor(1440)).toBe(SIDE_MAX);
    expect(clampSideWidth(900, 1024)).toBe(SIDE_MAX_NARROW);
    expect(clampSideWidth(900, 1440)).toBe(SIDE_MAX);
    // The live window decides when no viewport is passed: jsdom reports 1024,
    // so an implicit clamp still parks at the reading width.
    expect(clampSideWidth(SIDE_MAX)).toBe(SIDE_MAX_NARROW);
    expect(clampSideWidth(SIDE_MAX, 1440)).toBe(SIDE_MAX);
  });
});
