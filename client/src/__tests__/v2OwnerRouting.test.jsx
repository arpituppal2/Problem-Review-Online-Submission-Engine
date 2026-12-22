// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

expect.extend(jestDomMatchers);

const auth = vi.hoisted(() => ({
  user: null,
  loading: false,
  login: vi.fn(),
  consumePasskeySession: vi.fn(),
}));
const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));
const demo = vi.hoisted(() => ({
  isDemo: false,
  exitDemo: vi.fn(),
}));

vi.mock('../utils/AuthContext.jsx', () => ({
  AuthProvider: ({ children }) => children,
  useAuth: () => auth,
  useOptionalAuth: () => auth,
}));
vi.mock('../utils/DemoContext.jsx', () => ({
  DemoProvider: ({ children }) => children,
  useDemo: () => demo,
  useOptionalDemo: () => demo,
}));
vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../v2/authPreload.js', () => ({
  warmAuthenticatedChunks: vi.fn(),
  warmLandingData: vi.fn(),
}));
vi.mock('../utils/passkey.js', () => ({
  fetchPasskeyLoginOptions: vi.fn(),
  isPasskeySupported: () => false,
  verifyPasskeyLogin: vi.fn(),
  markPasskeyEnrolledOnDevice: vi.fn(),
}));

import Login from '../v2/pages/Login.jsx';
import { LoginRoute, OwnerOnly, RequireAuth } from '../v2/App.jsx';

function AuthenticatedRoutes({ initialPath = '/home' }) {
  return (
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route element={<RequireAuth />}>
          <Route path="/home" element={<div>Workspace home</div>} />
          <Route path="/inventory" element={<div>Workspace inventory</div>} />
          <Route path="/prose-owner" element={<div>Owner panel</div>} />
          <Route path="/owner" element={<div>Owner alias</div>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  auth.user = null;
  auth.loading = false;
  auth.login.mockReset();
  api.get.mockReset();
  api.post.mockReset();
  demo.isDemo = false;
  demo.exitDemo.mockReset();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => cleanup());

describe('V2 owner routing', () => {
  it('leaves demo mode instead of sending Sign in back to the demo desk', async () => {
    demo.isDemo = true;

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<LoginRoute />} />
          <Route path="/home" element={<div>Workspace home</div>} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => expect(demo.exitDemo).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Workspace home')).toBeNull();
  });

  it('still sends a signed-in member to their saved default view', async () => {
    auth.user = {
      id: 'member-1',
      organization: { settings: { memberOnboarding: { defaultHome: 'inventory' } } },
    };

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<LoginRoute />} />
          <Route path="/inventory" element={<div>Workspace inventory</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByText('Workspace inventory')).toBeInTheDocument();
  });

  it('sends an owner password login directly to the owner panel', async () => {
    api.post.mockResolvedValueOnce({ data: { exists: true } });
    auth.login.mockResolvedValue({
      token: 'owner-token',
      user: { id: 'owner-1', ownerMode: true },
    });

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/prose-owner" element={<div>Owner panel</div>} />
          <Route path="/home" element={<div>Workspace home</div>} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.change(screen.getByLabelText('Team code'), { target: { value: 'OWNER' } });
    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'owner@example.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByLabelText('Password');
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Owner panel')).toBeInTheDocument();
    expect(screen.queryByText('Workspace home')).toBeNull();
  });

  it('reroutes an owner session away from workspace pages', async () => {
    auth.user = { id: 'owner-1', ownerMode: true };
    render(<AuthenticatedRoutes initialPath="/inventory" />);

    expect(await screen.findByText('Owner panel')).toBeInTheDocument();
    expect(screen.queryByText('Workspace inventory')).toBeNull();
  });

  it('denies demo sessions access to owner routes', () => {
    demo.isDemo = true;
    auth.user = { id: 'demo-user', ownerMode: false };
    render(
      <MemoryRouter initialEntries={['/prose-owner']}>
        <Routes>
          <Route element={<OwnerOnly />}>
            <Route path="/prose-owner" element={<div>Owner panel</div>} />
          </Route>
          <Route path="/403" element={<div>Forbidden</div>} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByText('Forbidden')).toBeInTheDocument();
    expect(screen.queryByText('Owner panel')).toBeNull();
  });

  it('keeps ordinary members on workspace pages', async () => {
    auth.user = {
      id: 'member-1',
      ownerMode: false,
      emailVerified: true,
      membership: { status: 'approved' },
      organization: {},
    };
    render(<AuthenticatedRoutes />);

    await waitFor(() => expect(screen.getByText('Workspace home')).toBeInTheDocument());
    expect(screen.queryByText('Owner panel')).toBeNull();
  });
});
