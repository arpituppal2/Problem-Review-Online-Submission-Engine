// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
const auth = vi.hoisted(() => ({
  user: { id: 'invitee', email: 'invitee@test.dev' },
  switchOrg: vi.fn(),
}));
vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({ useAuth: () => auth }));

import Join from '../v2/pages/Join.jsx';

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  auth.user = { id: 'invitee', email: 'invitee@test.dev' };
  auth.switchOrg.mockResolvedValue({});
});

function renderJoin(path = '/join?invite=raw-token') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/join" element={<Join />} />
        <Route path="/home" element={<div>Home marker</div>} />
        <Route path="/login" element={<div>Login marker</div>} />
      </Routes>
    </MemoryRouter>
  );
}

describe('invite acceptance on Join', () => {
  it('accepts a valid token and opens the workspace', async () => {
    api.post.mockResolvedValue({ data: { ok: true, organizationId: 'org-1' } });
    renderJoin();
    fireEvent.click(screen.getByRole('button', { name: 'Accept invitation' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/workspace/invites/accept', { token: 'raw-token' }));
    await waitFor(() => expect(auth.switchOrg).toHaveBeenCalledWith('org-1'));
    expect(await screen.findByText('Home marker')).toBeTruthy();
  });

  it('explains an expired or already-used token without clearing the URL', async () => {
    api.post.mockRejectedValue({ response: { data: { error: { code: 'INVITE_EXPIRED', message: 'This invitation has expired.' } } } });
    renderJoin();
    fireEvent.click(screen.getByRole('button', { name: 'Accept invitation' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/expired/i));
    expect(screen.getByRole('button', { name: 'Accept invitation' })).toBeTruthy();
  });

  it('asks a signed-out invitee to sign in instead of accepting anonymously', () => {
    auth.user = null;
    renderJoin();
    expect(screen.getByText(/sign in/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Accept invitation' })).toBeNull();
  });
});
