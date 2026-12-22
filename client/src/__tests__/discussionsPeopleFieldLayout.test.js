import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../v2/pages/Discussions.css', import.meta.url), 'utf8');

const rule = (selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`));
  return match ? match[1] : '';
};

describe('Discussions people field layout', () => {
  it('keeps selected people on one row instead of pushing the composer down', () => {
    const box = rule('.v2-disc-member-box');
    const scroller = rule('.v2-disc-chip-scroller');

    expect(box).toContain('flex-wrap: nowrap;');
    expect(box).toContain('overflow: hidden;');
    expect(scroller).toContain('overflow-x: auto;');
    expect(scroller).toContain('min-width: 0;');
    expect(rule('.v2-disc-member-input')).toContain('flex: 1 0 140px;');
  });
});
