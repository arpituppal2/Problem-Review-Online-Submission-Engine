import { describe, expect, it } from 'vitest';
import { shortRevisionHash } from '../v2/lib/revisionHash.js';

describe('shortRevisionHash', () => {
  it('returns a stable seven-character hex label', () => {
    const revision = { id: 'rev-I-0001-1' };
    expect(shortRevisionHash(revision)).toMatch(/^[0-9a-f]{7}$/);
    expect(shortRevisionHash(revision)).toBe(shortRevisionHash({ id: 'rev-I-0001-1' }));
  });

  it('distinguishes different revisions', () => {
    expect(shortRevisionHash({ id: 'rev-I-0001-1' })).not.toBe(
      shortRevisionHash({ id: 'rev-I-0001-2' })
    );
  });

  it('returns an empty label when there is no revision id', () => {
    expect(shortRevisionHash(null)).toBe('');
    expect(shortRevisionHash({})).toBe('');
  });
});
