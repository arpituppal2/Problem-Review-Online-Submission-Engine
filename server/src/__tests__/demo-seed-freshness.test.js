// The demo seed's hardcoded dates were frozen in June 2026. makeDemoState
// rebases the seed's relative-date family onto the demo clock so any reviewer
// opening the demo sees a workspace whose newest activity is about an hour
// old. This pins that contract from the reviewer's point of view:
//
//   1. every rebased surface reads as recently active (no "untouched since
//      April" rows anywhere a reviewer looks),
//   2. relative ordering survives the shift (newest stays newest, ties stay
//      ties),
//   3. the billing subtree is untouched (shifting it would expire trials and
//      deletion windows instantly),
//   4. the frozen-point constant stays in sync with the seed — a new fixture
//      with a newer date must move DEMO_SEED_FROZEN_AT or fail here.
//
// The rebase is deterministic for a given anchor, so the tests pass a fixed
// anchor rather than reading the module clock.
import { describe, it, expect } from 'vitest';
import {
  ISO_UTC,
  DEMO_SEED_FROZEN_AT,
  DEMO_NOTIFICATIONS,
  DEMO_PROBLEMS,
  DEMO_ARCHIVED,
  DEMO_EXAMS,
  DEMO_OWNER_WORKSPACES,
} from '../lib/demoData.js';
import { makeDemoState, rebaseDemoState, buildDemoSeedState } from '../routes/demo.js';

const HOUR = 60 * 60 * 1000;
const ANCHOR = DEMO_SEED_FROZEN_AT + 115 * 24 * HOUR; // reviewer lands ~115 days later

const timesIn = (value, out = []) => {
  if (Array.isArray(value)) {
    value.forEach((v) => timesIn(v, out));
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if (typeof child === 'string' && ISO_UTC.test(child)) out.push({ key, time: Date.parse(child) });
      else timesIn(child, out);
    }
  }
  return out;
};

describe('demo seed freshness rebase', () => {
  it('DEMO_SEED_FROZEN_AT is the newest absolute date in the scanned family', () => {
    // Scan the problem datasets and confirm the constant covers their newest
    // timestamp — it must never drift behind the seed's reality.
    let newest = 0;
    for (const d of [DEMO_PROBLEMS, DEMO_ARCHIVED, DEMO_EXAMS]) {
      for (const t of timesIn(d)) newest = Math.max(newest, t.time);
    }
    expect(newest).toBeGreaterThan(0);
    expect(DEMO_SEED_FROZEN_AT).toBeGreaterThanOrEqual(newest);
  });

  it('every rebased surface reads as recently active at the anchor', () => {
    const state = rebaseDemoState(buildDemoSeedState(ANCHOR), ANCHOR);
    const hourAgo = ANCHOR - HOUR;

    let globalNewest = 0;
    for (const key of ['problems', 'archived', 'exams', 'views', 'myFeedback', 'discussions']) {
      const times = timesIn(state[key]).map((t) => t.time);
      expect(times.length, `${key} carries seed dates`).toBeGreaterThan(0);
      // Nothing beyond the anchor hour — that slot belongs to the seed's
      // frozen "now" (carried by discussions), and nothing may sit in the
      // future.
      expect(Math.max(...times), `${key} newest`).toBeLessThanOrEqual(hourAgo);
      globalNewest = Math.max(globalNewest, ...times);
    }
    // The family's frozen "now" lands exactly one hour before the anchor —
    // the reviewer always sees at least one surface with hour-fresh activity.
    expect(globalNewest).toBe(hourAgo);
  });

  it('relative ordering survives: newest stays newest after the shift', () => {
    const before = timesIn(buildDemoSeedState(ANCHOR).problems.current).map((t) => t.time);
    const shifted = rebaseDemoState(buildDemoSeedState(ANCHOR), ANCHOR);
    const after = timesIn(shifted.problems.current).map((t) => t.time);
    expect(after).toHaveLength(before.length);

    const rankBefore = [...before].sort((a, b) => b - a);
    const rankAfter = [...after].sort((a, b) => b - a);
    for (let i = 1; i < rankBefore.length; i++) {
      // Same strict ordering (ties stay ties).
      if (rankBefore[i - 1] === rankBefore[i]) expect(rankAfter[i - 1]).toBe(rankAfter[i]);
      else expect(rankAfter[i - 1]).toBeGreaterThan(rankAfter[i]);
    }
  });

  it('the billing subtree is not rebased', () => {
    const before = timesIn(DEMO_OWNER_WORKSPACES).map((t) => t.time);
    const state = rebaseDemoState(buildDemoSeedState(ANCHOR), ANCHOR);
    const after = timesIn(state.owner.workspaces).map((t) => t.time);
    expect(after).toEqual(before);
  });

  it('notification createdAt stays minutesAgo-based, previews follow the rebase', () => {
    const state = rebaseDemoState(buildDemoSeedState(ANCHOR), ANCHOR);
    const items = state.notifications.current;

    // Own createdAt: materialized from minutesAgo against the anchor.
    items.forEach((n) => {
      const seed = DEMO_NOTIFICATIONS.find((s) => s.id === n.id);
      const expected = ANCHOR - seed.minutesAgo * 60 * 1000;
      expect(Date.parse(n.createdAt)).toBe(expected);
    });

    // Embedded previews: shifted by the same delta as everything else. Only
    // the previews are scanned — each item's own createdAt is minutesAgo-based
    // and intentionally different.
    const previewTimes = items.flatMap((n) => (n.problem ? timesIn(n.problem).map((t) => t.time) : []));
    expect(previewTimes.length).toBeGreaterThan(0);

    // Previews are seed-dated copies of problems, so they must move by exactly
    // the same delta as the rest of the family. The previous bound asserted
    // every preview landed within the last 25 hours, which is false by design
    // for the seed's six-day-old "placed on exam" note; the delta identity is
    // both correct and stricter.
    const delta = ANCHOR - HOUR - DEMO_SEED_FROZEN_AT;
    const seedPreviewTimes = DEMO_NOTIFICATIONS.flatMap((n) =>
      n.problem ? timesIn(n.problem).map((t) => t.time) : []
    );
    expect(previewTimes.sort((a, b) => a - b)).toEqual(
      seedPreviewTimes.map((t) => t + delta).sort((a, b) => a - b)
    );
  });

  it('rebasing an already-rebased state is a no-op at the same anchor', () => {
    const once = rebaseDemoState(buildDemoSeedState(ANCHOR), ANCHOR);
    const twice = rebaseDemoState(once, ANCHOR);
    expect(timesIn(twice.problems.current)).toEqual(timesIn(once.problems.current));
  });

  it('makeDemoState anchors to the demo clock, never the future', () => {
    const a = makeDemoState();
    const b = makeDemoState();
    const ta = timesIn(a.problems.current).map((t) => t.time);
    const tb = timesIn(b.problems.current).map((t) => t.time);
    expect(ta).toEqual(tb);
    // Newest activity is in the past, never the future.
    expect(Math.max(...ta)).toBeLessThanOrEqual(Date.now());
  });
});
