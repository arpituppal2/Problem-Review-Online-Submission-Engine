import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The Inventory/Archive preview is a glance, not a page. The owner asked for
// six tenths of the laptop in each direction instead of a near-full-screen
// sheet, while phones still get the full sheet.
const css = readFileSync(
  fileURLToPath(new URL('../v2/components/ProblemPeek.css', import.meta.url)),
  'utf8'
);

describe('problem preview sizing', () => {
  it('takes 60% of the viewport in each direction', () => {
    expect(css).toMatch(/width:\s*min\(60vw,/);
    expect(css).toMatch(/height:\s*min\(60vh,/);
  });

  it('keeps a readable floor and a viewport cap', () => {
    expect(css).toMatch(/min-width:\s*min\(560px,/);
    expect(css).toMatch(/min-height:\s*min\(380px,/);
    expect(css).toMatch(/max-width:\s*calc\(100vw - 32px\)/);
    expect(css).toMatch(/max-height:\s*calc\(100vh - 32px\)/);
  });

  it('still fills the screen on a phone', () => {
    expect(css).toMatch(
      /@media \(max-width: 700px\)[\s\S]*?\.v2-dialog\.v2-peek\s*\{[^}]*(?:^|[;{\s])width:\s*calc\(100vw - 16px\)/
    );
  });

  it('drops the scrim padding for the peek at every width', () => {
    expect(css).toMatch(
      /^\.v2-scrim:has\(> \.v2-dialog\.v2-peek\)\s*\{\s*padding:\s*0;\s*\}/m
    );
  });

  it('centers the phone sheet with equal gutters', () => {
    expect(css).toMatch(
      /@media \(max-width: 700px\)[\s\S]*?\.v2-dialog\.v2-peek\s*\{[^}]*max-width:\s*calc\(100vw - 16px\)/
    );
    expect(css).toMatch(
      /@media \(max-width: 700px\)[\s\S]*?\.v2-dialog\.v2-peek\s*\{[^}]*max-height:\s*calc\(100dvh - 16px\)/
    );
  });

  it('uses the login screen full-pill shape for preview actions', () => {
    expect(css).toMatch(
      /\.v2-peek \.v2-dialog__footer \.btn\s*\{[^}]*border-radius:\s*999px !important/
    );
  });
});
