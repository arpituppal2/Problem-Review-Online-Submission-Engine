// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const themeMocks = vi.hoisted(() => ({
  getThemePreference: vi.fn(() => 'light'),
  setThemePreference: vi.fn(),
}));

vi.mock('../v2/theme.js', () => ({
  getThemePreference: themeMocks.getThemePreference,
  setThemePreference: themeMocks.setThemePreference,
  THEME_SWAP_EVENT: 'prose:theme-swapped',
}));

vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({ logout: vi.fn() }),
}));

import AccountMenu from '../v2/shell/AccountMenu.jsx';
import { LATEST_UPDATES } from '../data/latestUpdates.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

afterEach(cleanup);

beforeEach(() => {
  vi.clearAllMocks();
  themeMocks.getThemePreference.mockReturnValue('light');
});

function openMenu() {
  render(
    <MemoryRouter>
      <AccountMenu name="Jordan Lee" ratingLabel="1,512 ELO" />
    </MemoryRouter>
  );
  fireEvent.click(screen.getByRole('button', { name: /Jordan Lee/ }));
  return document.querySelector('.v2-menu__theme');
}

describe('account theme switch', () => {
  it('leaves the old thumb for the old snapshot, then moves it inside the swap', () => {
    const group = openMenu();
    expect(group.classList.contains('is-light')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /Dark/ }));

    expect(group.classList.contains('is-dark')).toBe(false);
    expect(themeMocks.setThemePreference).toHaveBeenCalledWith('dark', expect.any(Function));

    act(() => themeMocks.setThemePreference.mock.calls[0][1]());

    expect(group.classList.contains('is-dark')).toBe(true);
    expect(screen.getByRole('button', { name: /Dark/ }).getAttribute('aria-pressed')).toBe('true');
  });

  it('consolidates the menu and previews the latest changelog', () => {
    openMenu();
    const menu = document.querySelector('.v2-corner-menu');

    expect(screen.getByRole('menuitem', { name: /^Docs$/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /^Settings$/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Sign out/ })).toBeTruthy();
    expect(screen.getByText('What’s new')).toBeTruthy();
    expect(menu.querySelector('.v2-menu__head')).toBeNull();
    expect(menu.textContent).not.toContain('1,512 ELO');

    for (const title of LATEST_UPDATES) {
      expect(screen.getByRole('menuitem', { name: title }).getAttribute('href')).toBe(
        '/changelog',
      );
    }
    expect(
      screen.getByRole('menuitem', { name: 'Full changelog' }).getAttribute('href'),
    ).toBe('/changelog');

    expect(screen.queryByRole('menuitem', { name: /Show me this page/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /Tour this page/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /Contact us/ })).toBeNull();
    // Anchored for the same reason as Profile below: the What's new feed
    // carries changelog titles, and one of them mentions a search field.
    expect(screen.queryByRole('menuitem', { name: /^Search$/ })).toBeNull();
    // Anchored: the What's new feed carries changelog titles, and one of them
    // mentions profiles.
    expect(screen.queryByRole('menuitem', { name: /^Profile$/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /^Status$/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'History' })).toBeNull();
  });

  it('keeps a proper chevrons icon at the account chip trailing edge', () => {
    render(
      <MemoryRouter>
        <AccountMenu name="Jordan Lee" ratingLabel="1,512 ELO" />
      </MemoryRouter>
    );
    const trigger = screen.getByRole('button', { name: /Jordan Lee/ });
    const chevrons = trigger.querySelector('.v2-me__chev');

    expect(chevrons).not.toBeNull();
    expect(trigger.querySelector('.v2-me__caret')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    fireEvent.mouseDown(document.body);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    const css = read('../v2/styles/shell.css');
    expect(css).toMatch(/\.v2-me__chev\s*\{[^}]*margin-left:\s*auto/s);
    expect(css).toMatch(
      /\.v2-me\[aria-expanded="true"\] \.v2-me__chev\s*\{[^}]*color:/s,
    );
    expect(css).toMatch(
      /\.v2-app\[data-collapsed="1"\]\[data-peek="0"\] aside\.v2-side \.v2-me__chev\s*\{[^}]*display:\s*none/s,
    );
  });

  it('mounts one corner menu instead of a second help trigger', () => {
    const sidebar = read('../v2/shell/Sidebar.jsx');
    expect(sidebar).toContain('<AccountMenu');
    expect(sidebar).not.toContain('HelpMenu');
  });

  it('gives the thumb its own view transition so it moves with the palette', () => {
    const menu = read('../v2/shell/AccountMenu.jsx');
    const css = read('../v2/styles/shell.css');

    expect(menu).toContain('v2-menu__theme__thumb');
    expect(menu).toMatch(/flushSync\(\(\) => setTheme\(pref\)\)/);
    expect(css).toMatch(
      /\.v2-menu__theme__thumb\s*\{[^}]*view-transition-name:\s*prose-theme-thumb/s
    );
    expect(css).toMatch(
      /::view-transition-group\(prose-theme-thumb\)[^{]*\{[^}]*animation-duration:\s*var\(--motion-duration-220\)/s
    );
  });

  it('leaves the whole theme fade to one view transition, not per-surface CSS timers', () => {
    const css = read('../v2/styles/base.css');

    // A background-color transition on the shell is captured in the new
    // snapshot before it finishes: the rail arrives at once, the gutter keeps
    // fading, then jumps when the snapshot is removed.
    expect(css).not.toMatch(
      /html,\s*body,\s*#root,\s*\.v2-app\s*\{[^}]*transition:/s
    );
    expect(css).toMatch(
      /:root\[data-theme-swapping\][\s\S]*transition:\s*none\s*!important/s
    );
  });

  it('inverts rasterized diagrams for the dark palette', () => {
    const css = read('../styles/index.css');

    expect(css).toMatch(
      /:root\[data-theme="dark"\][^{]*\.latex-tikz__img[\s\S]*filter:\s*invert\(/s
    );
    expect(css).toMatch(
      /:root\[data-theme="dark"\][^{]*\.tikz-editor__img/s
    );
  });
});
