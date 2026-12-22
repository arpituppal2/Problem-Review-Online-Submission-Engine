import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../v2/pages/Inbox.css', import.meta.url), 'utf8');

describe('Inbox tag chips', () => {
  it('never prefixes a tag with the old metadata separator', () => {
    expect(css).not.toMatch(/\.v2-inbox-pill\s*\+\s*\.v2-inbox-tag::before/);
    const tagBefore =
      [...css.matchAll(/\.v2-inbox-tag::before\s*\{([^}]*)\}/gs)]
        .map((match) => match[1])
        .join('\n');
    expect(tagBefore).not.toMatch(/content:\s*["']·["']/);
    expect(tagBefore).toMatch(/content:\s*none;/);
  });
});
