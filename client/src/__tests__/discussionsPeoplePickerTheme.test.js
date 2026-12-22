import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../v2/pages/Discussions.css', import.meta.url), 'utf8');

const rule = (selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`));
  return match ? match[1] : '';
};

describe('Discussions people picker theme', () => {
  it('uses the theme panel for both populated people surfaces', () => {
    expect(rule('.v2-disc-member-dropdown')).toContain('background: var(--panel);');
    expect(rule('.v2-disc-addmember-popover')).toContain('background: var(--panel);');
    expect(css).not.toContain('var(--panel-popover');
  });
});
