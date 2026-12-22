import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

const base = read('../v2/styles/base.css');
const primitives = read('../v2/styles/primitives.css');
const ui = read('../v2/ui/ui.css');
const shell = read('../v2/styles/shell.css');
const scout = read('../v2/styles/scout.css');
const editor = read('../v2/styles/editor.css');
const archive = read('../v2/pages/Archive.css');
const drafts = read('../v2/pages/Drafts.css');
const review = read('../v2/pages/Review.css');
const exams = read('../v2/pages/Exams.css');
const inbox = read('../v2/pages/Inbox.css');
const settings = read('../v2/pages/Settings.css');
const fix = read('../v2/pages/Fix.css');
const tokens = read('../v2/styles/tokens.css');
const latexEditor = read('../components/latex/LatexEditor.css');

describe('Accent expansion across PROSE and Scout', () => {
  it('uses the accent for primary buttons, modal actions and the Write submit action', () => {
    expect(primitives).toMatch(/\.btn\.primary\s*\{[^}]*background:\s*var\(--accent\)[^}]*color:\s*var\(--on-accent\)/s);
    expect(ui).toMatch(/\.v2-btn--primary\s*\{[^}]*background:\s*var\(--accent\)/s);
    expect(ui).toMatch(/\.v2-dialog__footer \.btn\.primary\s*\{[^}]*background:\s*var\(--accent\)/s);
    expect(editor).toMatch(/\.v2-write__actions \.btn\.primary\s*\{[^}]*background:\s*var\(--accent\)/s);
    expect(editor).toMatch(/\.v2-write__actions \.btn\.primary:disabled\s*\{[^}]*background:\s*transparent/s);
  });

  it('tints the Scout Send control only when it can send', () => {
    expect(scout).toMatch(/\.scout-composer \.scout-send:not\(:disabled\)\s*\{[^}]*background:\s*var\(--accent\)/s);
    expect(scout).toMatch(/\.scout-composer \.scout-send:disabled\s*\{[^}]*background:\s*var\(--hover\)/s);
  });

  it('shares one soft accent ring token and focuses every form field, editor and settings input', () => {
    expect(tokens).toMatch(/--accent-ring-color:\s*color-mix\(in srgb, var\(--accent\) 40%, transparent\);/);
    expect(tokens).toMatch(/--accent-ring:\s*0 0 0 1px var\(--accent-ring-color\);/);
    expect(base).toMatch(/\.v2-app :where\(input, textarea, select, \.input, \.v2-input\):focus-visible\s*\{[^}]*outline:\s*none;[^}]*border-color:\s*var\(--accent\);[^}]*box-shadow:\s*var\(--accent-ring\);/s);
    expect(latexEditor).toMatch(/\.v2-app \.latex-editor:focus-within\s*\{[^}]*border-color:\s*var\(--accent\);[^}]*box-shadow:\s*var\(--accent-ring\);/s);
    expect(drafts).toMatch(/\.v2-app \.v2-draft-pane--write \.latex-editor:focus-within\s*\{[^}]*inset 0 0 0 1px var\(--accent\)/s);
    expect(exams).toMatch(/\.v2-app \.v2-exam-source \.latex-editor:focus-within\s*\{[^}]*inset 0 0 0 1px var\(--accent\)/s);
    expect(exams).toMatch(/\.v2-exam-work:focus-within\s*\{[^}]*border-color:\s*var\(--accent\);[^}]*box-shadow:\s*var\(--accent-ring\);/s);
    expect(scout).toMatch(/\.scout-stage \.scout-composer:focus-within\s*\{[^}]*border-color:\s*var\(--accent\);[^}]*box-shadow:\s*var\(--accent-ring\);/s);
    expect(scout).toMatch(/\.scout-surface \.scout-composer:focus-within\s*\{[^}]*border-color:\s*var\(--accent\);[^}]*box-shadow:\s*var\(--accent-ring\);/s);
    expect(shell).toMatch(/\.v2-search__bar:focus-within\s*\{[^}]*border-bottom-color:\s*var\(--accent\)[^}]*box-shadow:\s*inset 0 -1px 0 var\(--accent-ring-color\)/s);
    expect(settings).toMatch(/\.v2-set-role:focus-visible\s*\{[^}]*border-color:\s*var\(--accent\)/s);
    expect(settings).toMatch(/\.v2-perm-filter:focus-within\s*\{[^}]*border-color:\s*var\(--accent\);[^}]*box-shadow:\s*var\(--accent-ring\);/s);
    expect(settings).toMatch(/\.v2-set-search:focus-within\s*\{[^}]*border-color:\s*var\(--accent\);[^}]*box-shadow:\s*var\(--accent-ring\);/s);
    expect(settings).toMatch(/\.v2-set-input:focus-visible\s*\{[^}]*border-color:\s*var\(--accent\);[^}]*box-shadow:\s*var\(--accent-ring\);/s);
    expect(review).toMatch(/\.v2-review-fb textarea:focus-visible,[^{]*\{[^}]*outline:\s*none;[^}]*border-color:\s*var\(--accent\);[^}]*box-shadow:\s*var\(--accent-ring\);/s);
    for (const css of [base, scout, shell, editor, review, settings, drafts, exams, fix]) {
      expect(css).not.toContain('color-mix(in srgb, var(--accent) 40%, transparent)');
    }
  });

  it('marks the active sidebar row with the soft accent fill and accent icon only', () => {
    expect(shell).toMatch(/\.v2-it\.on::before\s*\{[^}]*background:\s*var\(--accent-soft\)/s);
    expect(shell).not.toMatch(/\.v2-it\.on::after/);
    expect(shell).toMatch(/\.v2-it\.on svg,\s*\n\.v2-it\.on:hover svg\s*\{[^}]*color:\s*var\(--accent\)/s);
  });

  it('marks active bottom-bar threads and tabs with an accent indicator', () => {
    expect(scout).toMatch(/\.v2-fl-thread\.on,[^{]*\{[^}]*box-shadow:[^}]*var\(--accent\)/s);
    expect(editor).toMatch(/\.v2-write-tabs button\.on\s*\{[^}]*box-shadow:\s*var\(--float\), inset 0 -2px 0 var\(--accent\)/s);
    expect(archive).toMatch(/\.v2-archive-scope\.is-active\s*\{[^}]*box-shadow:\s*inset 0 -2px 0 var\(--accent\)/s);
    expect(archive).toMatch(/\.v2-archive-scope\.is-active \.v2-archive-scope__count\s*\{[^}]*color:\s*var\(--accent\)/s);
  });

  it('keeps utility links and citation hover states on the accent', () => {
    expect(editor).toMatch(/\.v2-write__actions \.ghost\s*\{[^}]*color:\s*var\(--accent\)/s);
    expect(scout).toMatch(/\.scout-prose button\.scout-citation-trigger:hover\s*\{[^}]*color:\s*var\(--accent\)/s);
    expect(scout).toMatch(/\.scout-prose a\.scout-fix-link:hover[^{]*\{[^}]*var\(--accent\)/s);
  });

  it('tints selection, scrollbars, split dividers and resize grips on hover', () => {
    expect(base).toMatch(/::selection\s*\{\s*background:\s*color-mix\(in srgb, var\(--accent\) 18%, transparent\);/s);
    expect(base).toMatch(/scrollbar-color:\s*color-mix\(in srgb, var\(--accent\) 55%, var\(--line-2\)\) transparent;/);
    expect(base).toMatch(/::-webkit-scrollbar-thumb:hover\s*\{[^}]*background:\s*var\(--accent\)/s);
    expect(scout).toMatch(/\.scout-dock-grip:hover\s*\{[^}]*color:\s*var\(--accent\)/s);
    expect(scout).toMatch(/\.scout-dock-resize--se:hover::after,[^{]*\{[^}]*border-color:\s*var\(--accent\)/s);
    expect(editor).toMatch(/\.v2-write__split:hover::after,[^{]*\{[^}]*background:\s*var\(--accent\)/s);
    expect(editor).toMatch(/\.v2-write__meta-gutter:hover::before,[^{]*\{[^}]*background:\s*var\(--accent\)/s);
    expect(drafts).toMatch(/\.v2-draft-split:hover::after,[^{]*\{[^}]*background:\s*var\(--accent\)/s);
    expect(review).toMatch(/\.v2-review-resizer:hover::after\s*\{[^}]*background:\s*var\(--accent\)/s);
    expect(exams).toMatch(/\.v2-exam-resizer:hover::after,[^{]*\{[^}]*background:\s*var\(--accent\)/s);
    expect(archive).toMatch(/\.v2-archive-grip:hover::after,[^{]*\{[^}]*background:\s*var\(--accent\)/s);
    expect(inbox).toMatch(/\.v2-inbox-resizer:hover::before,[^{]*\{[^}]*background:\s*var\(--accent\)/s);
    expect(shell).toMatch(/\.v2-app\[data-resize-hover="1"\] aside\.v2-side::after,[\s\S]*?background:\s*var\(--accent\)/);
    expect(fix).toMatch(/\.v2-commit-input:focus-visible\s*\{[^}]*border-color:\s*var\(--accent\)/s);
  });
});
