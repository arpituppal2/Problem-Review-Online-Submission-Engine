import { describe, it, expect } from 'vitest';
import {
  rgbToHex,
  hexToRgb,
  rgbToHsl,
  hslToHex,
  getContrastRatio,
  generateThemeFromColors,
} from '../utils/themeExtractor';

describe('themeExtractor', () => {
  it('converts between RGB, HEX, and HSL accurately', () => {
    const hex = '#2774ae';
    const rgb = hexToRgb(hex);
    expect(rgb).toEqual([39, 116, 174]);
    expect(rgbToHex(...rgb).toLowerCase()).toBe(hex.toLowerCase());

    const hsl = rgbToHsl(...rgb);
    expect(Math.round(hsl[0])).toBe(206);
    expect(hslToHex(...hsl).toLowerCase()).toBe(hex.toLowerCase());
  });

  it('computes contrast ratios according to WCAG formula', () => {
    // White on Black is 21:1
    const maxContrast = Number(getContrastRatio('#ffffff', '#000000'));
    expect(maxContrast).toBeGreaterThan(20);

    // Same color has contrast 1:1
    const sameContrast = Number(getContrastRatio('#2774ae', '#2774ae'));
    expect(sameContrast).toBeCloseTo(1, 1);
  });

  it('generates complete light and dark themes for JHU baby blue', () => {
    const jhuBabyBlue = '#68ace5';
    const theme = generateThemeFromColors(jhuBabyBlue);

    expect(theme.light).toBeDefined();
    expect(theme.dark).toBeDefined();
    expect(theme.light.primaryColor).toBe(jhuBabyBlue);
    expect(theme.light.backgroundColor).toBeDefined();
    expect(theme.dark.backgroundColor).toBeDefined();
    expect(theme.dark.textColor).toBe('#D9E9F7');
  });

  it('generates complete light and dark themes for Berkeley navy and gold', () => {
    const berkeleyNavy = '#003262';
    const californiaGold = '#fdb515';
    const theme = generateThemeFromColors(berkeleyNavy, californiaGold);

    expect(theme.light.primaryColor).toBe(berkeleyNavy);
    expect(theme.light.ctaColor).toBe(californiaGold);
    expect(theme.dark.sidebarColor).toBeDefined();
  });
});
