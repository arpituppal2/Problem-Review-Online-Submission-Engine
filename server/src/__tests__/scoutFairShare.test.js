// The provider allows 40 model requests a minute for the whole account, and a
// 429 from it can soft-ban the account for hours. Scout therefore never answers
// a busy turn with a 429: it queues, shares, and at worst returns a recoverable
// 503. These tests run the real queue on a fake clock.
import { describe, expect, it } from 'vitest';
import {
  SCOUT_RPM,
  SCOUT_BASELINE_CONCURRENCY,
  ScoutBudgetError,
  createScoutFairShare,
} from '../lib/scoutFairShare.js';

const makeClock = () => {
  const clock = { t: 1_000_000 };
  const now = () => clock.t;
  const sleep = async (ms) => {
    clock.t += Math.max(0, Number(ms) || 0);
    await Promise.resolve();
  };
  return { clock, now, sleep };
};

const settle = async (promises) => {
  const results = await Promise.allSettled(promises);
  return {
    ok: results.filter((r) => r.status === 'fulfilled').length,
    errors: results.filter((r) => r.status === 'rejected').map((r) => r.reason),
  };
};

describe('Scout fair share', () => {
  it('admits one person at a time without exceeding the provider ceiling', async () => {
    const { clock, now, sleep } = makeClock();
    const share = createScoutFairShare({ now, sleep, maxWaitMs: 20_000 });
    const perUser = share.shareFor();
    let admitted = 0;
    for (let i = 0; i < perUser; i += 1) {
      await share.acquire('u-1');
      admitted += 1;
    }
    expect(admitted).toBe(perUser);
    expect(perUser).toBeLessThanOrEqual(Math.floor(SCOUT_RPM / SCOUT_BASELINE_CONCURRENCY) + 1);
    expect(share.snapshot().usedInWindow).toBe(perUser);

    const extra = await settle([share.acquire('u-1')]);
    expect(extra.ok).toBe(0);
    /* Never a 429 and never a strike: a recoverable 503 with a Retry-After. */
    expect(extra.errors[0]).toBeInstanceOf(ScoutBudgetError);
    expect(extra.errors[0].status).toBe(503);
    expect(extra.errors[0].code).toBe('AI_BUSY');
    expect(extra.errors[0].retryAfterMs).toBeGreaterThan(0);
    expect(clock.t).toBeGreaterThan(1_000_000);
  });

  it('serves eight simultaneous people without one of them taking the window', async () => {
    const { now, sleep } = makeClock();
    const share = createScoutFairShare({ now, sleep, maxWaitMs: 20_000 });
    const users = Array.from({ length: 8 }, (_, i) => `user-${i}`);
    const calls = users.flatMap((user) => Array.from({ length: 5 }, () => share.acquire(user)));

    const { ok, errors } = await settle(calls);

    expect(errors).toHaveLength(0);
    expect(ok).toBe(40);
    expect(ok).toBeLessThanOrEqual(SCOUT_RPM);
    for (const user of users) {
      expect(share.windowUsage(user)).toBe(5);
    }
    const snapshot = share.snapshot();
    expect(snapshot.usedInWindow).toBeLessThanOrEqual(SCOUT_RPM);
    expect(snapshot.share).toBe(5);
  });

  it('holds a flooder to its share while six colleagues are served in full', async () => {
    const { now, sleep } = makeClock();
    const share = createScoutFairShare({ now, sleep, maxWaitMs: 5_000 });
    const colleagues = Array.from({ length: 6 }, (_, i) => `colleague-${i}`);

    const flooder = Array.from({ length: 60 }, () => share.acquire('flooder'));
    const normal = colleagues.flatMap((user) => Array.from({ length: 5 }, () => share.acquire(user)));

    const flood = await settle(flooder);
    const others = await settle(normal);

    // Every colleague got exactly their share.
    expect(others.errors).toHaveLength(0);
    expect(others.ok).toBe(30);
    for (const user of colleagues) expect(share.windowUsage(user)).toBe(5);

    // The flooder could not exceed its own share, and never the global ceiling.
    expect(share.windowUsage('flooder')).toBeLessThanOrEqual(10);
    expect(share.windowUsage('flooder') + others.ok).toBeLessThanOrEqual(SCOUT_RPM);
    expect(flood.ok).toBe(share.windowUsage('flooder'));

    // What it could not be served became a recoverable 503, never a 429.
    for (const error of flood.errors) {
      expect(error.status).toBe(503);
      expect(error.code).toBe('AI_BUSY');
    }
  });

  it('refills once the rolling minute passes, so nobody is banned for a burst', async () => {
    const { clock, now, sleep } = makeClock();
    const share = createScoutFairShare({ now, sleep, maxWaitMs: 1_000 });
    for (let i = 0; i < 10; i += 1) await share.acquire('u-1');
    expect(share.windowUsage('u-1')).toBe(10);

    clock.t += 60_001;
    const again = await share.acquire('u-1');
    expect(again.used).toBe(1);
    expect(share.windowUsage('u-1')).toBe(1);
  });
});
