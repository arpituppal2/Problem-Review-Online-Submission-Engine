import { describe, it, expect } from 'vitest';
import { checkRandomDrawLimit, RANDOM_DRAW_LIMIT } from '../routes/feedback.js';

describe('random-draw rate limit', () => {
  it(`allows ${RANDOM_DRAW_LIMIT} draws per rolling minute`, () => {
    const userId = `rate-test-${Date.now()}-a`;
    for (let i = 0; i < RANDOM_DRAW_LIMIT; i += 1) {
      expect(checkRandomDrawLimit(userId).allowed).toBe(true);
    }
    const over = checkRandomDrawLimit(userId);
    expect(over.allowed).toBe(false);
    expect(over.retryAfterSec).toBeGreaterThan(0);
  });

  it('tracks users independently', () => {
    const stamp = Date.now();
    const full = `rate-test-${stamp}-full`;
    for (let i = 0; i < RANDOM_DRAW_LIMIT; i += 1) checkRandomDrawLimit(full);
    expect(checkRandomDrawLimit(`rate-test-${stamp}-fresh`).allowed).toBe(true);
  });
});
