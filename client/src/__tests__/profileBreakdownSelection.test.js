// Selection is the soft wash, and it bans accent side-stripes and decorative
// outlines. The Points breakdown had both, so a chosen row read as a tab
// stuck to its leading edge.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const css = readFileSync(
  fileURLToPath(new URL('../v2/pages/Profile.css', import.meta.url)),
  'utf8',
);

/* The selector also appears earlier in a combined rule (`button:hover,
   button.on`), whose body is not the one under test — the last match is the
   rule that actually styles the chosen row. */
const rule = (selector) => {
  const needle = `${selector} {`;
  const at = css.lastIndexOf(needle);
  if (at === -1) return '';
  const open = at + needle.length - 1;
  const close = css.indexOf('}', open);
  return close === -1 ? '' : css.slice(open + 1, close);
};

describe('points breakdown selection', () => {
  it('keeps the rows free of separators between the pills and counts', () => {
    expect(rule('.v2-prof-breakdown button')).not.toContain('border-bottom');
  });

  it('marks the chosen row with the wash, not a stripe or an outlined pill', () => {
    const selected = rule('.v2-prof-breakdown button.on');
    expect(selected).toContain('background: var(--selected)');
    expect(selected).not.toContain('box-shadow');
    expect(selected).not.toContain('var(--accent)');

    const pill = rule('.v2-prof-breakdown button.on .v2-prof-pill');
    expect(pill).not.toContain('border-color');
    expect(pill).not.toContain('var(--accent)');

    // The keyboard ring stays: an outline, not a decorative border.
    expect(rule('.v2-prof-breakdown button:focus-visible')).toContain(
      'outline: 2px solid var(--accent)',
    );
  });
});
