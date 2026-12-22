import { describe, it, expect } from 'vitest';
import { toUiStage, toDbStage, STAGE_ORDER, UI_STAGES, STAGE_TAG_COLOR } from '../stages.js';
import { formatRating, tierLabel, looksLikeRatingDelta, formatRatingWithTier } from '../rating.js';

describe('stages', () => {
  it('maps V1 stored stages to V2 UI', () => {
    expect(toUiStage('Idea')).toBe('Draft');
    expect(toUiStage('Needs Review')).toBe('Needs a fix');
    expect(toUiStage('Resolved')).toBe('Resolved');
    expect(toUiStage('Fixed')).toBe('Resolved');
    expect(toUiStage('Endorsed')).toBe('Ready');
    expect(toUiStage('Hall of Fame')).toBe('Published');
    expect(toDbStage('Needs a fix')).toBe('Needs Review');
    expect(toUiStage(toDbStage('Needs a fix'))).toBe('Needs a fix');
    expect(STAGE_ORDER.Draft).toBe(0);
  });

  it('gives every stage its own tag colour family', () => {
    const families = UI_STAGES.map((stage) => STAGE_TAG_COLOR[stage] || 'neutral');
    // Published, Ready and Resolved used to share one green; the chip must not.
    expect(new Set(families).size).toBe(UI_STAGES.length);
    expect(STAGE_TAG_COLOR.Archived).toBeNull();
  });
});

describe('rating', () => {
  it('formats with commas and never deltas', () => {
    expect(formatRating(1623)).toBe('1,623');
    expect(tierLabel(1623)).toBe('Expert');
    expect(formatRatingWithTier(1623)).toBe('1,623 · Expert');
    expect(looksLikeRatingDelta('+16')).toBe(true);
    expect(looksLikeRatingDelta(formatRating(1623))).toBe(false);
  });
});

