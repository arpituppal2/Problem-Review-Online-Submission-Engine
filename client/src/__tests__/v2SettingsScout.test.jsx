// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const auth = vi.hoisted(() => ({
  user: {
    id: 'u1',
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@example.com',
    preferences: { scoutEnabled: true },
    scoutEnabled: true,
  },
  applyUserPatch: vi.fn(),
  logout: vi.fn(),
}));
const patch = vi.hoisted(() => vi.fn(() => Promise.resolve({ data: {} })));

vi.mock('../utils/api.js', () => ({ default: { patch } }));
vi.mock('../utils/AuthContext.jsx', () => ({ useAuth: () => auth }));
vi.mock('../v2/shell/Header.jsx', () => ({ default: () => <div /> }));
vi.mock('../utils/DemoContext.jsx', () => ({ useDemo: () => ({ isDemo: false }) }));
vi.mock('../utils/scoutPrefs.js', () => ({
  SCOUT_UI_ENABLED: true,
  scoutUiEnabled: () => true,
  scoutEnabledFromPreferences: (preferences) => preferences?.scoutEnabled !== false,
  scoutEnabledForUser: (user) => user?.scoutEnabled !== false,
}));

import Settings from '../v2/pages/Settings.jsx';
import { SCOUT_CHAT_WIDTH_ATTR, SCOUT_CHAT_WIDTH_KEY } from '../v2/scoutChatWidth.js';

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  document.documentElement.removeAttribute(SCOUT_CHAT_WIDTH_ATTR);
  auth.user = {
    ...auth.user,
    preferences: { scoutEnabled: true },
    scoutEnabled: true,
  };
});

function openSettings(section) {
  return render(
    <MemoryRouter initialEntries={[`/settings?section=${section}`]}>
      <Settings />
    </MemoryRouter>
  );
}

describe('Settings account controls', () => {
  it('persists the Scout switch and updates the session payload', async () => {
    openSettings('Scout');
    const toggle = screen.getByLabelText('Scout');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith('/user/preferences', {
        preferences: { scoutEnabled: false },
      })
    );
    expect(auth.applyUserPatch).toHaveBeenCalledWith({
      preferences: { scoutEnabled: false },
      scoutEnabled: false,
    });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
  });

  it('turns Daily Brief on and off from Scout settings', async () => {
    openSettings('Scout');
    const toggle = screen.getByRole('button', { name: 'Daily Brief' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith('/user/preferences', {
        preferences: { scoutDailyBriefEnabled: true },
      })
    );
    expect(auth.applyUserPatch).toHaveBeenCalledWith({
      preferences: { scoutEnabled: true, scoutDailyBriefEnabled: true },
    });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(toggle);
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith('/user/preferences', {
        preferences: { scoutDailyBriefEnabled: false },
      })
    );
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
  });

  it('shows Daily Brief off by default and disables it while Scout is off', async () => {
    auth.user = {
      ...auth.user,
      preferences: { scoutEnabled: false },
      scoutEnabled: false,
    };
    openSettings('Scout');
    const toggle = screen.getByRole('button', { name: 'Daily Brief' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(toggle.disabled).toBe(true);
    expect(screen.getByText(/Turn Scout on to use Daily Brief/i)).toBeTruthy();
  });

  it('keeps the switch on and reports a failed preference save', async () => {
    patch.mockRejectedValueOnce(new Error('offline'));
    openSettings('Scout');
    const toggle = screen.getByLabelText('Scout');
    fireEvent.click(toggle);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/couldn.t save/i));
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(auth.applyUserPatch).not.toHaveBeenCalled();
  });

  it('defaults the account switch to on with no preference and saves an opt-out', async () => {
    auth.user = {
      ...auth.user,
      preferences: {},
      scoutEnabled: undefined,
    };
    openSettings('Scout');
    const toggle = screen.getByLabelText('Scout');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(toggle.disabled).toBe(false);
    expect(screen.getByText(/hide Scout for your account/i)).toBeTruthy();
    expect(screen.queryByText(/off for this workspace/i)).toBeNull();
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith('/user/preferences', {
        preferences: { scoutEnabled: false },
      })
    );
  });

  it('shows the account switch off and turns Scout back on', async () => {
    auth.user = {
      ...auth.user,
      preferences: { scoutEnabled: false },
      scoutEnabled: false,
    };
    openSettings('Scout');
    const toggle = screen.getByLabelText('Scout');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith('/user/preferences', {
        preferences: { scoutEnabled: true },
      })
    );
  });

  it('sets Scout chat width to Normal, Wider or Widest from Settings', () => {
    openSettings('Scout');
    const normal = screen.getByRole('button', { name: 'Normal' });
    const wider = screen.getByRole('button', { name: 'Wider' });
    const widest = screen.getByRole('button', { name: 'Widest' });
    expect(normal.getAttribute('aria-pressed')).toBe('true');
    expect(wider.getAttribute('aria-pressed')).toBe('false');
    expect(widest.getAttribute('aria-pressed')).toBe('false');
    expect(document.documentElement.getAttribute(SCOUT_CHAT_WIDTH_ATTR)).toBeNull();

    fireEvent.click(wider);
    expect(wider.getAttribute('aria-pressed')).toBe('true');
    expect(normal.getAttribute('aria-pressed')).toBe('false');
    expect(window.localStorage.getItem(SCOUT_CHAT_WIDTH_KEY)).toBe('wider');
    expect(document.documentElement.getAttribute(SCOUT_CHAT_WIDTH_ATTR)).toBe('wider');

    fireEvent.click(widest);
    expect(widest.getAttribute('aria-pressed')).toBe('true');
    expect(window.localStorage.getItem(SCOUT_CHAT_WIDTH_KEY)).toBe('widest');
    expect(document.documentElement.getAttribute(SCOUT_CHAT_WIDTH_ATTR)).toBe('widest');

    fireEvent.click(normal);
    expect(normal.getAttribute('aria-pressed')).toBe('true');
    expect(window.localStorage.getItem(SCOUT_CHAT_WIDTH_KEY)).toBe('normal');
    expect(document.documentElement.getAttribute(SCOUT_CHAT_WIDTH_ATTR)).toBe('normal');
  });

  it('keeps the saved Scout chat width selected when Settings reopens', () => {
    const first = openSettings('Scout');
    fireEvent.click(screen.getByRole('button', { name: 'Wider' }));
    first.unmount();

    openSettings('Scout');
    expect(screen.getByRole('button', { name: 'Wider' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Normal' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('applies a Scout chat width saved in another tab', () => {
    openSettings('Scout');
    window.localStorage.setItem(SCOUT_CHAT_WIDTH_KEY, 'widest');
    fireEvent(window, new StorageEvent('storage', {
      key: SCOUT_CHAT_WIDTH_KEY,
      newValue: 'widest',
    }));
    expect(screen.getByRole('button', { name: 'Widest' }).getAttribute('aria-pressed')).toBe('true');
    expect(document.documentElement.getAttribute(SCOUT_CHAT_WIDTH_ATTR)).toBe('widest');
  });

  it('signs out everywhere from the security page', async () => {
    openSettings('Security%20%26%20access');
    fireEvent.click(screen.getByRole('button', { name: 'Sign out everywhere' }));
    await waitFor(() => expect(auth.logout).toHaveBeenCalledTimes(1));
  });

  it('omits the removed member onboarding and macro panels', () => {
    auth.user = {
      ...auth.user,
      organization: { id: 'org-1', name: 'Riverside Open', settings: {} },
    };
    openSettings('Workspace');
    expect(screen.queryByText('Member onboarding')).toBeNull();
    expect(screen.queryByText('Welcome message')).toBeNull();
    expect(screen.queryByText('Default home view')).toBeNull();
    expect(screen.queryByText('Tags & Macros')).toBeNull();
    expect(screen.queryByText('Macro registry')).toBeNull();
  });

  it('describes the current session and the real passkey empty state', async () => {
    openSettings('Security%20%26%20access');
    expect(screen.getByRole('heading', { name: 'Sessions' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Passkeys' })).toBeTruthy();
    expect(await screen.findByText('No passkeys registered')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New passkey' }).disabled).toBe(true);
    expect(screen.queryByText('MacBook Pro')).toBeNull();
  });
});
