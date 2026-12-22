/**
 * Phase 5 — rate discipline.
 *
 * Admission is exercised on a fake clock: the per-thread ceiling, the jittered
 * wait, the coalescing of identical in-flight prompts and the health snapshot
 * the orb reads. No test sleeps for a real minute and none of them reaches a
 * provider.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  createScoutFairShare,
  SCOUT_PER_THREAD_PER_MIN,
} from '../lib/scoutFairShare.js';

const clock = () => {
  let now = 0;
  const sleep = vi.fn(async (ms) => {
    now += ms;
  });
  return { now: () => now, sleep, advance: (ms) => (now += ms) };
};

describe('per-thread ceiling', () => {
  it('stops one conversation from spending the shared minute', async () => {
    const time = clock();
    const share = createScoutFairShare({
      rpm: 40,
      perThreadPerMin: 6,
      maxWaitMs: 400,
      now: time.now,
      sleep: time.sleep,
      jitter: () => 0,
    });

    for (let i = 0; i < SCOUT_PER_THREAD_PER_MIN; i += 1) {
      await share.acquire({ userId: 'u-1', threadId: 't-1' });
    }
    await expect(share.acquire({ userId: 'u-1', threadId: 't-1' })).rejects.toMatchObject({
      code: 'THREAD_RATE_LIMIT',
      status: 503,
    });
  });

  it('lets another conversation through while one thread is full', async () => {
    const time = clock();
    const share = createScoutFairShare({
      rpm: 40,
      perThreadPerMin: 3,
      maxWaitMs: 0,
      now: time.now,
      sleep: time.sleep,
      jitter: () => 0,
    });
    for (let i = 0; i < 3; i += 1) await share.acquire({ userId: 'u-1', threadId: 't-1' });
    await expect(share.acquire({ userId: 'u-1', threadId: 't-1' })).rejects.toMatchObject({
      code: 'THREAD_RATE_LIMIT',
    });
    await expect(share.acquire({ userId: 'u-1', threadId: 't-2' })).resolves.toMatchObject({
      used: expect.any(Number),
    });
  });

  it('waits with jitter rather than a fixed sleep', async () => {
    const time = clock();
    const share = createScoutFairShare({
      rpm: 2,
      perUserMin: 1,
      // A two-person baseline keeps one person's share at a single slot, so the
      // second ask has to wait and the sleep/jitter path really runs.
      baseline: 2,
      maxWaitMs: 300,
      now: time.now,
      sleep: time.sleep,
      jitter: () => 0.5,
    });
    await share.acquire({ userId: 'u-1' });
    await expect(share.acquire({ userId: 'u-1' })).rejects.toMatchObject({ code: 'AI_BUSY' });
    // 50ms base plus up to 50ms of jitter.
    expect(time.sleep).toHaveBeenCalled();
    for (const [ms] of time.sleep.mock.calls) {
      expect(ms).toBeGreaterThanOrEqual(50);
      expect(ms).toBeLessThanOrEqual(100);
    }
  });
});

describe('coalescing identical prompts', () => {
  it('runs one provider call for two identical asks', async () => {
    const share = createScoutFairShare({ now: () => 0 });
    const run = vi.fn(async () => ({ content: 'same answer' }));
    const [a, b] = await Promise.all([share.join('u:prompt', run), share.join('u:prompt', run)]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(a).toEqual({ content: 'same answer' });
    expect(b).toEqual(a);
  });

  it('never merges two different questions', async () => {
    const share = createScoutFairShare({ now: () => 0 });
    const run = vi.fn(async (label) => label());
    await Promise.all([share.join('u:first', () => run(() => 'one')), share.join('u:second', () => run(() => 'two'))]);
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe('health snapshot', () => {
  it('reports usage, waiting turns and a retry hint without calling a model', () => {
    const share = createScoutFairShare({ rpm: 40 });
    const snapshot = share.snapshot();
    expect(snapshot).toMatchObject({
      rpm: 40,
      usedInWindow: 0,
      waiting: 0,
      retryAfterMs: 0,
      coalesced: 0,
    });
    expect(snapshot.share).toBeGreaterThan(0);
  });
});
