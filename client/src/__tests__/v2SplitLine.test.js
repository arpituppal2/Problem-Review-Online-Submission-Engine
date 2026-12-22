import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const shell = readFileSync(new URL('../v2/styles/shell.css', import.meta.url), 'utf8');
const editor = readFileSync(new URL('../v2/styles/editor.css', import.meta.url), 'utf8');
const drafts = readFileSync(new URL('../v2/pages/Drafts.css', import.meta.url), 'utf8');
const review = readFileSync(new URL('../v2/pages/Review.css', import.meta.url), 'utf8');
const inbox = readFileSync(new URL('../v2/pages/Inbox.css', import.meta.url), 'utf8');
const tokens = readFileSync(new URL('../v2/styles/tokens.css', import.meta.url), 'utf8');

const octets = (css, selector) => {
  const pattern = new RegExp(
    `(?:^|\\n)\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`,
    's'
  );
  return css.match(pattern)?.[1] || '';
};

const themeBlock = (theme) =>
  tokens.match(new RegExp(`\\[data-theme="${theme}"\\]\\s*\\{([\\s\\S]*?)\\n\\}`, 's'))?.[1] || '';

describe('Sidebar resize affordance', () => {
  it('paints the resize cursor on the rail edge', () => {
    const resize = octets(shell, '.v2-resize');
    const resizing = octets(shell, '.v2-app[data-resizing="1"]');
    expect(resize).toMatch(/cursor:\s*col-resize;/);
    expect(resizing).toMatch(/cursor:\s*col-resize;/);
  });

  it('has no floating pill or arrow markup in the shell stylesheet', () => {
    expect(shell).not.toContain('.v2-resize-pill');
    expect(shell).not.toMatch(/content:\s*["'][^"']*[◄►◀▶]/);
  });

  it('uses the sidebar row as the split hover, not a full-height accent slab', () => {
    for (const css of [editor, drafts, review]) {
      expect(css).toContain('background: var(--sidebar-hover-bg, var(--hover));');
      expect(css).toMatch(/height:\s*28px;/);
      expect(css).toMatch(/border-radius:\s*6px;/);
      expect(css).not.toMatch(/__split:hover[^{]*\{[^}]*background:\s*var\(--accent-soft\)/);
      expect(css).not.toMatch(/-resizer:hover[^{]*\{[^}]*background:\s*var\(--accent-soft\)/);
    }
  });
});

describe('Resize hint line', () => {
  const hint = octets(shell, '.v2-app aside.v2-side::after');

  it('is pure ink in both themes, never a tinted grey', () => {
    expect(hint).toMatch(/background:\s*var\(--split-line\)/);
    expect(hint).not.toMatch(/background:\s*var\(--line-2\)/);
    expect(themeBlock('light')).toMatch(/--split-line:\s*#000000;/);
    expect(themeBlock('dark')).toMatch(/--split-line:\s*#ffffff;/);
    expect(themeBlock('reading')).toMatch(/--split-line:\s*#000000;/);
  });

  it('is a short, pointer-centred 1px segment, not a full-height divider', () => {
    expect(hint).toMatch(/top:\s*var\(--resize-hint-top, 30%\);/);
    expect(hint).toMatch(/height:\s*40%;/);
    expect(hint).toMatch(/width:\s*1px;/);
    expect(hint).not.toMatch(/bottom:\s*0;/);
    expect(hint).toMatch(/mask-image:/);
  });

  it('stops at the panel frame through the pointer clamp, not a self-clip', () => {
    // An inset clip on the 40%-tall pseudo-element trimmed its own box instead
    // of the panel, so the line could still reach the gutter at the edges.
    expect(hint).not.toMatch(/clip-path:/);
    expect(hint).toContain('-webkit-mask-image: linear-gradient(');
    expect(shell).toMatch(/--resize-hint-top/);
  });

  it('is painted on the rail, so it rides the edge instead of the pointer', () => {
    expect(hint).not.toBe('');
    // The old full-height line lived on the resize handle itself.
    expect(octets(shell, '.v2-resize::after')).toBe('');
    expect(octets(shell, '.v2-app[data-collapsed="1"][data-peek="1"] .v2-resize::after')).toBe('');
  });

  it('does not stay pinned after a mouse click on the handle', () => {
    expect(shell).toMatch(
      /\[data-resize-focus="1"\]:has\(\.v2-resize:focus-visible\) aside\.v2-side::after/
    );
  });

  it('clears within a frame pace of the pointer leaving, instead of hanging', () => {
    expect(hint).toMatch(/transition:\s*opacity var\(--motion-duration-100\) var\(--motion-ease-linear\);/);
    const shown = shell.match(
      /\.v2-app\[data-resize-hover="1"\] aside\.v2-side::after,[\s\S]*?\.v2-app\[data-resizing="1"\] aside\.v2-side::after\s*\{([^}]*)\}/
    )?.[1];
    expect(shown).toMatch(/opacity:\s*1;/);
    // Only the arrival keeps the longer fade.
    expect(shown).toMatch(/transition-duration:\s*var\(--motion-duration-160\);/);
  });

  it('keeps split lines full height and paints 2px accent only while dragging', () => {
    const writeSplit = octets(editor, '.v2-write__split::after');
    expect(writeSplit).toMatch(/top:\s*0;/);
    expect(writeSplit).toMatch(/bottom:\s*0;/);
    expect(writeSplit).toMatch(/width:\s*var\(--hairline\);/);
    expect(writeSplit).toMatch(/background:\s*var\(--line\)/);
    expect(writeSplit).not.toContain('mask-image');

    const writeDrag = octets(editor, '.v2-write__split.is-resizing::after');
    expect(writeDrag).toMatch(/width:\s*2px;/);
    expect(writeDrag).toMatch(/background:\s*var\(--accent\)/);

    const inboxResizer = octets(inbox, '.v2-inbox-resizer::before');
    expect(inboxResizer).toMatch(/inset:\s*0 auto 0 0;/);
    expect(inboxResizer).toMatch(/width:\s*2px;/);
    expect(inboxResizer).toMatch(/background:\s*var\(--split-line\)/);
    expect(inboxResizer).not.toContain('mask-image');
  });
});
