// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';

describe('Adversarial Swarm: UI Tokens, Navigation & Sidebar Sceptic', () => {
  const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf-8');
  const tokensCss = read('../v2/styles/tokens.css');
  const baseCss = read('../v2/styles/base.css');
  const primitivesCss = read('../v2/styles/primitives.css');
  const motionCss = read('../v2/styles/motion.css');
  const shellCss = read('../v2/styles/shell.css');
  const inboxCss = read('../v2/pages/Inbox.css');
  const settingsSource = read('../v2/pages/Settings.jsx');

  it('enforces expanded sidebar width strictly at 244px (Linear parity)', () => {
    // Owner parity override: Linear's measured rail is 244px with 10px side insets.
    expect(tokensCss).toMatch(/--side:\s*244px/);
    expect(tokensCss).not.toMatch(/--side:\s*236px/);
  });

  it('rounds section-heading focus rings with the sidebar row radius', () => {
    expect(shellCss).toMatch(/\.v2-grp\s*\{[^}]*border-radius:\s*6px/s);
    expect(shellCss).toMatch(
      /\.v2-app aside\.v2-side :focus-visible\s*\{[^}]*outline:\s*2px solid var\(--t3\)/s,
    );
  });

  it('paints one flat rail and keeps the panel on its own flat fill', () => {
    expect(tokensCss).toMatch(/--side-wash:\s*#e6e9ef/);
    expect(tokensCss).not.toMatch(/--content-wash:/);
    expect(tokensCss).toMatch(/--panel:\s*#ffffff/i);
    expect(tokensCss).not.toMatch(/--side-bg:/);
    // The rail paints the same flat wash as the gutter, so it always owns its
    // surface without introducing a second colour at the join.
    expect(shellCss).toMatch(
      /\.v2-app aside\.v2-side\s*\{[^}]*background:\s*var\(--side-wash\)/,
    );
    expect(shellCss).not.toMatch(/background:\s*var\(--side-bg/);
    expect(shellCss).toMatch(/\.v2-app\s*\{[^}]*background:\s*var\(--side-wash\)/s);
    expect(shellCss).toMatch(
      /\.v2-app:not\(\[data-collapsed="1"\]\) aside\.v2-side\s*\{[^}]*background:\s*var\(--side-wash\)[^}]*border-radius:\s*0;[^}]*box-shadow:\s*none/s,
    );
    // The panel is one main-area fill; the rail and gutter stay distinct
    // around it instead of blending into a bottom gradient.
    expect(shellCss).toMatch(
      /main\.v2-panel\s*\{[^}]*background:\s*var\(--panel\)/s,
    );
    expect(shellCss).not.toMatch(/background:\s*var\(--content-wash\)/);
  });

  it('floats the panel above a real status bar', () => {
    // The panel keeps the 10px frame at the top and sides. Its bottom sits on
    // the tighter status bar.
    expect(tokensCss).toMatch(/--shell-frame-pad:\s*10px/);
    expect(shellCss).toMatch(/--shell-statusbar-h:\s*28px/);
    expect(shellCss).toMatch(/top:\s*var\(--shell-frame-pad\)/);
    expect(shellCss).toMatch(/right:\s*var\(--shell-frame-pad\)/);
    expect(shellCss).toMatch(
      /bottom:\s*calc\(var\(--shell-frame-pad\) \+ var\(--shell-statusbar-h\)\)/,
    );
    expect(shellCss).toMatch(/main\.v2-panel\s*\{[^}]*border:\s*0/);
    expect(shellCss).toMatch(/main\.v2-panel\s*\{[^}]*box-shadow:/);
  });

  it('tucks the collapsed title under the fold control', () => {
    expect(shellCss).toMatch(
      /\.v2-app\[data-collapsed="1"\] \.v2-hdr\s*\{[^}]*padding-left:\s*52px/,
    );
    expect(inboxCss).toMatch(
      /\.v2-app\[data-collapsed="1"\] \.v2-inbox-shell \.v2-hdr--inbox \.v2-crumb\s*\{[^}]*padding-left:\s*52px/,
    );
    // The clearance has to ease on the panel's beat. Without this the title
    // steps sideways on the fold's first frame and then rides the panel back.
    expect(shellCss).toMatch(
      /\.v2-crumb\s*\{[^}]*transition:\s*padding-left var\(--motion-duration-fold\) var\(--motion-ease-fold\)/,
    );
  });

  it('centers breadcrumb links inside their tablet touch target', () => {
    // Tablet modes force a 32px min-height on anchors; a block link would put
    // its only line at the top and float above the title beside it.
    expect(shellCss).toMatch(
      /\.v2-crumb a\s*\{[^}]*display:\s*inline-flex;[^}]*align-items:\s*center;/,
    );
  });

  it('keeps every nav row inside the rail side insets', () => {
    // A full-width button plus its horizontal margins overflows the rail;
    // the clipped right edge leaves the selected fill curved on one side only.
    const row = shellCss.match(/\.v2-nav button\.v2-it\s*\{[^}]*\}/s)?.[0] || '';
    expect(row).toContain('width: calc(100% - 8px)');
    expect(row).not.toContain('width: 100%');
    expect(shellCss).toMatch(/\.v2-it\s*\{[^}]*margin: 0 4px/s);
  });

  it('settles the rail labels with the sheet instead of snapping them out', () => {
    expect(shellCss).toMatch(
      /\.v2-app aside\.v2-side \.v2-it \.v2-it__lab\s*\{[^}]*transition:[^}]*opacity[^}]*transform/,
    );
    expect(shellCss).toMatch(
      /\.v2-app\[data-collapsed="1"\]\[data-peek="0"\] aside\.v2-side \.v2-it \.v2-it__lab\s*\{[^}]*opacity:\s*0[^}]*transform:\s*translateX\(-8px\)/,
    );
  });

  it('grounds the panel with a shadow-only edge and a bottom-weighted cast', () => {
    const panelRule = shellCss.match(/main\.v2-panel\s*\{[^}]*\}/s)?.[0] || '';
    // Light and reading cast a bottom-weighted shadow from the contrast tokens.
    expect(panelRule).toMatch(/box-shadow:[^}]*var\(--panel-shadow-contact(?:,[^)]*)?\)/);
    expect(panelRule).toMatch(/box-shadow:[^}]*var\(--panel-shadow-cast(?:,[^)]*)?\)/);
    // Linear draws the edge with a hairline shadow, never a hard 1px border.
    expect(panelRule).toMatch(/border:\s*0/);
    expect(panelRule).toContain('var(--panel-hairline');
    // The full shadow stack must remain unclipped so the bottom cast paints.
    expect(panelRule).not.toMatch(/clip-path:/);
    // Dark separates by fill alone; it has no panel shadow at all.
    expect(shellCss).toMatch(
      /:root\[data-theme="dark"\] main\.v2-panel\s*\{[^}]*box-shadow:\s*none/,
    );
    // The bar is not a second surface: it stays transparent so the shell's
    // wash runs behind it and the bottom of the frame reads as one piece.
    expect(shellCss).toMatch(
      /@media \(min-width: 601px\)[\s\S]*?\.v2-statusbar\s*\{[^}]*background:\s*transparent/,
    );
  });

  it('keeps vertical bounce off without taking the macOS history swipe', () => {
    // Linear locks the document while the app is mounted; the fixed, clipped
    // root removes the document scroller the bounce needed, so no
    // overscroll-behavior is required to stop it.
    expect(baseCss).not.toMatch(/html,\s*body\s*\{[^}]*overscroll-behavior/s);
    expect(baseCss).toMatch(
      /html:has\(#root > \.v2-app\),\s*body:has\(> #root > \.v2-app\)\s*\{[^}]*position:\s*fixed;[^}]*overflow:\s*hidden;/s,
    );
    expect(baseCss).toMatch(
      /body:has\(> #root > \.v2-app\) #root\s*\{[^}]*overflow:\s*hidden;/s,
    );
    // No blanket vertical boundary: Chrome swallows wheel/trackpad input in a
    // chain of nested scrollers that each carry overscroll-behavior, which is
    // exactly how a zoomed page froze (issues.chromium.org/485292570).
    expect(baseCss).not.toMatch(/\.v2-app,\s*\.v2-app \*\s*\{[^}]*overscroll-behavior/s);
    // The shared scroll-surface group (including .v2-page) must not carry a
    // vertical boundary either; the rule lives in the same stylesheet.
    expect(baseCss).not.toMatch(/overscroll-behavior-y:\s*none/);
    // The shared page scroller is vertical-only; a diagonal trackpad gesture
    // cannot pan the page body sideways. It leaves vertical chaining to the
    // fixed root, which has no scroller to bounce.
    const pageRule = shellCss.match(/\.v2-page\s*\{[^}]*\}/s)?.[0] || '';
    expect(pageRule).toContain('overflow-y: auto');
    expect(pageRule).toContain('overflow-x: hidden');
    expect(pageRule).not.toMatch(/overscroll-behavior(?:-y)?\s*:/);
  });

  it('enforces desktop header height strictly at 44px (Plan §5.4 & DECISIONS.md)', () => {
    // Header 44px in tokens.css
    expect(tokensCss).toMatch(/--shell-header-h:\s*44px/);
    expect(tokensCss).toMatch(/--shell-phone-header-h:\s*48px/);
  });

  it('keeps entrance easing tokens while the shared page/list entrance stays removed', () => {
    // Entrance easing: `--ease: var(--motion-ease-curve-cubic-bezier-0-0-0-2-1);` -> cubic-bezier(0, 0, 0.2, 1)
    expect(tokensCss).toMatch(/--ease:\s*var\(--motion-ease-curve-cubic-bezier-0-0-0-2-1\)/);
    expect(tokensCss).toMatch(/--d3:\s*var\(--motion-duration-layout\)/);

    // Page and list entrance was removed for every surface; interaction
    // motion stays on menus, dialogs, toasts and hovers.
    expect(primitivesCss).not.toMatch(/\.in\s*\{/);
    expect(primitivesCss).not.toMatch(/\.in\s*>\s*\*/);
    expect(primitivesCss).not.toMatch(/animation-delay:\s*calc\(min\(var\(--i\)/);
  });

  it('enforces the global prefers-reduced-motion override in motion.css', () => {
    expect(motionCss).toMatch(/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/);
  });

  it('gives leaderboard scope tabs the same filled treatment as archive tabs', () => {
    const leaderboardCss = read('../v2/pages/Leaderboard.css');
    // No underline: it inherits the global button radius and curves past the label.
    expect(leaderboardCss).not.toMatch(
      /\.v2-lb-tabs \.tab[^{]*\{[^}]*border-bottom/,
    );
    expect(leaderboardCss).toMatch(
      /\.v2-lb-tabs \.tab\s*\{[^}]*border-radius:\s*6px/,
    );
    expect(leaderboardCss).toMatch(
      /\.v2-lb-tabs \.tab\.on[^{]*\{[^}]*background:\s*var\(--selected\)/,
    );
    expect(leaderboardCss).toMatch(/\.v2-lb-tabs \.tab\.on[^{]*\{[^}]*color:\s*var\(--t1\)/);
  });

  it('gives profile tabs the same filled treatment as the other desks', () => {
    const profileCss = read('../v2/pages/Profile.css');
    // A bottom border inherits the shell's 6px radius and bows into a gold arc.
    expect(profileCss).not.toMatch(/\.v2-prof-tabbar button[^{]*\{[^}]*border-bottom/);
    expect(profileCss).toMatch(
      /\.v2-prof-tabbar button\s*\{[^}]*border-radius:\s*6px/,
    );
    expect(profileCss).toMatch(
      /\.v2-prof-tabbar button\.on[^{]*\{[^}]*background:\s*var\(--selected\)/,
    );
    expect(profileCss).toMatch(
      /\.v2-prof-tabbar button\.on[^{]*\{[^}]*color:\s*var\(--t1\)/,
    );
  });

  it('gives Live Chat scope tabs the same filled treatment as the other desks', () => {
    const globalChatCss = read('../styles/global-chat-drawer.css');
    // No underline: it inherits the 6px button radius and curls at both ends.
    expect(globalChatCss).not.toMatch(/\.prose-chat-section\s*\{[^}]*border-bottom/);
    expect(globalChatCss).toMatch(
      /\.prose-chat-section\s*\{[^}]*border-radius:\s*6px/,
    );
    expect(globalChatCss).toMatch(
      /\.prose-chat-section\.is-active[^{]*\{[^}]*background:\s*var\(--selected/,
    );
    expect(globalChatCss).toMatch(
      /\.prose-chat-section\.is-active[^{]*\{[^}]*color:\s*var\(--color-text/,
    );
  });

  it('opens the phone drawer at its own width from the top edge', () => {
    // The desktop min/max width clamps would otherwise keep the sheet at 236px,
    // and a top inset left the menu tile straddling the sheet's edge.
    expect(shellCss).toMatch(
      /\.v2-app aside\.v2-side,[\s\S]*?\.v2-app\[data-side="right"\] aside\.v2-side \{[^}]*top:\s*0;[^}]*min-width:\s*0;[^}]*max-width:\s*none;/,
    );
    expect(shellCss).toMatch(
      /\.v2-app\[data-mobile-open="1"\] \.v2-mobile-nav-toggle \{[^}]*background:\s*transparent/,
    );
  });

  it('keeps keyboard focus in the rail neutral and inset at every width', () => {
    const focusRule =
      shellCss.match(/\.v2-app aside\.v2-side :focus-visible\s*\{([^}]*)\}/s)?.[1] || '';
    expect(focusRule).toMatch(/outline:\s*2px solid var\(--t3\)/);
    expect(focusRule).toMatch(/outline-offset:\s*-2px/);
    // A row-specific accent ring would put the global blue halo back around
    // the selected fill on desktop.
    expect(shellCss).not.toMatch(
      /\.v2-app aside\.v2-side \.v2-it:focus-visible[^{]*\{[^}]*var\(--accent\)/s,
    );
  });

  it('keeps every rail icon the same distance from its label', () => {
    // Nav rows, Live Chat and the account chip share one 8px icon gap; Live
    // Chat keeps the rail's 500 weight instead of `font: inherit` resetting it,
    // and the account mark sits in the same 16px icon column.
    expect(shellCss).toMatch(/\.v2-it\s*\{[^}]*gap:\s*8px/s);
    expect(shellCss).toMatch(/\.v2-me\s*\{[^}]*gap:\s*8px/s);
    expect(shellCss).not.toMatch(/\.v2-chat-btn\s*\{[^}]*font:\s*inherit/s);
    expect(shellCss).toMatch(/\.v2-chat-btn\s*\{[^}]*font-family:\s*inherit/s);
    expect(shellCss).toMatch(/\.v2-me__logo\s*\{[^}]*width:\s*16px;[^}]*height:\s*16px/s);
    expect(shellCss).toMatch(/\.v2-me\s*\{[^}]*padding:\s*0 9px 0 8px/s);
    expect(shellCss).toMatch(/\.v2-sidebar-search-bar\s*\{[^}]*padding:\s*0 9px 0 7px/s);
    expect(shellCss).toMatch(
      /\.v2-app aside\.v2-side \.v2-chat-btn \.v2-it__lab\s*\{[^}]*font-weight:\s*500 !important/s,
    );
  });

  it('collapses the empty desktop status strip when Scout is off', () => {
    expect(shellCss).toMatch(
      /\.v2-app\[data-statusbar="off"\]\s*\{[^}]*--shell-statusbar-h:\s*0px/,
    );
    expect(shellCss).toMatch(
      /\.v2-app\[data-statusbar="off"\] \.v2-statusbar\s*\{[^}]*display:\s*none/,
    );
  });

  it('confirms former Settings invitation link generation control is excluded per approved brief', () => {
    // Former V1 invitation link generator in Settings is removed
    expect(settingsSource.includes('generateInviteLink')).toBe(false);
    expect(settingsSource.includes('copyInviteLink')).toBe(false);
  });
});
