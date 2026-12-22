import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const shellCss = readFileSync(new URL('../v2/styles/shell.css', import.meta.url), 'utf8');

describe('Settings sidebar footer', () => {
  it('keeps the workspace brand and the account footer', () => {
    expect(shellCss).not.toMatch(
      /\.v2-app\[data-settings="1"\] \.v2-brand\s*\{[^}]*display:\s*none;/s,
    );
    expect(shellCss).not.toMatch(/\.v2-app\[data-settings="1"\] \.v2-foot/);
  });

  it('anchors the footer to the bottom of the rail', () => {
    expect(shellCss).toMatch(
      /\.v2-foot\s*\{[^}]*margin-top:\s*auto;[^}]*flex-direction:\s*column;/s,
    );
  });
});
