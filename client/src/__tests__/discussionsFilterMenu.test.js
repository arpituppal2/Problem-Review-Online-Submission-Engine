// The filter button sits at the left edge of the Discussions rail. Its menu
// must open into the rail (left-aligned to the button); a right-aligned menu
// extends under the workspace sidebar, leaving only a blank strip visible.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../v2/pages/Discussions.css', import.meta.url), 'utf8');

const rule = (selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`));
  return match ? match[1] : '';
};

describe('Discussions tag filter menu', () => {
  it('opens into the thread rail instead of under the workspace sidebar', () => {
    const menu = rule('.v2-disc-filterwrap .v2-disc-filtermenu');

    expect(menu).toContain('left: 0;');
    expect(menu).toContain('right: auto;');
    expect(menu).toContain('max-width: calc(100vw - 24px);');
  });
});
