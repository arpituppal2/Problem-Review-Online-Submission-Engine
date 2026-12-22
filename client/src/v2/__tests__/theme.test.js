import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  applyTheme,
  applyThemeForPath,
  getThemePreference,
  resolveTheme,
  setThemePreference,
  THEME_SWAP_EVENT,
} from '../theme.js';

const store = new Map();
const localStorageMock = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};

describe('v2 theme', () => {
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', localStorageMock);
  });

  afterEach(() => {
    store.clear();
    vi.unstubAllGlobals();
  });

  it('resolves system to light or dark', () => {
    expect(['light', 'dark']).toContain(resolveTheme('system'));
  });

  it('applies reading theme onto a root', () => {
    const root = { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; } };
    expect(applyTheme('reading', root)).toBe('reading');
    expect(root.getAttribute('data-theme')).toBe('reading');
  });

  it('cross-fades a changed theme through the browser view transition', async () => {
    const classes = new Set();
    const root = {
      attrs: { 'data-theme': 'light' },
      classList: {
        toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
      },
      setAttribute(k, v) { this.attrs[k] = v; },
      getAttribute(k) { return this.attrs[k]; },
    };
    const dispatchEvent = vi.fn();
    const startViewTransition = vi.fn((callback) => {
      callback();
      return { finished: Promise.resolve() };
    });
    vi.stubGlobal('document', { documentElement: root, startViewTransition });
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }), dispatchEvent });

    expect(applyTheme('dark', root)).toBe('dark');
    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(root.getAttribute('data-theme')).toBe('dark');
    await Promise.resolve();
    expect(dispatchEvent).toHaveBeenCalledTimes(1);
    expect(dispatchEvent.mock.calls[0][0].type).toBe(THEME_SWAP_EVENT);
  });

  it('repaints an auto code palette in the same swap as the interface', () => {
    store.set(
      'prose:v2-code',
      JSON.stringify({ theme: 'github-auto', size: 13, weight: 400 }),
    );
    const properties = new Map();
    const root = {
      attrs: { 'data-theme': 'light' },
      setAttribute(k, v) { this.attrs[k] = v; },
      getAttribute(k) { return this.attrs[k]; },
      style: {
        setProperty: (key, value) => properties.set(key, value),
        removeProperty: (key) => properties.delete(key),
      },
    };

    applyTheme('dark', root);

    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(root.getAttribute('data-code-theme')).toBe('github-auto');
    expect(properties.get('--code-bg')).toBe('#0d1117');
    expect(properties.get('--code-keyword')).toBe('#ff7b72');
  });

  it('runs the swap hook after the old capture and before the new one', () => {
    const root = {
      attrs: { 'data-theme': 'light' },
      setAttribute(k, v) { this.attrs[k] = v; },
      getAttribute(k) { return this.attrs[k]; },
    };
    const order = [];
    const startViewTransition = vi.fn((callback) => {
      order.push('old-captured');
      callback();
      order.push('new-captured');
      return { finished: Promise.resolve() };
    });
    vi.stubGlobal('document', { documentElement: root, startViewTransition });
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }), dispatchEvent: vi.fn() });

    applyTheme('dark', root, () => order.push('thumb-moved'));

    expect(order).toEqual(['old-captured', 'thumb-moved', 'new-captured']);
    expect(root.getAttribute('data-theme')).toBe('dark');
  });

  it('keeps property transitions off until the new snapshot is settled', async () => {
    const root = {
      attrs: { 'data-theme': 'light' },
      setAttribute(k, v) { this.attrs[k] = v; },
      getAttribute(k) { return this.attrs[k]; },
      removeAttribute(k) { delete this.attrs[k]; },
    };
    let finish;
    const startViewTransition = vi.fn((callback) => {
      callback();
      return { finished: new Promise((resolve) => { finish = resolve; }) };
    });
    vi.stubGlobal('document', { documentElement: root, startViewTransition });
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }), dispatchEvent: vi.fn() });

    applyTheme('dark', root);
    expect(root.getAttribute('data-theme-swapping')).toBe('');
    expect(root.getAttribute('data-theme')).toBe('dark');

    finish();
    await Promise.resolve();
    expect(root.getAttribute('data-theme-swapping')).toBeUndefined();
  });

  it('releases transition suppression after a direct swap', () => {
    vi.useFakeTimers();
    const root = {
      attrs: { 'data-theme': 'light' },
      setAttribute(k, v) { this.attrs[k] = v; },
      getAttribute(k) { return this.attrs[k]; },
      removeAttribute(k) { delete this.attrs[k]; },
    };
    vi.stubGlobal('document', { documentElement: root });
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }), dispatchEvent: vi.fn() });

    applyTheme('light', root);
    expect(root.getAttribute('data-theme-swapping')).toBe('');
    vi.advanceTimersByTime(32);
    expect(root.getAttribute('data-theme-swapping')).toBeUndefined();
    vi.useRealTimers();
  });

  it('announces after a skipped transition without an unhandled rejection', async () => {
    const root = {
      attrs: { 'data-theme': 'light' },
      setAttribute(k, v) { this.attrs[k] = v; },
      getAttribute(k) { return this.attrs[k]; },
    };
    const dispatchEvent = vi.fn();
    const startViewTransition = vi.fn((callback) => {
      callback();
      return { finished: Promise.reject(new Error('skipped')) };
    });
    vi.stubGlobal('document', { documentElement: root, startViewTransition });
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }), dispatchEvent });

    expect(applyTheme('dark', root)).toBe('dark');
    await Promise.resolve();
    await Promise.resolve();
    expect(dispatchEvent).toHaveBeenCalledTimes(1);
    expect(dispatchEvent.mock.calls[0][0].type).toBe(THEME_SWAP_EVENT);
  });

  it('swaps instantly when reduced motion is requested', () => {
    const root = {
      attrs: { 'data-theme': 'light' },
      setAttribute(k, v) { this.attrs[k] = v; },
      getAttribute(k) { return this.attrs[k]; },
    };
    const startViewTransition = vi.fn((callback) => callback());
    vi.stubGlobal('document', { documentElement: root, startViewTransition });
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });

    expect(applyTheme('dark', root)).toBe('dark');
    expect(startViewTransition).not.toHaveBeenCalled();
    expect(root.getAttribute('data-theme')).toBe('dark');
  });

  it('keeps the landing dark, other public routes light, and the preference on organizer routes', () => {
    const makeRoot = () => {
      const classes = new Set();
      return {
        attrs: {},
        classList: {
          toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
          contains: (name) => classes.has(name),
        },
        setAttribute(k, v) { this.attrs[k] = v; },
        getAttribute(k) { return this.attrs[k]; },
      };
    };

    const landingRoot = makeRoot();
    expect(applyThemeForPath('light', '/', landingRoot)).toBe('dark');
    expect(landingRoot.getAttribute('data-theme')).toBe('dark');
    expect(landingRoot.classList.contains('dark')).toBe(true);

    const publicRoot = makeRoot();
    expect(applyThemeForPath('dark', '/login', publicRoot)).toBe('light');
    expect(publicRoot.getAttribute('data-theme')).toBe('light');
    expect(publicRoot.classList.contains('dark')).toBe(false);

    const signupRoot = makeRoot();
    expect(applyThemeForPath('dark', '/signup', signupRoot)).toBe('light');

    const appRoot = makeRoot();
    expect(applyThemeForPath('dark', '/home', appRoot)).toBe('dark');
    expect(appRoot.getAttribute('data-theme')).toBe('dark');
    expect(appRoot.classList.contains('dark')).toBe(true);
  });

  it('persists preference', () => {
    const root = { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; } };
    // setThemePreference calls applyTheme without root — stub document
    vi.stubGlobal('document', { documentElement: root });
    setThemePreference('dark');
    expect(getThemePreference()).toBe('dark');
    expect(root.getAttribute('data-theme')).toBe('dark');
  });

  it('rejects unknown preference', () => {
    vi.stubGlobal('document', { documentElement: { setAttribute() {} } });
    expect(setThemePreference('neon')).toBe('system');
  });
});
