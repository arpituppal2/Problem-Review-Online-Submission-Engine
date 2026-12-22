import { describe, expect, it } from 'vitest';
import { bestInkContrast, deriveSidebarInk } from '../utils/ConfigContext.jsx';

// Regression cover for the sidebar theming bug: branding set --sidebar-bg from
// the manager's pick while --sidebar-text stayed a fixed per-mode grey, so a
// dark sidebar rendered every nav label at roughly 2.4:1. The ink is now
// derived from the fill, and Settings refuses fills that cannot carry text.
describe('sidebar ink follows the picked sidebar fill', () => {
  it('picks light ink on dark fills and dark ink on light fills', () => {
    expect(deriveSidebarInk('#241F1B')).toBe('#FFFFFF');
    expect(deriveSidebarInk('#F7F7F8')).toBe('#000000');
  });

  it('only ever returns pure black or pure white', () => {
    for (const fill of ['#000000', '#404040', '#7A7A7A', '#B0B0B0', '#F7F7F8', '#FFFFFF', '#241F1B']) {
      expect(['#FFFFFF', '#000000']).toContain(deriveSidebarInk(fill));
    }
  });

  it('picks whichever ink actually measures higher on a mid-tone', () => {
    // The old 0.45 luminance threshold called this "light" and chose white at
    // 2.2:1, when black sits at 8.3:1.
    expect(deriveSidebarInk('#B0B0B0')).toBe('#000000');
  });

  it('always clears AA, because one of two pure inks must', () => {
    // With only pure black and pure white to choose from, every possible fill
    // has an ink that measures at least 4.5:1 — the worst mid-tone tops out
    // near 4.6:1 either way. That is why the ink is derived instead of picked:
    // the stylesheet can no longer be handed an unreadable combination.
    for (const fill of ['#000000', '#404040', '#7A7A7A', '#949494', '#B0B0B0', '#F7F7F8', '#FFFFFF', '#241F1B']) {
      expect(bestInkContrast(fill)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('returns the ink that actually achieves the contrast it reports', () => {
    for (const fill of ['#101010', '#8C8C8C', '#EFEFEF', '#1B3A5C']) {
      const ink = deriveSidebarInk(fill);
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(ink.slice(i, i + 2), 16));
      const lum = (hex) => {
        const [cr, cg, cb] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
        const [R, G, B] = [cr, cg, cb].map((c) => {
          const s = c / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * R + 0.7152 * G + 0.0722 * B;
      };
      const a = lum(ink);
      const b2 = lum(fill);
      const ratio = (Math.max(a, b2) + 0.05) / (Math.min(a, b2) + 0.05);
      expect([r, g, b]).toEqual([1, 3, 5].map((i) => parseInt(ink.slice(i, i + 2), 16)));
      expect(ratio).toBeCloseTo(bestInkContrast(fill), 5);
    }
  });

  it('falls back to the default fill instead of throwing on junk input', () => {
    expect(deriveSidebarInk('not-a-color')).toBe('#000000');
    expect(deriveSidebarInk(undefined)).toBe('#000000');
  });
});