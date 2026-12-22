import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Each preview block mirrors the field beside it. Both Write and Fix wrap
// their previews in `.v2-write__preview-card`.
const css = readFileSync(
  fileURLToPath(new URL('../v2/styles/editor.css', import.meta.url)),
  'utf8'
);

describe('preview surface', () => {
  it('frames each preview block like the matching field', () => {
    const block = css.match(/\.v2-write__preview-card\s*\{([^}]*)\}/);
    expect(block).not.toBeNull();
    expect(block[1]).toMatch(/border:\s*var\(--hairline\) solid var\(--edge-line\)/);
    expect(block[1]).toMatch(/border-radius:\s*var\(--r-md\)/);
    expect(block[1]).toMatch(/background:\s*var\(--panel\)/);
    expect(block[1]).toMatch(/box-shadow:\s*0 1px 2px/);
  });

  it('keeps the answer preview at the same 38px height as its input', () => {
    const answer = css.match(/\.v2-write__preview-card--answer\s*\{([^}]*)\}/);
    const input = css.match(/\.v2-write__answer-input\s*\{([^}]*)\}/);
    expect(answer).not.toBeNull();
    expect(input).not.toBeNull();
    expect(answer[1]).toMatch(/height:\s*38px/);
    expect(answer[1]).toMatch(/min-height:\s*38px/);
    expect(input[1]).toMatch(/height:\s*38px/);
  });

  it('leaves no frame around the stacked preview body', () => {
    const block = css.match(/\.v2-write__preview-body--stacked\s*\{([^}]*)\}/);
    expect(block).not.toBeNull();
    expect(block[1]).toMatch(/border:\s*0/);
    expect(block[1]).toMatch(/background:\s*transparent/);
    expect(block[1]).toMatch(/box-shadow:\s*none/);
  });
});
