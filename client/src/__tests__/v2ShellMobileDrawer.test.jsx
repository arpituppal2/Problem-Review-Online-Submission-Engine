// @vitest-environment jsdom
// WP-06 phone drawer contract: focus enters the drawer on open, Tab and
// Shift+Tab stay inside it, Escape and the scrim return focus to the trigger,
// and following a link never leaves focus inside the closed drawer.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes, Link } from 'react-router-dom';

vi.mock('../v2/shell/Sidebar.jsx', () => ({
  default: ({ sideRef }) => (
    <aside className="v2-side" ref={sideRef} aria-label="Workspace">
      <Link to="/inventory">Problem Inventory</Link>
      <button type="button">Second control</button>
    </aside>
  ),
}));
vi.mock('../v2/shell/Floaters.jsx', () => ({ default: () => null }));
vi.mock('../v2/shell/SearchDialog.jsx', () => ({ default: () => null }));
vi.mock('../v2/shell/Shortcuts.jsx', () => ({ default: () => null }));
vi.mock('../v2/shell/UndoToast.jsx', () => ({ default: () => null }));
vi.mock('../components/GlobalChatDrawer.jsx', () => ({ default: () => null }));
vi.mock('../v2/scout/Dock.jsx', () => ({ default: () => null }));
vi.mock('../utils/scoutPrefs.js', () => ({
  scoutUiEnabled: () => false,
  scoutEnabledForUser: () => false,
}));
vi.mock('../utils/api.js', () => ({
  default: { get: vi.fn().mockResolvedValue({ data: [] }) },
}));

import Shell from '../v2/shell/Shell.jsx';

const mount = (entries = ['/home']) =>
  render(
    <MemoryRouter initialEntries={entries}>
      <Routes>
        <Route element={<Shell user={{ name: 'Test' }} ratingLabel="1500" />}>
          <Route path="/home" element={<div>home</div>} />
          <Route path="/inventory" element={<div>inventory</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

const openDrawer = () => {
  const { container } = mount();
  const toggle = screen.getByRole('button', { name: 'Open navigation' });
  fireEvent.click(toggle);
  const side = container.querySelector('.v2-side');
  return { container, toggle, side };
};

afterEach(cleanup);

beforeEach(() => {
  window.matchMedia = (query) => ({
    matches: query === '(max-width: 600px)',
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() {
      return false;
    },
  });
});

describe('V2 phone drawer focus contract', () => {
  it('moves focus into the drawer and contains Tab and Shift+Tab', async () => {
    const { side } = openDrawer();
    const first = side.querySelector('a[href="/inventory"]');
    const last = side.querySelector('button');
    await waitFor(() => expect(side.contains(document.activeElement)).toBe(true));
    expect(document.activeElement).toBe(first);

    last.focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    first.focus();
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);

    document.body.focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
  });

  it('closes on Escape and returns focus to the toggle', async () => {
    const { toggle, side } = openDrawer();
    await waitFor(() => expect(side.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(toggle.getAttribute('aria-expanded')).toBe('false'));
    await waitFor(() => expect(document.activeElement).toBe(toggle));
  });

  it('closes on the scrim and returns focus to the toggle', async () => {
    const { container, toggle, side } = openDrawer();
    await waitFor(() => expect(side.contains(document.activeElement)).toBe(true));
    fireEvent.click(container.querySelector('.v2-mobile-nav-scrim'));
    await waitFor(() => expect(toggle.getAttribute('aria-expanded')).toBe('false'));
    await waitFor(() => expect(document.activeElement).toBe(toggle));
  });

  it('closes on navigation without leaving focus in the hidden drawer', async () => {
    const { container, toggle, side } = openDrawer();
    await waitFor(() => expect(side.contains(document.activeElement)).toBe(true));
    const link = side.querySelector('a[href="/inventory"]');
    link.focus();
    fireEvent.click(link);
    await waitFor(() => expect(screen.getByText('inventory')).toBeTruthy());
    await waitFor(() => expect(toggle.getAttribute('aria-expanded')).toBe('false'));
    expect(side.contains(document.activeElement)).toBe(false);
    expect(document.activeElement).toBe(container.querySelector('main.v2-panel'));
  });
});
