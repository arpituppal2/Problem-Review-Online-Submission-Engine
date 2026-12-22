import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../v2/styles/scout.css', import.meta.url), 'utf8');

describe('Scout Thinking Orb accent color', () => {
  it('colors the empty-state hero orb with the accent token instead of grey ink', () => {
    const hero = css.match(/\.scout-hero\s*\{[^}]*\}/)?.[0] || '';
    expect(hero).toMatch(/color:\s*var\(--accent\)/);
    expect(css).not.toMatch(/\.scout-hero[^{]*\{[^}]*color:\s*color-mix\(in srgb, var\(--t1\)/s);
  });

  it('colors the waiting and diagram-loading Thinking Orbs with the accent token', () => {
    expect(css).toMatch(/\.scout-wait\s*>\s*svg[^{]*\{[^}]*color:\s*var\(--accent\)/s);
    expect(css).toMatch(/\.scout-tikz-preview\.is-loading\s*>\s*svg[^{]*\{[^}]*color:\s*var\(--accent\)/s);
  });

  it('colors the Scout button orb on the main Scout page, including the active pill', () => {
    expect(css).toMatch(/\.v2-app\[data-scout-page="1"\]\s+\.v2-fl--scout\s+\.v2-fl__orb\s*\{[^}]*color:\s*var\(--accent\)/s);
    expect(css).toMatch(/\.v2-app\[data-scout-page="1"\]\s+\.v2-fl--scout\.on\s+\.v2-fl__orb\s*\{[^}]*color:\s*var\(--accent\)/s);
  });

  it('colors the bottom-bar Scout orb everywhere, not only on the Scout page', () => {
    expect(css).toMatch(/\.v2-statusbar\s+\.v2-fl--scout\s+\.v2-fl__orb\s*\{[^}]*color:\s*var\(--accent\)/s);
    expect(css).toMatch(/\.v2-statusbar\s+\.v2-fl--scout\.on\s+\.v2-fl__orb\s*\{[^}]*color:\s*var\(--accent\)/s);
  });

  it('colors the active thinking orb and the dock header orb with the accent token', () => {
    expect(css).toMatch(/\.scout-thinking-orb\s*\{[^}]*color:\s*var\(--accent\)/s);
    expect(css).toMatch(/\.scout-dock-title-orb[^{]*\{[^}]*color:\s*var\(--accent\)/s);
    expect(css).not.toMatch(/\.v2-floaters--orb-only \.v2-fl--scout\.on\s*\{[^}]*background:\s*var\(--ink\)/s);
  });
});
