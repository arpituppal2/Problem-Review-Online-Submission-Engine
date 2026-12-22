import { describe, it, expect, beforeEach } from 'vitest';
import {
  mergePersonalThemeOverride,
  readStoredThemeOverride,
  writeStoredThemeOverride,
  THEME_OVERRIDE_STORAGE_KEY,
  CUSTOM_THEME_STORAGE_KEY,
} from '../utils/ConfigContext.jsx';

describe('themeOverridePersistence & mergePersonalThemeOverride', () => {
  const store = new Map();
  beforeEach(() => {
    store.clear();
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
      clear: () => store.clear(),
    };
  });

  const baseOrg = {
    id: 'test-org',
    lightTheme: {
      primaryColor: '#2774AE',
      accentColor: '#2774AE',
      sidebarColor: '#F7F7F8',
      ctaColor: '#FFD100',
    },
    darkTheme: {
      primaryColor: '#68ACE5',
      accentColor: '#68ACE5',
      sidebarColor: '#0A0A0C',
      ctaColor: '#FFD100',
    },
  };

  it('merges personal lightTheme override and propagates custom sidebarColor to dark mode', () => {
    const override = {
      lightTheme: {
        primaryColor: '#5C7CFA',
        accentColor: '#4C6EF5',
        sidebarColor: '#1A1B1E',
        ctaColor: '#FFD43B',
      },
    };

    const merged = mergePersonalThemeOverride(baseOrg, override);

    expect(merged.lightTheme.sidebarColor).toBe('#1A1B1E');
    expect(merged.darkTheme.sidebarColor).toBe('#1A1B1E');
    expect(merged.lightTheme.primaryColor).toBe('#5C7CFA');
    expect(merged.darkTheme.ctaColor).toBe('#FFD43B');
  });

  it('supports flat palette override object', () => {
    const flatOverride = {
      sidebarColor: '#241F1B',
      primaryColor: '#B4372C',
      accentColor: '#B4372C',
      ctaColor: '#E8A33D',
    };

    const merged = mergePersonalThemeOverride(baseOrg, flatOverride);

    expect(merged.lightTheme.sidebarColor).toBe('#241F1B');
    expect(merged.darkTheme.sidebarColor).toBe('#241F1B');
    expect(merged.lightTheme.primaryColor).toBe('#B4372C');
  });

  it('returns original organization if override is empty or invalid', () => {
    expect(mergePersonalThemeOverride(baseOrg, null)).toBe(baseOrg);
    expect(mergePersonalThemeOverride(baseOrg, {})).toBe(baseOrg);
    expect(mergePersonalThemeOverride(baseOrg, { lightTheme: {} })).toBe(baseOrg);
  });

  it('writes and reads stored theme override in localStorage', () => {
    const override = {
      lightTheme: { sidebarColor: '#1A1B1E' },
      darkTheme: { sidebarColor: '#1A1B1E' },
    };

    writeStoredThemeOverride(override);
    expect(localStorage.getItem(THEME_OVERRIDE_STORAGE_KEY)).toBe(JSON.stringify(override));

    const read = readStoredThemeOverride();
    expect(read).toEqual(override);

    writeStoredThemeOverride(null);
    expect(localStorage.getItem(THEME_OVERRIDE_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(CUSTOM_THEME_STORAGE_KEY)).toBeNull();
    expect(readStoredThemeOverride()).toBeNull();
  });
});
