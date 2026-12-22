import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../styles/base.css', import.meta.url), 'utf8');

describe('Skip link focus shape', () => {
  it('keeps its rounded corners when keyboard focus reveals it', () => {
    const base = css.match(/\.skip-link\s*\{[^}]*\}/s)?.[0] || '';
    expect(base).toMatch(/border-radius:\s*var\(--radius-btn,\s*6px\)/);
    const focus = css.match(/\.skip-link:focus\s*\{[^}]*\}/s)?.[0] || '';
    expect(focus).toMatch(/transform:\s*translateY\(0\)/);
    expect(focus).toMatch(/outline:\s*2px solid var\(--color-accent\)/);
    expect(focus).not.toMatch(/border-radius/);
  });
});
