// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyTheme } from '../v2/theme.js';

const originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
const originalVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');

const setHidden = (hidden) => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
};

afterEach(() => {
  vi.restoreAllMocks();
  if (originalHidden) Object.defineProperty(document, 'hidden', originalHidden);
  else delete document.hidden;
  if (originalVisibility) Object.defineProperty(document, 'visibilityState', originalVisibility);
  else delete document.visibilityState;
  delete document.startViewTransition;
  document.documentElement.setAttribute('data-theme', 'light');
  window.matchMedia = undefined;
});

describe('hidden-tab theme changes', () => {
  it('skips the View Transition and applies the theme directly while the tab is hidden', () => {
    document.documentElement.setAttribute('data-theme', 'light');
    window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const start = vi.fn(() => ({ finished: Promise.resolve() }));
    document.startViewTransition = start;
    setHidden(true);

    applyTheme('dark');

    expect(start).not.toHaveBeenCalled();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('still uses the View Transition while the tab is visible', () => {
    document.documentElement.setAttribute('data-theme', 'light');
    window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const start = vi.fn((update) => {
      update();
      return { finished: Promise.resolve() };
    });
    document.startViewTransition = start;
    setHidden(false);

    applyTheme('dark');

    expect(start).toHaveBeenCalledTimes(1);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
});
