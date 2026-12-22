// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
const auth = vi.hoisted(() => ({
  user: null,
  switchOrg: vi.fn(),
  checkAuth: vi.fn(),
  register: vi.fn(),
}));

vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({ useAuth: () => auth }));

import Join from '../v2/pages/Join.jsx';

afterEach(cleanup);

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockResolvedValue({ data: { organization: { name: 'TESTORG' } } });
});

const renderJoin = (token = 'encrypted-token') =>
  render(
    <MemoryRouter initialEntries={[`/join?join=${encodeURIComponent(token)}`]}>
      <Routes>
        <Route path="/join" element={<Join />} />
      </Routes>
    </MemoryRouter>
  );

describe('encrypted join links', () => {
  it('shows the workspace without a team-code field', async () => {
    renderJoin();
    expect(await screen.findByRole('heading', { name: 'Join TESTORG' })).toBeTruthy();
    expect(screen.queryByLabelText(/team code/i)).toBeNull();
    expect(api.get).toHaveBeenCalledWith('/auth/join-link/encrypted-token');
  });

  it('keeps the encrypted token on every sign-in link', async () => {
    renderJoin();
    await screen.findByRole('heading', { name: 'Join TESTORG' });
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe(
      '/login?join=encrypted-token'
    );
    expect(screen.getByRole('link', { name: 'Back to sign in' }).getAttribute('href')).toBe(
      '/login?join=encrypted-token'
    );
  });
});
