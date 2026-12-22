import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { CODE_APPEARANCE_EVENT } from '../../utils/codeAppearanceEvent.js';
import {
  CODE_APPEARANCE_KEY,
  CODE_COLOR_VARS,
  CODE_FONT_SIZES,
  CODE_FONT_WEIGHT_LABELS,
  CODE_FONT_WEIGHTS,
  CODE_THEMES,
  DEFAULT_CODE_APPEARANCE,
  applyCodeAppearance,
  clearCodeAppearance,
  codeAppearanceEqualsDefault,
  getCodeAppearance,
  getCodeThemeDefinition,
  getCodeThemePalette,
  sanitizeCodeAppearance,
  saveCodeAppearance,
} from '../codeTheme.js';

const store = new Map();
const localStorageMock = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key),
  clear: () => store.clear(),
};

const makeRoot = () => {
  const properties = new Map();
  return {
    dataset: {},
    attrs: {},
    properties,
    setAttribute(key, value) {
      this.attrs[key] = value;
    },
    getAttribute(key) {
      return this.attrs[key] ?? null;
    },
    removeAttribute(key) {
      delete this.attrs[key];
    },
    style: {
      setProperty: (key, value) => properties.set(key, value),
      removeProperty: (key) => properties.delete(key),
      getPropertyValue: (key) => properties.get(key) || '',
    },
  };
};

describe('code appearance', () => {
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', localStorageMock);
  });

  afterEach(() => {
    store.clear();
    vi.unstubAllGlobals();
  });

  it('defaults to the interface palette at the current editor size', () => {
    expect(getCodeAppearance()).toEqual(DEFAULT_CODE_APPEARANCE);
    expect(getCodeThemeDefinition('nope')).toEqual(CODE_THEMES[0]);
    expect(codeAppearanceEqualsDefault(DEFAULT_CODE_APPEARANCE)).toBe(true);
  });

  it('offers every integer size from 8 through 20 and distinct weights', () => {
    expect(CODE_FONT_SIZES).toEqual(
      Array.from({ length: 13 }, (_, index) => index + 8),
    );
    expect(CODE_FONT_WEIGHTS).toEqual([400, 600, 700]);
    expect(new Set(Object.values(CODE_FONT_WEIGHTS)).size).toBe(
      CODE_FONT_WEIGHTS.length,
    );
    expect(new Set(Object.values(CODE_FONT_WEIGHTS)).size).toBe(
      new Set(Object.values(CODE_FONT_WEIGHT_LABELS)).size,
    );
  });

  it('migrates the old linear-colorblind id and rejects unknown themes', () => {
    expect(sanitizeCodeAppearance({ theme: 'linear-colorblind' }).theme).toBe('linear-light');
    expect(
      sanitizeCodeAppearance({ theme: 'neon', size: 44, weight: 900 }),
    ).toEqual(DEFAULT_CODE_APPEARANCE);
    for (const size of CODE_FONT_SIZES) {
      expect(sanitizeCodeAppearance({ size }).size).toBe(size);
    }
    for (const weight of CODE_FONT_WEIGHTS) {
      expect(sanitizeCodeAppearance({ weight }).weight).toBe(weight);
    }
  });

  it('persists a palette and type choice and applies every code variable', () => {
    const root = makeRoot();
    const saved = saveCodeAppearance(
      { theme: 'linear-dark', size: 20, weight: 700 },
      root,
    );

    expect(saved).toEqual({ theme: 'linear-dark', size: 20, weight: 700 });
    expect(getCodeAppearance()).toEqual(saved);
    expect(root.dataset.codeTheme).toBe('linear-dark');
    expect(root.attrs['data-code-theme']).toBe('linear-dark');
    expect(root.properties.get('--code-bg')).toBe('#111212');
    expect(root.properties.get('--code-keyword')).toBe('#f79ce0');
    expect(root.properties.get('--code-font-size')).toBe('20px');
    expect(root.properties.get('--code-font-weight')).toBe('700');
    for (const property of CODE_COLOR_VARS) {
      expect(root.properties.has(property)).toBe(true);
    }
  });

  it('removes the palette when switching back to Match interface', () => {
    const root = makeRoot();
    saveCodeAppearance({ theme: 'github-dark', size: 13, weight: 400 }, root);
    applyCodeAppearance({ theme: 'interface', size: 13, weight: 400 }, root);

    expect(root.dataset.codeTheme).toBeUndefined();
    expect(root.attrs['data-code-theme']).toBeUndefined();
    expect(root.properties.has('--code-bg')).toBe(false);
    expect(root.properties.get('--code-font-size')).toBe('13px');
  });

  it('clears storage and palette variables on reset', () => {
    const root = makeRoot();
    saveCodeAppearance({ theme: 'solarized-light', size: 8, weight: 600 }, root);

    expect(clearCodeAppearance(root)).toEqual(DEFAULT_CODE_APPEARANCE);
    expect(store.has(CODE_APPEARANCE_KEY)).toBe(false);
    expect(getCodeAppearance()).toEqual(DEFAULT_CODE_APPEARANCE);
    expect(root.dataset.codeTheme).toBeUndefined();
    expect(root.properties.has('--code-bg')).toBe(false);
    expect(root.properties.get('--code-font-size')).toBe('13px');
  });

  it('offers the real light, dark and auto code palettes shown in settings', () => {
    const ids = CODE_THEMES.map((theme) => theme.id);
    expect(ids).toEqual([
      'interface',
      'linear-auto',
      'linear-light',
      'linear-dark',
      'github-auto',
      'github-light',
      'github-dark',
      'solarized-light',
      'solarized-dark',
    ]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(CODE_THEMES.find((theme) => theme.id === 'github-dark')?.tone).toBe('dark');
    expect(CODE_THEMES.find((theme) => theme.id === 'github-auto')?.tone).toBe('auto');
    expect(CODE_THEMES.find((theme) => theme.id === 'linear-auto')?.tone).toBe('auto');
  });

  it('follows the interface tone for GitHub Auto and Linear Auto', () => {
    const root = makeRoot();
    root.attrs['data-theme'] = 'light';

    saveCodeAppearance({ theme: 'github-auto', size: 13, weight: 400 }, root);
    expect(root.attrs['data-code-theme']).toBe('github-auto');
    expect(root.properties.get('--code-bg')).toBe('#ffffff');
    expect(root.properties.get('--code-keyword')).toBe('#cf222e');

    root.attrs['data-theme'] = 'dark';
    applyCodeAppearance({ theme: 'github-auto', size: 13, weight: 400 }, root);
    expect(root.properties.get('--code-bg')).toBe('#0d1117');
    expect(root.properties.get('--code-keyword')).toBe('#ff7b72');

    expect(getCodeThemePalette('linear-auto', 'light').bg).toBe('#f8f8f9');
    expect(getCodeThemePalette('linear-auto', 'dark').bg).toBe('#111212');
    expect(getCodeThemePalette('linear-dark', 'light').bg).toBe('#111212');
  });

  it('announces typography changes so mounted editors can remeasure', () => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', { dispatchEvent });
    const root = makeRoot();

    applyCodeAppearance({ theme: 'interface', size: 13, weight: 400 }, root);
    expect(dispatchEvent).toHaveBeenCalledTimes(1);
    expect(dispatchEvent.mock.calls[0][0].type).toBe(CODE_APPEARANCE_EVENT);

    dispatchEvent.mockClear();
    applyCodeAppearance({ theme: 'github-dark', size: 13, weight: 400 }, root);
    expect(dispatchEvent).not.toHaveBeenCalled();

    applyCodeAppearance({ theme: 'github-dark', size: 9, weight: 400 }, root);
    expect(dispatchEvent).toHaveBeenCalledTimes(1);
  });
});
