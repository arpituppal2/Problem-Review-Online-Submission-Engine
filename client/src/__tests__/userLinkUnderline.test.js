import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

describe('UserLink dynamic underline', () => {
  it('uses typographic text-decoration instead of border-bottom so underline matches glyph width', () => {
    const cssPath = fileURLToPath(new URL('../v2/components/UserLink.css', import.meta.url));
    const css = readFileSync(cssPath, 'utf8');

    // Must not use box-spanning border-bottom for hover underlines
    expect(css).not.toMatch(/border-bottom:\s*1px\s+solid/);
    expect(css).not.toMatch(/border-bottom-color/);

    // Must use text-decoration with offset and crisp 1px thickness
    expect(css).toMatch(/text-decoration:\s*underline/);
    expect(css).toMatch(/text-underline-offset:\s*3px/);
    expect(css).toMatch(/text-decoration-thickness:\s*1px/);
    expect(css).toMatch(/text-decoration-skip-ink:\s*auto/);

    // Text container inherits dynamic sizing
    expect(css).toMatch(/\.v2-user-link__text\s*\{[^}]*display:\s*inline/);
  });
});
