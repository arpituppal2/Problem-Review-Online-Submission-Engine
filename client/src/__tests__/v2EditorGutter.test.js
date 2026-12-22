// The line-number rail is one piece of chrome shared by every LaTeX surface:
// Write's Problem and Solution fields and the review desk's work editor.
// Write carried the 27px rail and the review desk kept the old 57px one, so
// its single number sat in a wide grey band against the divider.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const editor = readFileSync(new URL('../v2/styles/editor.css', import.meta.url), 'utf8');
const review = readFileSync(new URL('../v2/pages/Review.css', import.meta.url), 'utf8');
const latexEditor = readFileSync(
  new URL('../components/latex/LatexEditor.css', import.meta.url),
  'utf8'
);
const latexEditorSource = readFileSync(
  new URL('../components/latex/LatexEditor.jsx', import.meta.url),
  'utf8'
);

const scopes = [
  '.v2-write__form',
  '.v2-exam-source',
  '.v2-review',
  '.v2-review-work',
  '.v2-review-main',
];

const rules = [...editor.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((match) => ({
  selectors: match[1].trim(),
  body: match[2],
}));

const ruleFor = (bodyPattern, selectorPattern) =>
  rules.find((rule) => bodyPattern.test(rule.body) && selectorPattern.test(rule.selectors));

describe('Editor line-number rail', () => {
  it('declares one rail for Write and the review desk', () => {
    const rail = ruleFor(/padding-left:\s*0\s*!important/, /\.cm-gutters/);
    expect(rail, 'the shared gutter rule exists').toBeTruthy();
    expect(rail.body).toMatch(/background:\s*var\(--hover\)/);
    expect(rail.body).toMatch(/border-right:\s*var\(--hairline\) solid var\(--line\)/);
    for (const scope of scopes) {
      expect(rail.selectors).toContain(`${scope} .latex-editor .cm-gutters`);
    }
  });

  it('removes the fold and lint columns for both desks', () => {
    const hidden = ruleFor(/display:\s*none\s*!important/, /\.cm-foldGutter/);
    expect(hidden).toBeTruthy();
    expect(hidden.selectors).toContain('.cm-gutter-lint');
    // The exam builder keeps its diagnostics column: a fatal compile error
    // draws a red dot there and a recoverable one a yellow triangle.
    for (const scope of scopes.filter((name) => name !== '.v2-exam-source')) {
      expect(hidden.selectors).toContain(`${scope} .latex-editor .cm-gutters`);
    }
  });

  it('keeps the compile-marker column on the exam source', () => {
    expect(editor).toContain('.v2-exam-source .latex-editor .cm-gutter-lint');
    expect(editor).toMatch(
      /\.v2-exam-source \.latex-editor \.cm-lint-marker \{[^}]*border-radius:\s*50%/
    );
    expect(editor).toMatch(
      /\.v2-exam-source \.latex-editor \.cm-lint-marker-warning \{[^}]*border-bottom:\s*9px solid var\(--warn\)/
    );
  });

  it('keeps the 27px centered digit column on both desks', () => {
    const digits = ruleFor(/min-width:\s*26px/, /\.cm-gutterElement/);
    expect(digits).toBeTruthy();
    expect(digits.body).toMatch(/text-align:\s*center/);
    expect(digits.body).toMatch(/padding:\s*0;/);
    for (const scope of scopes) {
      expect(digits.selectors).toContain(`${scope} .latex-editor .cm-lineNumbers`);
    }
  });

  it('leaves no competing gutter rule in the review stylesheet', () => {
    expect(review).not.toMatch(/\.latex-editor \.cm-gutters\s*\{[^}]*background:/s);
  });
});

describe('Editor active line', () => {
  it('keeps the active-row wash quiet in every palette', () => {
    expect(latexEditor).not.toMatch(
      /--le-active-line:\s*color-mix\(in srgb,\s*var\(--t1/
    );
    expect(latexEditor).toContain('--le-active-line: rgba(0, 0, 0, 0.06);');
    expect(latexEditor).toContain(
      '--le-active-line: rgba(0, 0, 0, 0.06) !important;'
    );
    expect(latexEditor).toContain(
      '--le-active-line: rgba(255, 255, 255, 0.075) !important;'
    );
    expect(latexEditor).toContain(
      '--le-active-line: color-mix(in srgb, var(--code-fg) 6%, transparent) !important;'
    );
  });

  it('leaves the line-number rail out of the active-row wash', () => {
    expect(latexEditorSource).not.toContain('highlightActiveLineGutter');
    expect(latexEditorSource).not.toContain('.cm-activeLineGutter');
    expect(latexEditor).not.toContain('.cm-activeLineGutter');
    expect(latexEditor).not.toContain('--le-gutter-active');
  });
});
