// @vitest-environment jsdom
//
// The queue reorder is a DOM swap, so the helper has to capture the old boxes
// and animate the delta itself. These tests pin that math, the cleanup of an
// in-flight pass, and the reduced-motion escape hatch.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureRects, playRects } from '../v2/lib/flipList.js';

const box = (top, left = 0) => ({
  top,
  left,
  bottom: top + 32,
  right: left + 120,
  width: 120,
  height: 32,
});

function item(key, top, left = 0, playing = []) {
  const animate = vi.fn();
  return {
    key,
    animate,
    getAttribute: (name) => (name === 'data-section-id' ? key : null),
    getBoundingClientRect: () => box(top, left),
    getAnimations: () => playing,
  };
}

const containerOf = (nodes) => ({ querySelectorAll: () => nodes });

beforeEach(() => {
  window.matchMedia = vi.fn(() => ({ matches: false }));
});

afterEach(() => {
  delete window.matchMedia;
});

describe('list FLIP', () => {
  it('captures every reorderable item by its section id', () => {
    const nodes = [item('review', 0), item('drafts', 40)];
    const rects = captureRects(containerOf(nodes), '.v2-hub-filter__item');
    expect([...rects.keys()]).toEqual(['review', 'drafts']);
    expect(rects.get('drafts').top).toBe(40);
  });

  it('slides every item by its own measured delta', () => {
    const moved = item('drafts', 0);
    const still = item('review', 40);
    const previous = new Map([
      ['drafts', box(40)],
      ['review', box(0)],
    ]);
    const played = playRects(
      containerOf([moved, still]),
      '.v2-hub-filter__item',
      previous,
    );
    expect(played).toBe(2);
    expect(moved.animate).toHaveBeenCalledWith(
      [{ transform: 'translate(0px, 40px)' }, { transform: 'translate(0, 0)' }],
      { duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
    );
    expect(still.animate).toHaveBeenCalledWith(
      [{ transform: 'translate(0px, -40px)' }, { transform: 'translate(0, 0)' }],
      expect.any(Object),
    );
  });

  it('cancels an in-flight pass before starting the next one', () => {
    const inFlight = { cancel: vi.fn() };
    const moved = item('drafts', 0, 0, [inFlight]);
    playRects(
      containerOf([moved]),
      '.v2-hub-filter__item',
      new Map([['drafts', box(40)]]),
    );
    expect(inFlight.cancel).toHaveBeenCalledTimes(1);
    expect(moved.animate).toHaveBeenCalledTimes(1);
  });

  it('keeps the instant swap when the visitor asked for reduced motion', () => {
    window.matchMedia = vi.fn(() => ({ matches: true }));
    const moved = item('drafts', 0);
    const played = playRects(
      containerOf([moved]),
      '.v2-hub-filter__item',
      new Map([['drafts', box(40)]]),
    );
    expect(played).toBe(0);
    expect(moved.animate).not.toHaveBeenCalled();
  });

  it('does nothing when there is no previous measurement', () => {
    const moved = item('drafts', 0);
    expect(playRects(containerOf([moved]), '.v2-hub-filter__item', null)).toBe(0);
    expect(moved.animate).not.toHaveBeenCalled();
  });
});
