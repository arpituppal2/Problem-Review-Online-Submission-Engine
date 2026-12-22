// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('../utils/api.js', () => ({ default: api }));
const authState = vi.hoisted(() => ({
  user: {
    id: 'self',
    firstName: 'Self',
    lastName: 'Member',
    name: 'Self Member',
    email: 'self@example.com',
    solverElo: 3200,
    authorElo: 3200,
    organization: { id: 'org-1', name: 'Riverside Open' },
  },
  applyUserPatch: vi.fn(),
}));
const katexProps = vi.hoisted(() => []);

vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({
    user: authState.user,
    applyUserPatch: authState.applyUserPatch,
    logout: vi.fn(),
  }),
}));
vi.mock('../utils/DemoContext.jsx', () => ({
  useDemo: () => ({ isDemo: false }),
  useOptionalDemo: () => ({ isDemo: false }),
}));
vi.mock('../components/KatexRenderer.jsx', () => ({
  default: (props) => {
    katexProps.push(props);
    return <span>{props.latex}</span>;
  },
}));

import Profile from '../v2/pages/Profile.jsx';
import Settings from '../v2/pages/Settings.jsx';

const ownProfile = {
  id: 'self',
  firstName: 'Self',
  lastName: 'Member',
  initials: 'SM',
  solverElo: 1500,
  authorElo: 1600,
  createdAt: '2025-01-15T00:00:00Z',
  problems: [],
};

const ownStats = {
  totalProblems: 4,
  reviewsGiven: 3,
  score: 12,
  rank: 2,
  badges: { hallOfFame: 1, endorsed: 1, idea: 0, needsReview: 0, resolved: 0 },
};

const otherProfile = {
  id: 'u2',
  firstName: 'Other',
  lastName: 'Member',
  initials: 'OM',
  solverElo: 1550,
  authorElo: 1600,
  createdAt: '2025-02-20T00:00:00Z',
  problems: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  katexProps.length = 0;
  api.get.mockImplementation((url) => {
    if (url === '/user/profile') return Promise.resolve({ data: ownProfile });
    if (url === '/stats/user/self') return Promise.resolve({ data: ownStats });
    if (url === '/feedback/my-feedback') return Promise.resolve({ data: [] });
    if (url === '/user/u2') return Promise.resolve({ data: otherProfile });
    if (url === '/stats/user/u2') return Promise.resolve({ data: { totalProblems: 0, reviewsGiven: 0, score: 0, rank: null, badges: {} } });
    if (url === '/user/missing') {
      return Promise.reject({ response: { status: 404 } });
    }
    return Promise.resolve({ data: [] });
  });
});

afterEach(cleanup);

const renderProfile = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/users/:id" element={<Profile />} />
        <Route path="/profile" element={<Profile />} />
      </Routes>
    </MemoryRouter>
  );

describe('member profile routes', () => {
  it('renders a submission through the math renderer instead of stripping its TeX', async () => {
    const latex = String.raw`Find $x^2$ and \[y^2\].`;
    api.get.mockImplementation((url) => {
      if (url === '/user/profile') {
        return Promise.resolve({
          data: {
            ...ownProfile,
            problems: [
              {
                id: 'p1',
                displayId: 'SM-1',
                latex,
                stage: 'Draft',
                createdAt: '2025-01-15T00:00:00Z',
              },
            ],
          },
        });
      }
      if (url === '/stats/user/self') return Promise.resolve({ data: ownStats });
      if (url === '/feedback/my-feedback') return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    });

    renderProfile('/profile');

    expect(await screen.findByText('SM-1')).toBeTruthy();
    await waitFor(() =>
      expect(katexProps.some((props) => props.latex === latex && props.preview === true)).toBe(true)
    );
  });

  it('clears the previous member and stale viewer rating before the next profile resolves', async () => {
    let resolveNext;
    api.get.mockImplementation((url) => {
      if (url === '/user/u2') return Promise.resolve({ data: otherProfile });
      if (url === '/user/u3') {
        return new Promise((resolve) => {
          resolveNext = () => resolve({ data: { ...otherProfile, id: 'u3', firstName: 'Next', lastName: 'Member' } });
        });
      }
      if (url === '/stats/user/u2') return Promise.resolve({ data: { totalProblems: 0, reviewsGiven: 0 } });
      return Promise.resolve({ data: [] });
    });

    render(
      <MemoryRouter initialEntries={['/users/u2']}>
        <Routes>
          <Route
            path="/users/:id"
            element={
              <>
                <Link to="/users/u3">Next profile</Link>
                <Profile />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByRole('heading', { name: 'Other Member' })).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Next profile' }));

    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Other Member' })).toBeNull());
    expect(screen.queryByText('3,200')).toBeNull();

    await waitFor(() => expect(typeof resolveNext).toBe('function'));
    resolveNext();
    expect(await screen.findByRole('heading', { name: 'Next Member' })).toBeTruthy();
  });

  it('loads another member through /user/:id and never falls back to the viewer', async () => {
    renderProfile('/users/u2');

    expect(await screen.findByRole('heading', { name: 'Other Member' })).toBeTruthy();
    expect(screen.queryByText('Self Member')).toBeNull();
    expect(api.get).toHaveBeenCalledWith('/user/u2');
    expect(api.get).not.toHaveBeenCalledWith('/users/u2/profile');
    expect(api.get).not.toHaveBeenCalledWith('/users/u2');
  });

  it('gives a member profile Work and Reviews without the personal Activity tab', async () => {
    renderProfile('/users/u2');

    expect(await screen.findByRole('heading', { name: 'Other Member' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^Work/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^Reviews/ })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: /^Activity/ })).toBeNull();
  });

  it('shows a missing state instead of the viewer profile when the member is not found', async () => {
    renderProfile('/users/missing');

    expect(await screen.findByText('Profile not found')).toBeTruthy();
    expect(screen.queryByText('Self Member')).toBeNull();
    expect(screen.getByRole('link', { name: 'Back to leaderboard' }).getAttribute('href')).toBe(
      '/leaderboard'
    );
  });

  it('embeds the same profile body under Settings → Profile', async () => {
    render(
      <MemoryRouter initialEntries={['/settings?section=Profile']}>
        <Settings />
      </MemoryRouter>
    );

    expect(await screen.findByText('Items')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^Work/ })).toBeTruthy();
    expect(document.querySelector('.v2-set-profile__view .v2-prof--embedded')).toBeTruthy();
    expect(document.querySelector('.v2-set-profile .who')).toBeNull();
    expect(screen.queryByText('self@example.com')).toBeNull();
    expect(screen.queryByText(/Director ·/)).toBeNull();
  });

  it("shows another member's review history read-only", async () => {
    api.get.mockImplementation((url) => {
      if (url === '/user/u2') {
        return Promise.resolve({
          data: {
            ...otherProfile,
            feedbacks: [
              {
                id: 'fb-other',
                problemId: 'p9',
                resolved: false,
                isEndorsement: false,
                createdAt: '2026-11-01T10:00:00Z',
                problem: { displayId: 'AP-0009', latex: 'Find the sum.', stage: 'Draft' },
              },
            ],
          },
        });
      }
      if (url === '/stats/user/u2') {
        return Promise.resolve({
          data: {
            totalProblems: 3,
            reviewsGiven: 12,
            score: 14,
            rank: 2,
            total: 11,
            badges: { hallOfFame: 1, endorsed: 0, idea: 1, needsReview: 0, resolved: 0 },
          },
        });
      }
      return Promise.resolve({ data: [] });
    });

    renderProfile('/users/u2');
    await screen.findByRole('heading', { name: 'Other Member' });
    fireEvent.click(screen.getByRole('button', { name: 'Filter by Reviews' }));

    const card = document.querySelector('.v2-prof-body main');
    expect(within(card).getByText('12')).toBeTruthy();
    expect(within(card).getByText('AP-0009')).toBeTruthy();
    expect(within(card).getByText('Verdict recorded on this problem.')).toBeTruthy();
    expect(within(card).queryByRole('button', { name: /Edit/ })).toBeNull();
    expect(within(card).queryByText('Review history is private.')).toBeNull();
  });

  it('treats your own row on the member route as your profile', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/user/self') return Promise.resolve({ data: ownProfile });
      if (url === '/stats/user/self') return Promise.resolve({ data: ownStats });
      if (url === '/feedback/my-feedback') {
        return Promise.resolve({
          data: [
            {
              id: 'r-self',
              comment: 'My own review note.',
              problem: { displayId: 'SM-9', latex: 'A statement.' },
              createdAt: '2026-11-02T10:00:00Z',
            },
          ],
        });
      }
      return Promise.resolve({ data: [] });
    });

    renderProfile('/users/self');
    expect(await screen.findByRole('heading', { name: 'Self Member' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^Activity/ })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Filter by Reviews' }));
    expect(await screen.findByText('My own review note.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
  });
});
