import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SRC = new URL('../', import.meta.url).pathname;
const read = (file) => readFileSync(join(SRC, file), 'utf8');

describe('V2 Motion Craft (Wave 3b & Plan §5.5)', () => {
  it('has no page or list entrance rule in primitives.css', () => {
    const primitives = read('v2/styles/primitives.css');
    expect(primitives).not.toMatch(/\.in,\s*\.in\s*>\s*\*/);
    expect(primitives).not.toMatch(/animation:\s*v2-rise var\(--motion-duration-180\)/);
    expect(primitives).not.toMatch(/animation-delay:\s*calc\(min\(var\(--i\)/);
  });

  it('implements fade + 4px rise entrance on dialog, menu, toast, and search', () => {
    const uiCss = read('v2/ui/ui.css');
    const shellCss = read('v2/styles/shell.css');

    // Dialog entrance
    expect(uiCss).toMatch(/\.v2-dialog\s*\{[^}]*animation:\s*v2-rise var\(--motion-duration-enter\)/);
    // Menu entrance
    expect(uiCss).toMatch(/\.v2-menu\s*\{[^}]*animation:\s*v2-rise var\(--motion-duration-enter\)/);
    // Toast entrance
    expect(uiCss).toMatch(/\.v2-toast\s*\{[^}]*animation:\s*v2-rise var\(--motion-duration-enter\)/);
    // Search entrance
    expect(shellCss).toMatch(/\.v2-search\s*\{[^}]*animation:\s*v2-rise var\(--motion-duration-enter\)/);
  });

  it('gives the inbox display menu the same enter/exit contract', () => {
    const inboxCss = read('v2/pages/Inbox.css');
    expect(inboxCss).toMatch(
      /\.v2-inbox-display__menu\s*\{[^}]*animation:\s*v2-rise var\(--motion-duration-enter\)/,
    );
    expect(inboxCss).toMatch(
      /\.v2-inbox-display__menu\.is-closing\s*\{[^}]*animation:\s*v2-menu-out var\(--motion-duration-180\)/,
    );
  });

  it('fades the backdrop on its own slower clock (LINEAR.mp4: ~330ms scrim)', () => {
    const uiCss = read('v2/ui/ui.css');
    expect(uiCss).toMatch(
      /\.v2-scrim::before\s*\{[^}]*animation:\s*v2-scrim-in var\(--motion-duration-scrim\) var\(--motion-ease-scrim\)/,
    );
    expect(read('v2/styles/primitives.css')).toMatch(/@keyframes\s+v2-scrim-in\s*\{/);
  });

  it('keeps list pages free of the old .in entrance stagger', () => {
    const files = [
      { name: 'Archive.jsx', path: 'v2/pages/Archive.jsx' },
      { name: 'Inbox.jsx', path: 'v2/pages/Inbox.jsx' },
      { name: 'Exams.jsx', path: 'v2/pages/Exams.jsx' },
      { name: 'Leaderboard.jsx', path: 'v2/pages/Leaderboard.jsx' },
      { name: 'Discussions.jsx', path: 'v2/pages/Discussions.jsx' },
      { name: 'Inventory.jsx', path: 'v2/pages/Inventory.jsx' },
      { name: 'Drafts.jsx', path: 'v2/pages/Drafts.jsx' },
    ];

    for (const { name, path } of files) {
      const content = read(path);
      expect(content, `${name} must not add the old .in class`).not.toMatch(/\?\s*['"]\s*in\s*['"]/);
      expect(content, `${name} must not add the batch-of-four stagger`).not.toMatch(/Math\.floor\(\s*\w+\s*\/\s*4\s*\)/);
    }
  });

  it('has no entrance animation on the review surface or profile chart', () => {
    const review = read('v2/pages/Review.css');
    expect(review).not.toMatch(/\.v2-review-surface\s*\{[^}]*animation:/s);

    const profile = read('v2/pages/Profile.css');
    expect(profile).not.toMatch(/\.v2-prof-chart\s*\{[^}]*animation:/s);
    expect(profile).not.toMatch(/\.v2-prof-chart svg\s*\{[^}]*animation:/s);
  });

  it('gives the sidebar full-row fills and one height track per section', () => {
    const shellCss = read('v2/styles/shell.css');

    // Linear paints a subtle full-row fill, with the icon column intact.
    expect(shellCss).toMatch(/\.v2-it::before\s*\{[^}]*inset:\s*0/);
    expect(shellCss).toMatch(
      /\.v2-it::before\s*\{[^}]*background-color var\(--motion-duration-150\)/,
    );
    expect(shellCss).toMatch(
      /\.v2-it\.on::before\s*\{[^}]*background:\s*var\(--accent-soft\)/,
    );
    // The row closes on Linear's measured right edge: 9px inset, 8px dot.
    expect(shellCss).toMatch(/\.v2-it\s*\{[^}]*padding:\s*0 9px 0 8px/);
    expect(shellCss).toMatch(
      /\.v2-it \.dot\s*\{[^}]*width:\s*8px;[^}]*height:\s*8px/,
    );

    // A section is one grid track: 1fr open, 0fr closed.
    expect(shellCss).toMatch(/\.v2-grp-body\s*\{[^}]*grid-template-rows:\s*1fr/);
    expect(shellCss).toMatch(
      /\.v2-grp-body\.is-closed\s*\{[^}]*grid-template-rows:\s*0fr/,
    );

    // The rail collapses as one fixed-width sheet: labels travel with it.
    expect(shellCss).toMatch(
      /\.v2-app\[data-collapsed="1"\] aside\.v2-side\s*\{[^}]*transform:\s*translateX\(calc\(-1 \* var\(--side\)/,
    );
    // The fold runs a full 318.75ms on its own decay curve: it leaves at full
    // speed, loses speed across the whole second half, and lands without
    // overshoot, with the page edge and title in step.
    expect(shellCss).toMatch(
      /\.v2-app aside\.v2-side\s*\{[^}]*transform var\(--motion-duration-fold\) var\(--motion-ease-fold\)/,
    );
    expect(read('v2/styles/tokens.css')).toMatch(
      /--motion-duration-fold:\s*318\.75ms/,
    );
    expect(read('v2/styles/tokens.css')).toMatch(
      /--motion-ease-fold:\s*cubic-bezier\(0\.25, 0\.46, 0\.45, 0\.94\)/,
    );
    // Folding moves the panel's left edge only; the frame and radius stay.
    expect(shellCss).toMatch(
      /\.v2-app\[data-collapsed="1"\] main\.v2-panel\s*\{[^}]*left:\s*var\(--shell-frame-pad\)/,
    );
    expect(shellCss).not.toMatch(
      /\.v2-app\[data-collapsed="1"\] main\.v2-panel\s*\{[^}]*inset:\s*0/,
    );
    expect(shellCss).toMatch(
      /\.v2-panel__content\s*\{[^}]*max-width:\s*100%/,
    );
    expect(shellCss).not.toMatch(
      /data-collapsed="1"\]\s*\.v2-panel__content/,
    );
    expect(read('v2/styles/tokens.css')).toMatch(
      /--motion-ease-layout:\s*var\(--motion-ease-decay\)/,
    );
    expect(read('v2/styles/tokens.css')).toMatch(
      /--motion-ease-decay:\s*cubic-bezier\(0\.16, 1, 0\.3, 1\)/,
    );
  });

  it('peeks the collapsed rail over a stationary panel', () => {
    const shellCss = read('v2/styles/shell.css');

    // The pointer target is the frame gutter itself, not the panel edge.
    expect(shellCss).toMatch(
      /\.v2-side-peek-zone\s*\{[^}]*width:\s*var\(--shell-frame-pad\)/,
    );
    // The fixed-width rail slides back over the panel and its scrim.
    expect(shellCss).toMatch(
      /\.v2-app\[data-collapsed="1"\]\[data-peek="1"\] aside\.v2-side\s*\{[^}]*transform:\s*translateX\(0\)[^}]*z-index:\s*5/,
    );
    // The dimmed page sits below the sheet and uses the peek-specific scrim.
    expect(shellCss).toMatch(
      /\.v2-side-peek-scrim\s*\{[^}]*background:\s*var\(--peek-scrim\)[^}]*pointer-events:\s*auto/s,
    );
    expect(shellCss).not.toMatch(
      /\.v2-side-peek-scrim\s*\{[^}]*display:\s*none/s,
    );
    // The peek overlays the panel; the panel does not move for it.
    expect(shellCss).not.toMatch(
      /data-collapsed="1"\]\[data-peek="1"\] main\.v2-panel/,
    );
    // Leaving dims the labels, holds, then slides the same sheet out.
    expect(shellCss).toMatch(
      /\.v2-app\[data-collapsed="1"\]\[data-peek="1"\]\[data-peek-leaving="1"\] aside\.v2-side\s*\{[^}]*transform:\s*translateX\(calc\(-1 \* var\(--side\)[^}]*transform var\(--motion-duration-fold\) var\(--motion-ease-fold\)/,
    );
    expect(shellCss).toMatch(
      /\.v2-app\[data-peek-leaving="1"\] aside\.v2-side :is\(\.v2-brand, \.v2-nav, \.v2-foot\)\s*\{[^}]*opacity:\s*0\.72/,
    );
    // The wash is real (CH-701) and sits at the modal scrim's weight: the
    // 0.18 first pass was too faint to read as a step back (CH-703).
    expect(read('v2/styles/tokens.css')).toMatch(
      /--peek-scrim:\s*rgba\(\s*10,\s*12,\s*16,\s*0\.36\s*\)/,
    );
  });

  it('runs the expanded rail full height with a flush edge', () => {
    const shellCss = read('v2/styles/shell.css');
    expect(shellCss).toMatch(
      /\.v2-app:not\(\[data-collapsed="1"\]\) aside\.v2-side\s*\{[^}]*top:\s*0[^}]*padding-top:\s*calc\(var\(--shell-frame-pad\) \* 2\)[^}]*background:\s*var\(--side-wash\)[^}]*border-radius:\s*0;[^}]*box-shadow:\s*none/s,
    );
  });

  it('draws the toggle as a flat outline pane', () => {
    const shellCss = read('v2/styles/shell.css');
    const icon = read('v2/shell/LinearSidebarIcon.jsx');
    expect(icon).not.toContain('className="v2-rail-icon__pane"');
    expect(shellCss).not.toMatch(/\.v2-rail-icon__pane/);
    expect(shellCss).toMatch(
      /\.v2-rail-toggle:hover\s*\{[^}]*background:\s*transparent/s,
    );
  });

  it('holds the fixed rail toggle until the rail has cleared the header', () => {
    const shellCss = read('v2/styles/shell.css');
    // The toggle mounts as soon as data-collapsed flips, while the rail is
    // still travelling out. Keep it invisible for the fold beat, then fade it
    // in at the header slot instead of flashing it over the brand text.
    expect(shellCss).toMatch(
      /\.v2-rail-toggle\s*\{[^}]*animation:\s*v2-rail-toggle-in\s+var\(--motion-duration-120\)\s+var\(--motion-ease-exit\)\s+var\(--motion-duration-fold\)\s+both/,
    );
    expect(shellCss).toMatch(
      /@keyframes v2-rail-toggle-in\s*\{[^}]*from\s*\{[^}]*opacity:\s*0;[^}]*visibility:\s*hidden/s,
    );
  });

  it('keeps the fixed rail toggle in the header band, on the rail inset', () => {
    const shellCss = read('v2/styles/shell.css');
    // The button and the panel title share one 44px vertical band; the left
    // edge sits one 10px step in from the frame, matching the toggle's top
    // inset so the chevron and title read as one unit.
    expect(shellCss).toMatch(
      /\.v2-rail-toggle\s*\{[^}]*top:\s*calc\(\s*var\(--shell-frame-pad\) \+ \(var\(--shell-header-h\) - 24px\) \/ 2\s*\)[^}]*left:\s*calc\(var\(--shell-frame-pad\) \+ 10px\)/,
    );
    // Search and collapse live inside the existing brand row, so nothing
    // reserves a separate strip.
    expect(shellCss).toMatch(
      /\.v2-app aside\.v2-side\s*\{[^}]*padding:\s*var\(--shell-frame-pad\)/,
    );
  });

  it('bridges the gap from the fold control into the peek card', () => {
    const shellCss = read('v2/styles/shell.css');
    expect(shellCss).toMatch(
      /\.v2-side-peek-bridge\s*\{[^}]*top:\s*36px[^}]*height:\s*24px/,
    );
  });

  it('starts the peek below the header and rounds only its right corners', () => {
    const shellCss = read('v2/styles/shell.css');
    const peek =
      shellCss.match(
        /\.v2-app\[data-collapsed="1"\]\[data-peek="1"\] aside\.v2-side\s*\{[^}]*\}/s,
      )?.[0] || '';
    // Lifted 8px off the header's splitter so the sheet does not align with
    // the title rule; the rail toggle ends at 44px, so it stays clear.
    expect(peek).toMatch(
      /top:\s*calc\(var\(--shell-frame-pad\) \+ var\(--shell-header-h\) - 8px\)/,
    );
    expect(peek).toMatch(/bottom:\s*0;/);
    expect(peek).toMatch(/background:\s*var\(--side-wash\)/);
    expect(peek).toMatch(/border-radius:\s*0 12px 12px 0;/);
    expect(peek).not.toContain('border-right');
    // The sheet lifts off the wash with a soft shadow (CH-704).
    expect(peek).toMatch(/box-shadow:\s*var\(--peek-shadow\);/);
  });

  it('settles sidebar motion instantly under prefers-reduced-motion', () => {
    const shellCss = read('v2/styles/shell.css');
    expect(shellCss).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.v2-grp-body,[\s\S]*?transition-duration:\s*var\(--motion-duration-0-01\)/,
    );
  });

  it('lets vertical wheel gestures leave the embedded landing preview', () => {
    const publicCss = read('v2/public/public-pages.css');
    expect(publicCss).toMatch(
      /\.lp-live-app,\s*\.lp-live-app \.v2-app,\s*\.lp-live-app \.v2-app \*\s*\{[^}]*overscroll-behavior-y:\s*auto !important/s,
    );
  });

  it('strictly forbids spring physics, hover scale, and shimmer skeletons in v2', () => {
    const primitives = read('v2/styles/primitives.css');
    const tokens = read('v2/styles/tokens.css');

    // No scale on hover
    expect(primitives).not.toMatch(/:hover\s*\{[^}]*transform:\s*scale/);
    // No spring easing tokens
    expect(tokens).not.toMatch(/spring/i);
    // No shimmer animation declaration in primitives
    expect(primitives).not.toMatch(/@keyframes\s+shimmer/);
  });
});
