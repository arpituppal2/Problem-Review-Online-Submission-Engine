// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Suspense } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const auth = vi.hoisted(() => ({ user: { preferences: {} } }));

vi.mock('../utils/AuthContext.jsx', () => ({ useAuth: () => ({ user: auth.user }) }));
vi.mock('../utils/DemoContext.jsx', () => ({
  useDemo: () => ({ isDemo: false }),
  useOptionalDemo: () => ({ isDemo: false }),
}));
vi.mock('../v2/pages/Scout.jsx', () => ({ default: () => <div>assistant page</div> }));

const { ScoutGate } = await import('../v2/App.jsx');
const prefs = await import('../utils/scoutPrefs.js');

afterEach(cleanup);
beforeEach(() => {
  auth.user = { preferences: {} };
});

const renderGate = () =>
  render(
    <MemoryRouter>
      <Suspense fallback={<div>loading</div>}>
        <ScoutGate />
      </Suspense>
    </MemoryRouter>
  );

describe('Scout is on by default and gated only by the account switch', () => {
  it('reads an absent preference as on, and only an explicit false as off', () => {
    expect(prefs.scoutEnabledFromPreferences(undefined)).toBe(true);
    expect(prefs.scoutEnabledFromPreferences({})).toBe(true);
    expect(prefs.scoutEnabledFromPreferences({ scoutEnabled: true })).toBe(true);
    expect(prefs.scoutEnabledFromPreferences({ scoutEnabled: 'true' })).toBe(true);
    expect(prefs.scoutEnabledFromPreferences({ scoutEnabled: false })).toBe(false);
  });

  it('starts the account mirror on and follows the session', () => {
    expect(prefs.scoutAccountEnabled()).toBe(true);

    prefs.setScoutAccountPreference(undefined);
    expect(prefs.scoutAccountEnabled()).toBe(true);

    prefs.setScoutAccountPreference({ scoutEnabled: false });
    expect(prefs.scoutAccountEnabled()).toBe(false);

    prefs.setScoutAccountPreference({ scoutEnabled: true });
    expect(prefs.scoutAccountEnabled()).toBe(true);
  });

  it('opens /scout for a member with no preference', async () => {
    renderGate();
    expect(await screen.findByText('assistant page')).toBeTruthy();
    expect(screen.queryByText('Scout is off')).toBeNull();
  });

  it('ignores workspace and role flags and still opens /scout', async () => {
    auth.user = { preferences: {}, scoutWorkspaceEnabled: false, scoutRoleAllowed: false };
    renderGate();
    expect(await screen.findByText('assistant page')).toBeTruthy();
  });

  it('answers /scout with the account switch after the member turns it off', () => {
    auth.user = { preferences: { scoutEnabled: false }, scoutEnabled: false };
    renderGate();
    expect(screen.getByRole('heading', { name: 'Scout is off' })).toBeTruthy();
    expect(screen.getByText(/assistant that drafts, counts and explains/)).toBeTruthy();
    expect(screen.getByText(/turned it off for your\s+account/i)).toBeTruthy();
    expect(screen.queryByText(/platform owner/i)).toBeNull();
    expect(screen.queryByText('assistant page')).toBeNull();
    expect(screen.getByRole('link', { name: 'Open Scout settings' }).getAttribute('href')).toBe(
      '/settings?section=Scout'
    );
  });
});
