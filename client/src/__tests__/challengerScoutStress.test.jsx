// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

expect.extend(jestDomMatchers);
afterEach(cleanup);

const { get, patch, post } = vi.hoisted(() => ({
  get: vi.fn(() => Promise.resolve({ data: [] })),
  patch: vi.fn(() => Promise.resolve({ data: {} })),
  post: vi.fn(() => Promise.resolve({ data: {} })),
}));

const authState = vi.hoisted(() => ({
  user: {},
  applyUserPatch: vi.fn(),
  logout: vi.fn(),
}));

vi.mock('../utils/api.js', () => ({
  default: { get, patch, post },
  getApiErrorMessage: (err, fallback) => fallback,
}));

vi.mock('../v2/shell/AccountMenu.jsx', () => ({
  default: () => <div data-testid="account" />,
}));

vi.mock('../utils/DemoContext.jsx', () => ({
  useDemo: () => ({ isDemo: false }),
  useOptionalDemo: () => ({ isDemo: false }),
}));

vi.mock('../components/GlobalChatDrawer.jsx', () => ({ default: () => null }));

vi.mock('../utils/AuthContext.jsx', () => {
  const auth = () => ({
    user: authState.user,
    applyUserPatch: authState.applyUserPatch,
    logout: authState.logout,
  });
  return { useAuth: () => auth(), useOptionalAuth: () => auth() };
});

import Settings from '../v2/pages/Settings.jsx';
import Sidebar from '../v2/shell/Sidebar.jsx';
import { SCOUT_UI_ENABLED, scoutUiEnabled } from '../utils/scoutPrefs.js';

const defaultUser = {
  id: 'u_scout',
  name: 'Scout Member',
  email: 'scout@example.com',
  preferences: {},
  scoutRoleAllowed: false,
  scoutWorkspaceEnabled: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue({ data: [] });
  patch.mockResolvedValue({ data: {} });
  post.mockResolvedValue({ data: {} });
  window.localStorage?.clear();
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
  authState.user = { ...defaultUser, preferences: {} };
});

const renderSettings = (section) =>
  render(
    <MemoryRouter initialEntries={[`/settings?section=${section}`]}>
      <Routes>
        <Route path="/settings" element={<Settings />} />
      </Routes>
    </MemoryRouter>
  );

describe('Scout defaults and account-only switch', () => {
  it('Verify baseline: the build switch is enabled', () => {
    expect(SCOUT_UI_ENABLED).toBe(true);
    expect(scoutUiEnabled()).toBe(true);
  });

  it('shows Scout settings by default for a member with no preference, ignoring role and workspace flags', () => {
    const { container } = renderSettings('Scout');

    expect(container.querySelector('.v2-crumb b')?.textContent).toBe('Scout');
    const toggle = screen.getByLabelText('Scout');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(toggle.disabled).toBe(false);
    expect(screen.queryByText(/platform owner/i)).toBeNull();
    expect(screen.queryByText(/off for this workspace/i)).toBeNull();
    expect(screen.getByText(/hide Scout for your account/i)).toBeTruthy();
    expect(screen.getByText(/Scout helps draft/i)).toBeTruthy();
  });

  it('keeps Scout settings reachable after the member turns Scout off', () => {
    authState.user = {
      ...defaultUser,
      preferences: { scoutEnabled: false },
      scoutEnabled: false,
    };
    renderSettings('Scout');

    const toggle = screen.getByLabelText('Scout');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(toggle.disabled).toBe(false);
  });

  it('turns Scout off and saves only the account preference', async () => {
    renderSettings('Scout');
    const toggle = screen.getByLabelText('Scout');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(toggle);

    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith('/user/preferences', {
        preferences: { scoutEnabled: false },
      })
    );
    expect(authState.applyUserPatch).toHaveBeenCalledWith({
      preferences: { scoutEnabled: false },
      scoutEnabled: false,
    });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
  });

  it('turns Scout back on from the off state', async () => {
    authState.user = {
      ...defaultUser,
      preferences: { scoutEnabled: false },
      scoutEnabled: false,
    };
    renderSettings('Scout');
    const toggle = screen.getByLabelText('Scout');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(toggle);

    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith('/user/preferences', {
        preferences: { scoutEnabled: true },
      })
    );
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
  });

  it('Sidebar includes the Scout section by default even when role and workspace flags are false', () => {
    render(
      <MemoryRouter initialEntries={['/settings']}>
        <Sidebar user={{ name: 'Ada', preferences: {}, scoutRoleAllowed: false, scoutWorkspaceEnabled: false }} onSearch={() => {}} />
      </MemoryRouter>
    );

    expect(screen.getAllByRole('button', { name: 'Scout' }).length).toBeGreaterThan(0);
  });

  it('Roles section no longer offers a Use Scout permission row', () => {
    renderSettings('Roles');

    expect(screen.queryByText('Use Scout')).toBeNull();
    const permRows = screen.queryAllByRole('row');
    const hasScoutRow = permRows.some((row) => row.textContent.includes('Scout'));
    expect(hasScoutRow).toBe(false);
  });

  it('Appearance keeps no Scout toggle or Scout theme copy', () => {
    renderSettings('Appearance');

    expect(screen.queryByLabelText('Scout')).toBeNull();
    expect(screen.queryByText('Made by Scout')).toBeNull();
    expect(document.querySelector('.v2-set-reading')).toBeNull();
  });

  it('unknown section names still fall back to Appearance without Scout leaks', () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/settings?section=sCoUt']}>
        <Routes>
          <Route path="/settings" element={<Settings />} />
        </Routes>
      </MemoryRouter>
    );

    expect(container.querySelector('.v2-crumb b')?.textContent).toBe('Appearance');
    expect(screen.queryByText('Made by Scout')).toBeNull();
    expect(screen.queryByText('Use Scout')).toBeNull();
  });
});
