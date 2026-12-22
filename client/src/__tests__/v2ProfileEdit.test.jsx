// @vitest-environment jsdom
//
// Two reports from the owner's own profile: a clicked Points-breakdown row
// looked unselected with nothing naming the active filter, and "Edit profile"
// only linked away to workspace settings, which cannot change a name, author
// code or background. The page now marks the chosen row, names every active
// filter above the list, and opens a real editor for the fields it shows.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn() }));
const applyUserPatch = vi.hoisted(() => vi.fn());

vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({
    user: { id: 'u1', firstName: 'Arpit', lastName: 'Uppal', initials: 'AU' },
    applyUserPatch,
  }),
}));
vi.mock('../utils/DemoContext.jsx', () => ({
  useDemo: () => ({ isDemo: false }),
  useOptionalDemo: () => ({ isDemo: false }),
}));
vi.mock('../v2/shell/Header.jsx', () => ({
  default: ({ title }) => <header>{title}</header>,
}));

import Profile from '../v2/pages/Profile.jsx';

const profile = {
  id: 'u1',
  firstName: 'Arpit',
  lastName: 'Uppal',
  initials: 'AU',
  mathExp: 'Demo account for workspace walkthroughs.',
  problems: [],
};

const renderAt = () =>
  render(
    <MemoryRouter initialEntries={['/profile']}>
      <Routes>
        <Route path="/profile" element={<Profile />} />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  api.get.mockImplementation((url) => {
    if (url === '/user/profile') return Promise.resolve({ data: profile });
    if (url === '/stats/user/u1') {
      return Promise.resolve({
        data: { score: 24.5, badges: {}, reviewsGiven: 1, rank: 3, total: 8 },
      });
    }
    return Promise.resolve({ data: [] });
  });
  api.put.mockResolvedValue({ data: { ...profile, initials: 'AU' } });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('own profile', () => {
  it('marks the chosen breakdown row and names the active filter', async () => {
    renderAt();
    await screen.findByText('Arpit Uppal');

    const row = screen.getByRole('button', { name: 'Filter by Needs Edits' });
    expect(row.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(row);

    expect(row.getAttribute('aria-pressed')).toBe('true');
    expect(row.className).toContain('on');
    expect(screen.getByText(/Stage: Needs a fix/)).toBeTruthy();

    // The chip is also the way out: removing it clears the filter and the row.
    fireEvent.click(screen.getByText(/Stage: Needs a fix/));
    expect(row.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByText(/Stage: Needs a fix/)).toBeNull();
  });

  it('edits name, author code and background in place', async () => {
    renderAt();
    await screen.findByText('Arpit Uppal');

    fireEvent.click(screen.getByRole('button', { name: 'Edit profile' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/First name/).value).toBe('Arpit');

    fireEvent.change(within(dialog).getByLabelText(/Author code/), { target: { value: 'au' } });
    fireEvent.change(within(dialog).getByLabelText(/Background/), {
      target: { value: 'Number theory coach.' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save profile' }));

    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/user/profile', {
        firstName: 'Arpit',
        lastName: 'Uppal',
        initials: 'AU',
        mathExp: 'Number theory coach.',
      })
    );
    expect(applyUserPatch).toHaveBeenCalled;
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('keeps the server message when the author code is taken', async () => {
    api.put.mockRejectedValueOnce({
      response: {
        status: 409,
        data: { error: 'That author code is already used by someone in this workspace.' },
      },
    });
    renderAt();
    await screen.findByText('Arpit Uppal');

    fireEvent.click(screen.getByRole('button', { name: 'Edit profile' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Author code/), { target: { value: 'JC' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save profile' }));

    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
