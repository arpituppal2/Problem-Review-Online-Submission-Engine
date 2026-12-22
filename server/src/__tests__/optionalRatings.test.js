import { describe, it, expect } from 'vitest';
import { sanitizeReviewRatings } from '../routes/feedback.js';

describe('Optional Multi-Dimensional Review Ratings', () => {
  it('returns empty object when ratings are omitted, null, or undefined', () => {
    expect(sanitizeReviewRatings(null)).toEqual({});
    expect(sanitizeReviewRatings(undefined)).toEqual({});
    expect(sanitizeReviewRatings({})).toEqual({});
    expect(sanitizeReviewRatings('invalid')).toEqual({});
  });

  it('correctly accepts and validates 1-10 integer ratings for creativity, difficulty, and quality', () => {
    const valid = {
      creativity: 8,
      difficulty: 5,
      quality: 10,
    };
    expect(sanitizeReviewRatings(valid)).toEqual({
      creativity: 8,
      difficulty: 5,
      quality: 10,
    });
  });

  it('coerces stringified numeric ratings into integers', () => {
    const stringified = {
      creativity: '9',
      difficulty: '3',
      quality: '7',
    };
    expect(sanitizeReviewRatings(stringified)).toEqual({
      creativity: 9,
      difficulty: 3,
      quality: 7,
    });
  });

  it('safely drops out-of-range values (< 1 or > 10) and non-numeric junk', () => {
    const invalidValues = {
      creativity: 0, // too low
      difficulty: 11, // too high
      quality: -4,
      extraJunk: 5,
    };
    expect(sanitizeReviewRatings(invalidValues)).toEqual({});
  });

  it('supports partial ratings where only 1 or 2 criteria are provided', () => {
    expect(sanitizeReviewRatings({ creativity: 7 })).toEqual({ creativity: 7 });
    expect(sanitizeReviewRatings({ difficulty: 9, quality: 8 })).toEqual({ difficulty: 9, quality: 8 });
  });
});
