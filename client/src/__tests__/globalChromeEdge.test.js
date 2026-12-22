// Shared chrome (global toast + cookie consent) must paint the same raised
// edge as the rest of the product. These live outside the v2 stylesheets, so
// they resolve --edge-line when the app shell is mounted and fall back to the
// same contrast-mixed hairline on the public pages — never the pre-v2 flat
// `--linear-border`, which is theme-blind and stayed light-mode grey in dark.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../styles/toast.css', import.meta.url), 'utf8');

const bodyOf = (selector) => {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} is declared`).toBeGreaterThan(-1);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
};

const edgeHairline = /border:\s*(?:1px|var\(--hairline, 0\.5px\))\s+solid\s+var\(\s*--edge-line,/;

describe('Shared toast and cookie chrome', () => {
  it('raises the toast with the contrast-driven edge instead of the flat border', () => {
    const body = bodyOf('.toast');
    expect(body).toMatch(edgeHairline);
    expect(body).not.toMatch(/--linear-border|--color-divider/);
    // Falls back to the same mix when the v2 token set is not mounted.
    expect(body).toMatch(/color-mix\(in srgb, var\(--panel-edge, var\(--color-border\)\) 85%, transparent\)/);
  });

  it('gives the consent panel the hairline and the lower cast', () => {
    const body = bodyOf('.cookie-toast__panel');
    expect(body).toMatch(edgeHairline);
    expect(body).toMatch(/box-shadow:\s*var\(\s*--edge-shadow-card,/);
  });

  it('leaves no pre-v2 border token anywhere in the file', () => {
    expect(css).not.toMatch(/var\(--linear-border/);
    expect(css).not.toMatch(/var\(--color-divider/);
  });
});
