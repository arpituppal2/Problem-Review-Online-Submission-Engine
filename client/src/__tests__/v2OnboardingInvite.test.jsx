// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'director' } }) }));
vi.mock('../utils/DemoContext.jsx', () => ({ useDemo: () => ({ isDemo: false }) }));

import OnboardingInvite from '../v2/pages/OnboardingInvite.jsx';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});
beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  api.get.mockResolvedValue({ data: { invites: [] } });
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/onboarding/invite']}>
      <Routes>
        <Route path="/onboarding/invite" element={<OnboardingInvite />} />
        <Route path="/home" element={<div>Home marker</div>} />
      </Routes>
    </MemoryRouter>
  );
}

function fill(email = 'invitee@test.dev') {
  fireEvent.change(screen.getByLabelText('Invite emails'), { target: { value: email } });
}

describe('new-workspace invite screen', () => {
  it('creates copyable invite links and says no email was sent', async () => {
    api.post.mockResolvedValue({
      data: {
        emailSent: false,
        results: [{ email: 'invitee@test.dev', status: 'invited', acceptPath: '/join?invite=raw-token' }],
      },
    });
    renderPage();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Create invite links' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/workspace/invites', {
      emails: ['invitee@test.dev'],
      role: 'contributor',
    }));
    expect(await screen.findByText(/No email is sent/i)).toBeTruthy();
    expect(screen.getByText(/\/join\?invite=raw-token/)).toBeTruthy();
  });

  it('keeps the emails and role when creation fails', async () => {
    api.post.mockRejectedValue({ response: { data: { error: { code: 'INVITE_WINDOW_CLOSED', message: 'The onboarding window has closed.' } } } });
    renderPage();
    fill('a@test.dev, b@test.dev');
    fireEvent.change(screen.getByLabelText('Invite role'), { target: { value: 'admin' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create invite links' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/onboarding window has closed/i));
    expect(screen.getByLabelText('Invite emails').value).toBe('a@test.dev, b@test.dev');
    expect(screen.getByLabelText('Invite role').value).toBe('admin');
  });

  it('restores the draft after a reload', async () => {
    const first = renderPage();
    fill('reload@test.dev');
    await waitFor(() => expect(sessionStorage.getItem('prose:onboarding-invite:director')).toBeTruthy());
    first.unmount();
    renderPage();
    expect((await screen.findByLabelText('Invite emails')).value).toBe('reload@test.dev');
  });

  it('surfaces a duplicate invite without pretending a second row was created', async () => {
    api.post.mockResolvedValue({
      data: {
        emailSent: false,
        results: [{ email: 'invitee@test.dev', status: 'already_invited', acceptPath: '/join?invite=rotated' }],
      },
    });
    renderPage();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Create invite links' }));
    expect(await screen.findByText(/already invited/i)).toBeTruthy();
    expect(screen.getByText(/\/join\?invite=rotated/)).toBeTruthy();
  });
});
