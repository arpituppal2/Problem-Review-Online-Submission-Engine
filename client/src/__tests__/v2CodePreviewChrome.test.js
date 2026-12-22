// The Code appearance preview is a real read-only LaTeX editor, so it has to
// wear the same chrome as every other code field: the write and review desks'
// shaded 26px rail with a hairline divider, no fold or lint columns, and the
// standard hairline field frame. It used to fall back to bare CodeMirror —
// transparent gutter, right-padded 28px digits, a 1px/10px frame — which read
// as a different component entirely.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const settings = readFileSync(new URL('../v2/pages/Settings.css', import.meta.url), 'utf8');

const rules = [...settings.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((match) => ({
  selectors: match[1].trim(),
  body: match[2],
}));

const ruleFor = (selector, bodyPattern) =>
  rules.find(
    (rule) => rule.selectors.includes(selector) && (!bodyPattern || bodyPattern.test(rule.body)),
  );

describe('Code appearance preview chrome', () => {
  it('frames the sample like every other code field', () => {
    const frame = ruleFor('.v2-code-preview__editor.latex-editor');
    expect(frame, 'the preview frame rule exists').toBeTruthy();
    expect(frame.body).toMatch(/border:\s*var\(--hairline\) solid/);
    expect(frame.body).toMatch(/border-radius:\s*var\(--r-md\)/);
    expect(frame.body).toMatch(/var\(--edge-line\)/);
    expect(frame.body).toMatch(/var\(--code-bg/);
  });

  it('draws the shared shaded rail instead of the bare CodeMirror gutter', () => {
    const rail = ruleFor('.v2-code-preview__editor .cm-gutters', /padding-left:\s*0\s*!important/);
    expect(rail, 'the preview gutter rule exists').toBeTruthy();
    expect(rail.body).toMatch(/border-right:\s*var\(--hairline\) solid/);
    expect(rail.body).toMatch(/background:\s*color-mix\(/);
    expect(rail.body).toMatch(/color:\s*var\(--code-gutter, var\(--t3\)\)/);
  });

  it('centres the digits in the same 26px column and drops the extra gutters', () => {
    const digits = ruleFor('.v2-code-preview__editor .cm-lineNumbers .cm-gutterElement');
    expect(digits, 'the preview digit rule exists').toBeTruthy();
    expect(digits.body).toMatch(/min-width:\s*26px/);
    expect(digits.body).toMatch(/padding:\s*0;/);
    expect(digits.body).toMatch(/text-align:\s*center/);

    const hidden = ruleFor('.cm-foldGutter', /display:\s*none\s*!important/);
    expect(hidden, 'the hidden-gutter rule exists').toBeTruthy();
    expect(hidden.selectors).toContain('.v2-code-preview__editor');
    expect(hidden.selectors).toContain('.cm-gutter-lint');
  });
});
