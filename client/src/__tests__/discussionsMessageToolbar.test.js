// The message action bar floats above its row. At the top of the reading pane
// that overhang met the scroll edge, so the first message's hover bar was cut
// in half. The pane now reserves the overhang on its first row only; the bar
// itself stays role-driven and can change width without affecting the fix.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../v2/pages/Discussions.css', import.meta.url), 'utf8');

const rule = (selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`));
  return match ? match[1] : '';
};

describe('Discussions first-message action bar', () => {
  it('reserves at least the bar overhang above the first message', () => {
    const bar = rule('.v2-disc-action-bar');
    const top = Number.parseFloat(bar.match(/top:\s*(-?[\d.]+)px/)?.[1] || '0');
    const clearance = Number.parseFloat(
      rule('.v2-disc-msgs > .v2-disc-msg:first-child').match(
        /margin-top:\s*([\d.]+)px/,
      )?.[1] || '0',
    );

    expect(top).toBeLessThan(0);
    expect(clearance).toBeGreaterThanOrEqual(Math.abs(top));
  });
});
