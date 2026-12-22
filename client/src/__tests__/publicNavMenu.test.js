import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/*
  The public navbar's dropdowns hang below their labels. That 6px of air used to
  be a dead band: leaving the label to travel down into the menu dropped :hover,
  so the menu vanished before the pointer arrived. These invariants keep the hit
  area continuous — a browser test confirmed the old rules dismissed the menu
  after one 2px step.
*/
const here = path.dirname(fileURLToPath(import.meta.url));
const css = readFileSync(path.join(here, '../v2/public/public-pages.css'), 'utf8');

const block = (selector) => {
  const start = css.indexOf(selector);
  if (start === -1) return '';
  return css.slice(start, css.indexOf('}', start) + 1);
};

describe('public navbar dropdowns', () => {
  it('bridges the gap between label and panel', () => {
    const bridge = block('.v2-pub-nav__item.has-menu::after');
    expect(bridge).toContain('top: 100%');
    expect(bridge).toMatch(/height:\s*\d+px/);
    expect(bridge).not.toContain('pointer-events: none');
  });

  it('never disables pointer events on the panel, even while hidden', () => {
    const panel = block('.v2-pub-nav__menu {');
    expect(panel).not.toContain('pointer-events: none');
  });

  it('delays visibility on close so re-entry still counts as hover', () => {
    const panel = block('.v2-pub-nav__menu {');
    expect(panel).toMatch(/visibility var\(--motion-duration-0\)/);
  });

  it('opens the panel on hover and on the keyboard-managed open state', () => {
    expect(css).toContain('.v2-pub-nav__item.has-menu:hover .v2-pub-nav__menu');
    expect(css).toContain('.v2-pub-nav__item.has-menu.is-open .v2-pub-nav__menu');
  });

  it('keeps menu rows at a 28px touch target', () => {
    const row = block('.v2-pub-nav__menu a {');
    expect(row).toMatch(/min-height:\s*28px/);
  });
});
