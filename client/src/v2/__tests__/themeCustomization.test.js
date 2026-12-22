import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  CONTRAST_MAX,
  CONTRAST_MIN,
  DEFAULT_CUSTOM_THEME,
  DEFAULT_LIGHT_THEME,
  analyzeCustomTheme,
  clampContrast,
  clearCustomTheme,
  clearCustomThemeVars,
  contrastRatio,
  customThemeEqualsDefault,
  deriveCustomTheme,
  getCustomTheme,
  hasCustomTheme,
  normalizeHex,
  syncCustomThemeForTheme,
  writeCustomTheme,
} from '../themeCustomization.js';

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
    properties,
    getAttribute: () => 'dark',
    style: {
      setProperty: (key, value) => properties.set(key, value),
      removeProperty: (key) => properties.delete(key),
    },
  };
};

describe('theme customization', () => {
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', localStorageMock);
  });

  afterEach(() => {
    store.clear();
    vi.unstubAllGlobals();
  });

  it('normalises six- and three-digit hex colours and clamps contrast', () => {
    expect(normalizeHex('#abc')).toBe('#AABBCC');
    expect(normalizeHex('#12abEF')).toBe('#12ABEF');
    expect(normalizeHex('nope')).toBeNull();
    expect(clampContrast(2)).toBe(CONTRAST_MIN);
    expect(clampContrast(200)).toBe(CONTRAST_MAX);
    expect(clampContrast('30')).toBe(30);
    expect(clampContrast('nope')).toBe(DEFAULT_CUSTOM_THEME.contrast);
  });

  it('keeps body text and accents readable across dark, light, and low-contrast choices', () => {
    const themes = [
      DEFAULT_CUSTOM_THEME,
      { accent: '#6D78D5', sidebar: '#F2F4F8', background: '#FFFFFF', contrast: 30 },
      { accent: '#001573', sidebar: '#01040A', background: '#001573', contrast: 15 },
      { accent: '#050505', sidebar: '#050505', background: '#000000', contrast: 100 },
      { accent: '#FFC72C', sidebar: '#EFE9DE', background: '#F4F1EA', contrast: 15 },
    ];

    for (const theme of themes) {
      const vars = deriveCustomTheme(theme);
      const surfaces = [vars['--bg'], vars['--panel'], vars['--raised']];

      for (const surface of surfaces) {
        for (const token of ['--t1', '--t2', '--t3', '--t4', '--accent']) {
          expect(
            contrastRatio(vars[token], surface),
            `${token} on ${surface} for ${theme.background}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('lifts an unreadable accent while leaving readable accents untouched', () => {
    const readable = analyzeCustomTheme({ ...DEFAULT_CUSTOM_THEME, accent: '#FFC72C' });
    expect(readable.accentAdjusted).toBe(false);

    const lifted = analyzeCustomTheme({ ...DEFAULT_CUSTOM_THEME, accent: '#050505' });
    const vars = deriveCustomTheme({ ...DEFAULT_CUSTOM_THEME, accent: '#050505' });
    expect(lifted.accentAdjusted).toBe(true);
    expect(contrastRatio(vars['--accent'], vars['--bg'])).toBeGreaterThanOrEqual(4.5);
  });

  it('uses the contrast slider to lift muted text without dropping below AA', () => {
    const low = deriveCustomTheme({ ...DEFAULT_CUSTOM_THEME, contrast: 15 });
    const high = deriveCustomTheme({ ...DEFAULT_CUSTOM_THEME, contrast: 100 });
    expect(contrastRatio(high['--t2'], high['--bg'])).toBeGreaterThan(
      contrastRatio(low['--t2'], low['--bg']),
    );
    expect(contrastRatio(low['--t2'], low['--bg'])).toBeGreaterThanOrEqual(4.5);
  });

  it('moves the rail and gutter with contrast while keeping the canvas and accent fixed', () => {
    const source = {
      accent: '#2774AE',
      sidebar: '#EEF2F7',
      background: '#FFFFFF',
      contrast: 15,
    };
    const low = deriveCustomTheme(source);
    const base = deriveCustomTheme({ ...source, contrast: 30 });
    const high = deriveCustomTheme({ ...source, contrast: 100 });

    expect(base['--side-wash']).toBe('#EEF2F7');
    expect(low['--side-wash']).not.toBe(base['--side-wash']);
    expect(high['--side-wash']).not.toBe(base['--side-wash']);
    expect(contrastRatio(low['--side-wash'], low['--bg'])).toBeLessThan(
      contrastRatio(base['--side-wash'], base['--bg']),
    );
    expect(contrastRatio(high['--side-wash'], high['--bg'])).toBeGreaterThan(
      contrastRatio(base['--side-wash'], base['--bg']),
    );
    expect(high).not.toHaveProperty('--content-wash');
    expect(high['--bg']).toBe(source.background);
    expect(high['--panel']).toBe(source.background);
    expect(high['--accent']).toBe(low['--accent']);
    expect(high['--t2']).not.toBe(low['--t2']);
  });

  it('strengthens the main panel edge as contrast rises', () => {
    const low = deriveCustomTheme({ ...DEFAULT_LIGHT_THEME, contrast: 15 });
    const high = deriveCustomTheme({ ...DEFAULT_LIGHT_THEME, contrast: 100 });

    expect(
      contrastRatio(high['--panel-edge'], high['--panel']),
    ).toBeGreaterThan(contrastRatio(low['--panel-edge'], low['--panel']));
  });

  it('deepens the panel hairline and bottom shadow as contrast rises', () => {
    const low = deriveCustomTheme({ ...DEFAULT_LIGHT_THEME, contrast: 15 });
    const high = deriveCustomTheme({ ...DEFAULT_LIGHT_THEME, contrast: 100 });

    expect(parseFloat(high['--panel-hairline'])).toBeGreaterThan(
      parseFloat(low['--panel-hairline']),
    );
    expect(Number(high['--panel-shadow-contact'])).toBeGreaterThan(
      Number(low['--panel-shadow-contact']),
    );
    expect(Number(high['--panel-shadow-cast'])).toBeGreaterThan(
      Number(low['--panel-shadow-cast']),
    );
  });

  it('opens the default sidebar away from the main area as contrast rises', () => {
    const base = deriveCustomTheme({ ...DEFAULT_LIGHT_THEME, contrast: 30 });
    const low = deriveCustomTheme({ ...DEFAULT_LIGHT_THEME, contrast: 15 });
    const high = deriveCustomTheme({ ...DEFAULT_LIGHT_THEME, contrast: 100 });

    expect(low['--panel']).toBe(DEFAULT_LIGHT_THEME.background);
    expect(high['--side-wash-end']).not.toBe(low['--side-wash-end']);
    expect(high['--accent']).toBe(low['--accent']);
    expect(
      contrastRatio(low['--side-wash-end'], low['--panel']),
    ).toBeLessThan(contrastRatio(base['--side-wash-end'], base['--panel']));
    expect(
      contrastRatio(high['--side-wash-end'], high['--panel']),
    ).toBeGreaterThan(
      contrastRatio(low['--side-wash-end'], low['--panel']),
    );
  });

  it('moves the dark rail away from the dark canvas as contrast rises', () => {
    const base = deriveCustomTheme({ ...DEFAULT_CUSTOM_THEME, contrast: 30 });
    const high = deriveCustomTheme({ ...DEFAULT_CUSTOM_THEME, contrast: 100 });

    expect(high['--side-wash']).not.toBe(base['--side-wash']);
    expect(
      contrastRatio(high['--side-wash'], high['--bg']),
    ).toBeGreaterThan(contrastRatio(base['--side-wash'], base['--bg']));
  });

  it('persists a custom theme and reports defaults when nothing is saved', () => {
    expect(hasCustomTheme()).toBe(false);
    expect(getCustomTheme()).toEqual(DEFAULT_CUSTOM_THEME);

    writeCustomTheme({ accent: '#6d78d5', sidebar: '#0A0F1A', background: '#111827', contrast: 65 });
    expect(hasCustomTheme()).toBe(true);
    expect(getCustomTheme()).toEqual({
      accent: '#6D78D5',
      sidebar: '#0A0F1A',
      background: '#111827',
      contrast: 65,
    });
    expect(JSON.parse(store.get('prose:v2-appearance-css')).dark['--bg']).toBe('#111827');

    clearCustomTheme();
    expect(hasCustomTheme()).toBe(false);
    expect(store.has('prose:v2-appearance-css')).toBe(false);
    expect(customThemeEqualsDefault(DEFAULT_CUSTOM_THEME)).toBe(true);
  });

  it('keeps Light and Dark palettes independent', () => {
    writeCustomTheme(
      { accent: '#2774AE', sidebar: '#F6F5FA', background: '#FBFBFD', contrast: 48 },
      'light',
    );

    expect(hasCustomTheme('light')).toBe(true);
    expect(hasCustomTheme('dark')).toBe(false);
    expect(getCustomTheme('light')).toEqual({
      accent: '#2774AE',
      sidebar: '#F6F5FA',
      background: '#FBFBFD',
      contrast: 48,
    });
    expect(getCustomTheme('dark')).toEqual(DEFAULT_CUSTOM_THEME);
    expect(customThemeEqualsDefault(DEFAULT_LIGHT_THEME, 'light')).toBe(true);

    const root = makeRoot();
    syncCustomThemeForTheme('light', root);
    expect(root.properties.get('--bg')).toBe('#FBFBFD');
    expect(root.properties.get('--accent')).toBe('#2774AE');

    syncCustomThemeForTheme('dark', root);
    expect(root.properties.size).toBe(0);
  });

  it('applies overrides only while Dark is the resolved theme', () => {
    const darkRoot = makeRoot();
    writeCustomTheme({ accent: '#6D78D5', background: '#111827', contrast: 30 });

    syncCustomThemeForTheme('dark', darkRoot);
    expect(darkRoot.properties.get('--bg')).toBe('#111827');
    expect(darkRoot.properties.has('--accent')).toBe(true);
    expect(
      contrastRatio(darkRoot.properties.get('--accent'), darkRoot.properties.get('--bg')),
    ).toBeGreaterThanOrEqual(4.5);

    syncCustomThemeForTheme('light', darkRoot);
    expect(darkRoot.properties.size).toBe(0);
  });

  it('clears every inline property when the user resets', () => {
    const root = makeRoot();
    clearCustomThemeVars(root);
    expect(root.properties.size).toBe(0);
    writeCustomTheme({ ...DEFAULT_CUSTOM_THEME, accent: '#6D78D5' });
    syncCustomThemeForTheme('dark', root);
    expect(root.properties.size).toBeGreaterThan(0);

    clearCustomTheme();
    syncCustomThemeForTheme('dark', root);
    expect(root.properties.size).toBe(0);
  });

  it('turns the top of the contrast range into unmistakable borders', () => {
    const vars = (contrast) => deriveCustomTheme({ ...DEFAULT_LIGHT_THEME, contrast });
    const weight = (contrast) => contrastRatio(vars(contrast)['--line'], vars(contrast)['--panel']);

    // 100 is for desks that want the frame to bite: hairlines clear 3:1
    // against the panel, and the ramp is convex, so the last third of the
    // slider does most of the work instead of easing off at the top.
    expect(weight(100)).toBeGreaterThan(3);
    expect(weight(70)).toBeGreaterThan(weight(15));
    expect(weight(100) - weight(70)).toBeGreaterThan(weight(45) - weight(15));
    expect(parseFloat(vars(100)['--panel-hairline'])).toBeGreaterThan(70);
  });
});
