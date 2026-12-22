// @vitest-environment jsdom
// The rail invariants are measured on the mounted Shell, not on a fixture.
// The previous Playwright suite injected its own markup, so it could keep
// passing while the live shell grew a drag separator and a right dock.
import React from 'react';
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

vi.mock('../v2/shell/Sidebar.jsx', () => ({
  default: () => <aside className="v2-side" data-testid="rail" />,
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

beforeAll(() => {
  if (!window.matchMedia) {
    window.matchMedia = (query) => ({
      matches: false,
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
  }
});

const mount = () =>
  render(
    <MemoryRouter initialEntries={['/home']}>
      <Routes>
        <Route element={<Shell user={{ name: 'Test' }} ratingLabel="1500" />}>
          <Route path="/home" element={<div>home</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

describe('mounted V2 shell rail', () => {
  it('renders a resize separator at the persisted width', () => {
    const { container } = mount();
    const separator = within(container).getByRole('separator', { name: 'Resize sidebar' });
    expect(separator.getAttribute('aria-valuenow')).toBe('244');
    expect(separator.getAttribute('aria-valuemin')).toBe('200');
    expect(separator.getAttribute('aria-valuemax')).toBe('244');
    const app = container.querySelector('.v2-app');
    expect(app).toBeTruthy();
    expect(app.style.getPropertyValue('--side')).toBe('244px');
    expect(app.hasAttribute('data-side')).toBe(false);
  });

  it('ignores a right-dock request', () => {
    const { container } = mount();
    window.dispatchEvent(new CustomEvent('prose:v2-side', { detail: { side: 'right' } }));
    const app = container.querySelector('.v2-app');
    expect(app.hasAttribute('data-side')).toBe(false);
    expect(within(container).getByRole('separator', { name: 'Resize sidebar' })).toBeTruthy();
  });

});
