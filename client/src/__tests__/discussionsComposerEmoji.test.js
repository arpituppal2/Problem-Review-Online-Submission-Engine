// The composer clips its rounded corners with overflow: hidden. Its emoji
// picker opens upward above the row, so the composer must stop clipping while
// the picker is mounted or the menu shows only a sliver.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../v2/pages/Discussions.css', import.meta.url), 'utf8');

describe('Discussions composer emoji picker', () => {
  it('lets the composer paint the picker outside its rounded box', () => {
    expect(css).toMatch(
      /\.v2-disc-elastic-composer:has\(\.v2-disc-rxmenu\)\s*\{\s*overflow:\s*visible;?\s*\}/
    );
  });
});
