import { describe, expect, it } from 'vitest';
import { hasNewRevisionSinceReview } from '../lib/reviewRevision.js';

describe('review revision eligibility', () => {
  it('does not treat unrelated problem updates as a new reviewable version', () => {
    expect(
      hasNewRevisionSinceReview(
        { revisionId: 'rev-2', createdAt: '2026-01-01T00:00:00.000Z' },
        { id: 'rev-2', createdAt: '2026-01-02T00:00:00.000Z' }
      )
    ).toBe(false);
  });

  it('allows another review when the current revision differs from the prior review', () => {
    expect(
      hasNewRevisionSinceReview(
        { revisionId: 'rev-1', createdAt: '2026-01-01T00:00:00.000Z' },
        { id: 'rev-2', createdAt: '2026-01-02T00:00:00.000Z' }
      )
    ).toBe(true);
  });

  it('uses revision creation time only to resolve legacy reviews without a revision id', () => {
    expect(
      hasNewRevisionSinceReview(
        { revisionId: null, createdAt: '2026-01-02T00:00:00.000Z' },
        { id: 'rev-2', createdAt: '2026-01-03T00:00:00.000Z' }
      )
    ).toBe(true);
    expect(
      hasNewRevisionSinceReview(
        { revisionId: null, createdAt: '2026-01-03T00:00:00.000Z' },
        { id: 'rev-2', createdAt: '2026-01-02T00:00:00.000Z' }
      )
    ).toBe(false);
  });

  it('does not infer new content when revision timestamps are unavailable', () => {
    expect(hasNewRevisionSinceReview({ revisionId: null }, { id: 'rev-2' })).toBe(false);
    expect(hasNewRevisionSinceReview({ revisionId: 'rev-1' }, null)).toBe(false);
  });
});
