// The Notes / Difficulty / Tags row spans the full Write desk. Its fr tracks
// must keep a zero minimum, because a plain fr track keeps its item's
// min-content width and the tag field's 220px floor would push the row past
// the desk. The row folds to one column on the desk's own width.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../v2/styles/editor.css', import.meta.url), 'utf8');
const write = readFileSync(new URL('../v2/pages/Write.jsx', import.meta.url), 'utf8');

const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...bare.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((match) => ({
  selectors: match[1].trim(),
  body: match[2],
}));

const metaRow = rules.find(
  (rule) => rule.selectors === '.v2-write__meta-row' && /grid-template-columns/.test(rule.body)
);

describe('Write meta row fit', () => {
  it('gives every pane track a zero minimum', () => {
    expect(metaRow).toBeTruthy();
    const tracks = metaRow.body.match(/var\(--meta-[a-z]+,\s*\d+fr\)/g) || [];
    expect(tracks).toHaveLength(3);
    expect(metaRow.body).not.toMatch(/^\s*var\(--meta-|[\s,]\d+fr\s+11px/);
    expect(metaRow.body).toMatch(/minmax\(0,\s*var\(--meta-notes/);
    expect(metaRow.body).toMatch(/minmax\(0,\s*var\(--meta-difficulty/);
    expect(metaRow.body).toMatch(/minmax\(0,\s*var\(--meta-tags/);
  });

  it('drops the tag field floor inside the meta row', () => {
    const tags = rules.find((rule) =>
      rule.selectors.includes('.v2-write__meta-row .v2-tags') && !rule.selectors.includes('input')
    );
    expect(tags).toBeTruthy();
    expect(tags.body).toMatch(/min-width:\s*0/);
    const input = rules.find((rule) => rule.selectors === '.v2-write__meta-row .v2-tags input');
    expect(input).toBeTruthy();
    expect(input.body).toMatch(/min-width:\s*0/);
  });

  it('opens the tag menu upward from the bottom metadata row', () => {
    const menu = rules.find(
      (rule) => rule.selectors === '.v2-write__meta-row .v2-tags__menu'
    );
    expect(menu).toBeTruthy();
    expect(menu.body).toMatch(/top:\s*auto/);
    expect(menu.body).toMatch(/bottom:\s*calc\(100% \+ 6px\)/);
  });

  it('folds the row to one column when the desk is narrow', () => {
    const desk = rules.find((rule) => rule.selectors === '.v2-write');
    expect(desk.body).toMatch(/container-type:\s*inline-size/);
    expect(css).toMatch(/@container \(max-width:\s*620px\)\s*\{[\s\S]*?\.v2-write__meta-row\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(css).toMatch(/@container \(max-width:\s*620px\)\s*\{[\s\S]*?\.v2-write__meta-gutter\s*\{[\s\S]*?display:\s*none/);
  });

  it('gives the notes field one resize affordance', () => {
    const notes = rules.find((rule) => rule.selectors === '.v2-write__notes');
    expect(notes).toBeTruthy();
    expect(notes.body).toMatch(/resize:\s*none/);
    expect(notes.body).not.toMatch(/resize:\s*vertical/);
  });

  it('uses the sidebar row hover on both Write splitters with an accent drag line', () => {
    expect(css).toMatch(
      /\.v2-write__meta-gutter:hover::after,\s*\n\.v2-write__meta-gutter:focus-visible::after,\s*\n\.v2-write__meta-gutter\.is-resizing::after\s*\{[^}]*background:\s*var\(--sidebar-hover-bg, var\(--hover\)\)/s
    );
    expect(css).toMatch(
      /\.v2-write__meta-gutter:hover::before,\s*\n\.v2-write__meta-gutter:focus-visible::before\s*\{[^}]*background:\s*var\(--accent\)/s
    );
    expect(css).toMatch(
      /\.v2-write__meta-gutter\.is-resizing::before\s*\{[^}]*background:\s*var\(--accent\)/s
    );
    expect(css).toMatch(
      /\.v2-write__split:hover::before,\s*\n\.v2-write__split:focus-visible::before,\s*\n\.v2-write__split\.is-resizing::before\s*\{[^}]*background:\s*var\(--sidebar-hover-bg, var\(--hover\)\)/s
    );
    expect(css).toMatch(
      /\.v2-write__split:hover::after,\s*\n\.v2-write__split:focus-visible::after\s*\{[^}]*background:\s*var\(--accent\)/s
    );
    expect(css).toMatch(
      /\.v2-write__split\.is-resizing::after\s*\{[^}]*background:\s*var\(--accent\)/s
    );
    expect(write).toContain('onPointerMove={trackResizeY}');
    expect(write).toContain('onDoubleClick={() => setMetaSplit([...META_SPLIT_DEFAULT])}');
    expect(write).toContain('metaResizing === 0 ? \' is-resizing\'');
    expect(write).toContain('metaResizing === 1 ? \' is-resizing\'');
    expect(write).toContain('aria-valuemin={SPLIT_MIN}');
    expect(write).toContain('aria-valuemax={SPLIT_MAX}');
    expect(write).toContain('onDoubleClick={() => setSplit(WRITE_SPLIT_DEFAULT)}');
  });
});
