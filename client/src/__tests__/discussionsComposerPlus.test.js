// The composer row aligns its children to the bottom. The attach button is
// shorter than the textarea, so it needs a bottom offset to sit on the same
// visual line as the preview, emoji and send controls. A later `margin: 0`
// used to override that offset and drop the plus to the composer's edge.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../v2/pages/Discussions.css', import.meta.url), 'utf8');

const rule = (selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`));
  return match ? match[1] : '';
};

describe('Discussions composer attach button', () => {
  it('keeps its bottom offset instead of sitting on the row edge', () => {
    const plus = rule('.v2-disc-elastic-plus');

    expect(plus).toMatch(/margin:\s*0 0 4px;/);
    expect(plus).not.toMatch(/margin:\s*0;/);
  });
});
