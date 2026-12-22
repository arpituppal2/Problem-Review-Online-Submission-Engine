// Review-queue selection.
//
// The bug this pins: Random called the queue endpoint, which orders by fewest
// reviews then age — deterministic. So every click on Random returned the same
// problem, and the control read as broken. The pool is shared; only the draw
// differs, and the item on screen must be able to be excluded.
//
// Pure: pickNextWork takes the candidate list, so this needs no database and
// runs on every machine rather than skipping with the integration suites.

import { describe, it, expect } from 'vitest';
import { pickNextWork } from '../lib/feedbackQueue.js';

const problem = (id, { reviews = 0, createdAt = '2026-01-01T00:00:00.000Z' } = {}) => ({
  id,
  createdAt,
  feedbacks: Array.from({ length: reviews }, (_, i) => ({ id: `${id}-f${i}` })),
});

describe('pickNextWork — the queue order', () => {
  it('takes the least-reviewed item first', () => {
    const rows = [problem('a', { reviews: 3 }), problem('b', { reviews: 1 }), problem('c', { reviews: 2 })];
    expect(pickNextWork(rows).id).toBe('b');
  });

  it('breaks ties by age', () => {
    const rows = [
      problem('newer', { reviews: 0, createdAt: '2026-05-01T00:00:00.000Z' }),
      problem('older', { reviews: 0, createdAt: '2026-02-01T00:00:00.000Z' }),
    ];
    expect(pickNextWork(rows).id).toBe('older');
  });

  it('does not reorder the caller-owned array', () => {
    const rows = [problem('b', { reviews: 5 }), problem('a', { reviews: 0 })];
    const before = rows.map((r) => r.id);
    pickNextWork(rows);
    expect(rows.map((r) => r.id)).toEqual(before);
  });
});

describe('pickNextWork — the random draw', () => {
  it('can return more than one item across draws', () => {
    const rows = ['a', 'b', 'c', 'd', 'e'].map((id) => problem(id));
    const seen = new Set();
    for (let i = 0; i < 60; i += 1) seen.add(pickNextWork(rows, { random: true }).id);
    // 60 draws from 5 items missing everything but one is (1/5)^59; this is a
    // determinism guard, not a distribution test.
    expect(seen.size).toBeGreaterThan(1);
  });

  it('never returns an excluded item', () => {
    const rows = ['a', 'b', 'c'].map((id) => problem(id));
    for (let i = 0; i < 60; i += 1) {
      const picked = pickNextWork(rows, { random: true, exclude: ['a', 'b'] });
      expect(picked.id).toBe('c');
    }
  });

  it('draws from what remains when everything else is excluded', () => {
    const rows = ['a', 'b', 'c'].map((id) => problem(id));
    const picked = pickNextWork(rows, { random: true, exclude: ['a', 'b', 'c'] });
    expect(picked).toBeNull();
  });

  it('ignores empty exclusion entries', () => {
    const rows = [problem('only')];
    expect(pickNextWork(rows, { random: true, exclude: ['', null, undefined] }).id).toBe('only');
  });

  it('excludes the current item on the deterministic path too', () => {
    const rows = [problem('a'), problem('b', { reviews: 9 })];
    expect(pickNextWork(rows, { exclude: ['a'] }).id).toBe('b');
  });

  it('returns null for an empty pool', () => {
    expect(pickNextWork([], { random: true })).toBeNull();
  });
});

describe('pickNextWork — stage-priority random draw', () => {
  // The bug this pins: the random draw was uniform over the pool, so an
  // Endorsed problem could come up before an untouched Idea. The draw must
  // exhaust Idea, then Needs Review, then Endorsed.
  const staged = (id, status) => ({ ...problem(id), _status: status });
  const stageOf = (p) => p._status;

  it('never returns Endorsed while Idea remains', () => {
    const rows = [staged('e1', 'Endorsed'), staged('i1', 'Idea'), staged('e2', 'Endorsed')];
    for (let i = 0; i < 30; i += 1) {
      expect(pickNextWork(rows, { random: true, stageOf }).id).toBe('i1');
    }
  });

  it('falls through to Needs Review once Idea is exhausted', () => {
    const rows = [staged('e1', 'Endorsed'), staged('n1', 'Needs Review')];
    for (let i = 0; i < 30; i += 1) {
      expect(pickNextWork(rows, { random: true, stageOf }).id).toBe('n1');
    }
  });

  it('draws uniformly within the top tier', () => {
    const rows = [staged('i1', 'Idea'), staged('i2', 'Idea'), staged('e1', 'Endorsed')];
    const seen = new Set();
    for (let i = 0; i < 60; i += 1) seen.add(pickNextWork(rows, { random: true, stageOf }).id);
    expect(seen).toEqual(new Set(['i1', 'i2']));
  });

  it('reaches Endorsed only when nothing earlier remains', () => {
    const rows = [staged('e1', 'Endorsed')];
    expect(pickNextWork(rows, { random: true, stageOf }).id).toBe('e1');
  });

  it('respects exclusions within the priority tier', () => {
    const rows = [staged('i1', 'Idea'), staged('i2', 'Idea'), staged('e1', 'Endorsed')];
    for (let i = 0; i < 30; i += 1) {
      expect(pickNextWork(rows, { random: true, stageOf, exclude: ['i1'] }).id).toBe('i2');
    }
  });

  it('stays uniform without stageOf (back-compat)', () => {
    const rows = [staged('e1', 'Endorsed'), staged('i1', 'Idea')];
    const seen = new Set();
    for (let i = 0; i < 60; i += 1) seen.add(pickNextWork(rows, { random: true }).id);
    expect(seen.size).toBeGreaterThan(1);
  });

  it('leaves the deterministic queue order untouched by stageOf', () => {
    // Fewest reviews first still wins on the queue path, regardless of stage:
    // stage priority is a random-draw rule only.
    const queued = [
      { ...staged('i1', 'Idea'), feedbacks: [{ id: 'x' }, { id: 'y' }] },
      staged('e1', 'Endorsed'),
    ];
    expect(pickNextWork(queued, { stageOf }).id).toBe('e1');
  });
});
