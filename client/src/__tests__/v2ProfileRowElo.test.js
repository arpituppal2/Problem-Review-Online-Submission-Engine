// A member's submission is a problem, so the number in its row is that
// problem's Elo — the same rating My Problems reads — not the author's own
// 1-10 difficulty. The row used to render "Diff 6/10", and the colleague
// profile route never selected eloRating, so both halves are pinned here.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const profile = readFileSync(new URL('../v2/pages/Profile.jsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../v2/pages/Profile.css', import.meta.url), 'utf8');
const serverUser = readFileSync(
  new URL('../../../server/src/routes/user.js', import.meta.url),
  'utf8'
);

describe('Profile submission rows', () => {
  it('renders the problem Elo instead of its difficulty', () => {
    expect(profile).toContain('problem.rating ?? problem.eloRating');
    expect(profile).not.toContain('Diff {difficulty}/10');
    expect(profile).toContain('className="v2-prof-row__elo"');
    expect(profile).toContain('<em>Elo</em>');
  });

  it('styles the Elo chip as part of the row tag group', () => {
    expect(css).toMatch(/.v2-prof-topic,\s*\.v2-prof-row__elo/);
    expect(css).toMatch(/\.v2-prof-row__elo em\s*\{/);
  });

  it("ships eloRating on another member's problem rows", () => {
    const colleagueRoute = serverUser.slice(serverUser.indexOf("router.get('/:id'"));
    expect(colleagueRoute).toContain('eloRating: true');
  });
});
