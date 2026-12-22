// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
const auth = vi.hoisted(() => ({
  user: null,
  loading: false,
  logout: vi.fn(),
  login: vi.fn(),
  verifyRegistration: vi.fn(),
  resendRegistration: vi.fn(),
  consumePasskeySession: vi.fn(),
}));
const demo = vi.hoisted(() => ({ isDemo: false }));

vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({ useAuth: () => auth }));
vi.mock('../utils/DemoContext.jsx', () => ({ useDemo: () => demo }));

import DiscordGo from '../v2/pages/DiscordGo.jsx';
import { safeAuthNext } from '../v2/authNext.js';

const LocationProbe = () => {
  const loc = useLocation();
  return <div data-testid="location">{loc.pathname + loc.search}</div>;
};

const renderAt = (entry) =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/discord/go" element={<DiscordGo />} />
        <Route path="/login" element={<LocationProbe />} />
        <Route path="/problem/:id" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  vi.clearAllMocks();
  auth.user = null;
  auth.loading = false;
  auth.logout.mockResolvedValue(undefined);
  demo.isDemo = false;
});

afterEach(cleanup);

describe('safeAuthNext', () => {
  it('keeps same-origin app paths and rejects external or looping targets', () => {
    expect(safeAuthNext('/discord/go?token=abc')).toBe('/discord/go?token=abc');
    expect(safeAuthNext('/problem/AP-0002')).toBe('/problem/AP-0002');
    expect(safeAuthNext('https://evil.example/x')).toBe('');
    expect(safeAuthNext('//evil.example/x')).toBe('');
    expect(safeAuthNext('/\\evil.example')).toBe('');
    expect(safeAuthNext('/login?next=%2Fhome')).toBe('');
    expect(safeAuthNext(null)).toBe('');
  });
});

describe('Discord Go button landing', () => {
  it('sends a signed-out visitor to sign in with the link preserved', async () => {
    renderAt('/discord/go?token=abc');
    expect((await screen.findByTestId('location')).textContent).toContain(
      '/login?next=%2Fdiscord%2Fgo%3Ftoken%3Dabc'
    );
    expect(api.get).not.toHaveBeenCalled();
  });

  it('shows an organization mismatch error and offers sign out', async () => {
    auth.user = { id: 'u1', organization: { id: 'org-other', name: 'Other Org' } };
    api.get.mockRejectedValue({
      response: {
        status: 403,
        data: {
          error: {
            code: 'ORGANIZATION_MISMATCH',
            message:
              'This link belongs to Los Angeles Math Tournament. Your account does not have approved access to that organization.',
            details: { organizationName: 'Los Angeles Math Tournament' },
          },
        },
      },
    });

    renderAt('/discord/go?token=abc');
    expect(await screen.findByRole('heading', { name: 'Organization does not match' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Los Angeles Math Tournament');
    expect(api.get).toHaveBeenCalledWith('/integrations/discord/go', {
      params: { token: 'abc' },
      cache: false,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(auth.logout).toHaveBeenCalledTimes(1));
    expect((await screen.findByTestId('location')).textContent).toContain(
      '/login?next=%2Fdiscord%2Fgo%3Ftoken%3Dabc'
    );
  });

  it('opens the target page when the account belongs to the linked workspace', async () => {
    auth.user = { id: 'u1', organization: { id: 'org-other', name: 'Other Org' } };
    api.get.mockResolvedValue({
      data: { ok: true, path: '/problem/AP-0002', organization: { id: 'org-lamt' } },
    });

    renderAt('/discord/go?token=abc');
    expect((await screen.findByTestId('location')).textContent).toContain('/problem/AP-0002');
  });

  it('shows an error for an expired or invalid link token', async () => {
    auth.user = { id: 'u1', organization: { id: 'org-lamt' } };
    api.get.mockRejectedValue({
      response: {
        status: 400,
        data: {
          error: {
            code: 'DISCORD_LINK_INVALID',
            message: 'This Discord link is invalid or has expired.',
          },
        },
      },
    });

    renderAt('/discord/go?token=expired');
    expect(await screen.findByRole('heading', { name: 'Could not open this link' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain(
      'This Discord link is invalid or has expired.'
    );
  });
});
