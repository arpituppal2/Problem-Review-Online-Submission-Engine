import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const jsx = readFileSync(new URL('../v2/pages/Leaderboard.jsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../v2/pages/Leaderboard.css', import.meta.url), 'utf8');

describe('Leaderboard layout', () => {
  it('puts the season switch on the title line, at its right edge', () => {
    const header = jsx.slice(jsx.indexOf('<Header'), jsx.indexOf('v2-page v2-lb-page'));
    expect(header).toContain('right={');
    expect(header).toContain('v2-lb-tabs');
    expect(header).toContain('aria-label="Leaderboard range"');
    // The toolbar is the search field alone now; no second copy of the tabs.
    const toolbar = jsx.slice(jsx.indexOf('v2-lb-toolbar'), jsx.indexOf('v2-lb-podium'));
    expect(toolbar).not.toContain('v2-lb-tabs');
    expect(jsx).not.toContain('v2-lb-actions');
  });

  it('keeps every stat column at laptop widths', () => {
    const laptop = css.slice(
      css.indexOf('@media (max-width: 1500px)'),
      css.indexOf('@media (max-width: 960px)')
    );
    expect(laptop).not.toContain('nth-child(n + 3):not(:last-child)');
    expect(laptop).not.toContain('grid-template-columns: 40px');
    expect(css).toMatch(
      /grid-template-columns: 42px minmax\(150px, 1\.4fr\) repeat\(7, minmax\(72px, 0\.6fr\)\)/
    );
    expect(css).toMatch(/min-width: 780px/);
    expect(css).toMatch(/\.v2-lb-tbl\s*\{[^}]*overflow-x:\s*auto/s);
  });

  it('only collapses to three columns on phones', () => {
    const phone = css.slice(css.indexOf('@media (max-width: 960px)'));
    expect(phone).toContain('nth-child(n + 3):not(.v2-lb-points)');
    expect(phone).toContain('.v2-lb-tr.head');
  });

  it('gives the top three medal colours', () => {
    expect(jsx).toContain('rank-${r.rank}');
    expect(jsx).toContain('rank-${row.rank}');
    expect(css).toContain('.v2-lb-tr.rank-1');
    expect(css).toContain('.v2-lb-podium-card.rank-3');
  });
});
