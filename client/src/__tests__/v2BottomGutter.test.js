// The bottom gutter is the strip between the panel's bottom edge
// (frame pad + status bar) and the viewport edge. The Scout pill has to sit
// centered in that strip, not at its top: an item centered in the 28px status
// bar alone lands 5px high on a laptop and 2px over the panel's corner on a
// tablet (where the touch target lifts it to 32px). The live measurement is in
// v2ShellGeometry; this pins the rules that produce it (and the History hover
// shape/right-edge alignment) where Chromium cannot launch.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const shell = readFileSync(new URL('../v2/styles/shell.css', import.meta.url), 'utf8');
const scout = readFileSync(new URL('../v2/styles/scout.css', import.meta.url), 'utf8');
const tokens = readFileSync(new URL('../v2/styles/tokens.css', import.meta.url), 'utf8');

const block = (source, startMarker, fromIndex = 0) => {
  const start = source.indexOf(startMarker, fromIndex);
  if (start < 0) return '';
  let depth = 0;
  let seen = false;
  for (let i = start; i < source.length; i += 1) {
    if (source[i] === '{') {
      depth += 1;
      seen = true;
    } else if (source[i] === '}') {
      depth -= 1;
      if (seen && depth === 0) return source.slice(start, i + 1);
    }
  }
  return '';
};

/* shell.css has several 601px blocks; take the one that owns the status bar. */
const mediaBlocks = (source, query) => {
  const out = [];
  let from = 0;
  while (from < source.length) {
    const at = source.indexOf(query, from);
    if (at < 0) break;
    out.push(block(source, '@media', at));
    from = source.indexOf('{', at) + 1;
  }
  return out;
};

const desktop =
  mediaBlocks(shell, '@media (min-width: 601px)').find((part) =>
    part.includes('.v2-statusbar .v2-floaters')
  ) || '';
const phone =
  mediaBlocks(shell, '@media (max-width: 600px)').find((part) =>
    part.includes('.v2-floaters {')
  ) || '';
const floatersInBar = block(desktop, '.v2-statusbar .v2-floaters {');

describe('Scout pill in the bottom gutter', () => {
  it('centers the status bar pill in the gutter, not in the bar alone', () => {
    expect(floatersInBar).toContain('margin-top: var(--shell-frame-pad);');
    expect(desktop).toMatch(/\.v2-statusbar \{[^}]*align-items: center;/);
    expect(desktop).toMatch(/\.v2-statusbar \{[^}]*height: var\(--shell-statusbar-h\);/);
    expect(desktop).toMatch(/\.v2-statusbar \{[^}]*bottom: var\(--shell-frame-pad\);/);
  });

  it('keeps the panel above the same gutter the pill is centered in', () => {
    expect(shell).toContain('bottom: calc(var(--shell-frame-pad) + var(--shell-statusbar-h));');
    expect(shell).toContain('--shell-statusbar-h: 28px;');
    expect(tokens).toContain('--shell-frame-pad: 10px;');
  });

  it('leaves the phone floating pill at its 16/20 inset', () => {
    expect(phone).toMatch(/\.v2-floaters \{[^}]*right: var\(--shell-floaters-phone-right\);/);
    expect(phone).toMatch(/\.v2-floaters \{[^}]*bottom: var\(--shell-floaters-phone-bottom\);/);
    expect(tokens).toContain('--shell-floaters-phone-right: 16px;');
    expect(tokens).toContain('--shell-floaters-phone-bottom: 20px;');
    // The shift is inside the desktop block only, so the fixed phone pill
    // keeps its own inset.
    expect(phone).not.toContain('margin-top: var(--shell-frame-pad)');
  });

  it('aligns the floaters with the panel right edge', () => {
    expect(desktop).toMatch(/\.v2-statusbar \{[^}]*padding:\s*0 0 0 16px;/s);
    expect(desktop).not.toContain('padding: 0 8px 0 16px;');
  });

  it('sizes recent chat pills to content without shifting siblings on hover', () => {
    const pill = block(scout, '.v2-fl-thread {', scout.lastIndexOf('.v2-fl-thread {'));
    expect(pill).toMatch(/[;\s]width:\s*auto;/);
    expect(pill).toMatch(/max-width:\s*min\(168px, 24vw\);/);
    expect(scout).not.toMatch(/(?<![-\w])width:\s*min\(168px, 24vw\)/);

    const open = block(scout, '.v2-fl-thread-open {', scout.lastIndexOf('.v2-fl-thread-open {'));
    expect(open).toMatch(/[;\s]width:\s*auto;/);
    expect(open).toMatch(/min-width:\s*0;/);
    expect(open).toMatch(/max-width:\s*100%;/);

    const title = block(scout, '.v2-fl-thread-title {', scout.lastIndexOf('\n.v2-fl-thread-title {') + 1);
    expect(title).toMatch(/[;\s]width:\s*auto;/);
    expect(title).toMatch(/min-width:\s*0;/);
    expect(title).toMatch(/max-width:\s*100%;/);

    const hoverTitle = block(
      scout,
      '.v2-fl-thread:hover .v2-fl-thread-title,',
      scout.lastIndexOf('.v2-fl-thread:hover .v2-fl-thread-title,'),
    );
    expect(hoverTitle).toMatch(/mask-image:/);
    expect(hoverTitle).not.toMatch(/\b(?:width|padding|margin|border|gap|flex)\b/);
    expect(scout).not.toContain('padding-right: 18px');
  });

  it('keeps the recent-chat X hover to a subtle text-color shift without a background box', () => {
    const hover = block(scout, '.v2-fl-thread-x:hover,', scout.indexOf('.v2-fl-thread-x:hover,'));
    expect(hover).toMatch(/background:\s*transparent;/);
    expect(hover).toMatch(/color:\s*color-mix\(in srgb, var\(--t3\) 55%, var\(--t2\)\);/);
    expect(scout).not.toMatch(/\.v2-fl-thread-x:hover[^{]*\{[^}]*background:\s*color-mix/s);
    expect(scout).not.toMatch(/\.v2-fl-thread-x:hover[^{]*\{[^}]*background:\s*var\(--hover\)/s);
  });

  it('shows a quiet context eyebrow and visible dock drag and resize affordances', () => {
    expect(scout).toMatch(/\.scout-context-pill\s*\{[^}]*border:\s*0;[^}]*background:\s*transparent;[^}]*font-size:\s*11px;/s);
    expect(scout).toMatch(/\.scout-dock-grip\s*\{[^}]*cursor:\s*grab;[^}]*touch-action:\s*none;/s);
    expect(scout).toMatch(/\.scout-dock-grip svg\s*\{[^}]*pointer-events:\s*none;/s);
    expect(scout).toMatch(/\.scout-dock-resize--se::after\s*\{[^}]*border-right:[^}]*border-bottom:/s);
    expect(scout).toContain('.scout-thread-unread {');
    expect(scout).toMatch(/\.scout-stopped-note\s*\{[^}]*font-size:\s*12px;[^}]*color:\s*var\(--t3\);/s);
  });

  it('makes the History hover a 28px squircle and shares the reduced hover height', () => {
    expect(scout).toContain(
      '.v2-statusbar .v2-fl.v2-fl--history {\n  width: 28px; min-width: 28px; height: 28px; min-height: 28px;',
    );
    expect(scout).toMatch(/\.v2-statusbar \.v2-fl\.v2-fl--history\s*\{[^}]*border-radius:\s*34%;[^}]*corner-shape:\s*squircle;/s);
    expect(scout).toMatch(
      /@media \(pointer: coarse\) \{\s*\.v2-effort-btn \{ min-height: 28px; padding: 0 9px; \}\s*\.v2-statusbar \.v2-fl,\s*\.v2-statusbar \.v2-fl\.v2-fl--history,\s*\.v2-statusbar \.v2-fl-thread \{\s*height: 28px;\s*min-height: 28px;\s*\}\s*\.v2-statusbar \.v2-fl\.v2-fl--history \{ width: 28px; min-width: 28px; \}\s*\}/s,
    );
  });
});
