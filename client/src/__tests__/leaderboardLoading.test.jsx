// @vitest-environment jsdom
// The board used to render its empty message while the fetch was still in
// flight, which reads as "there is no data" before the answer exists.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { id: 'u1', name: 'Self Member' } }),
}));

import Leaderboard from '../v2/pages/Leaderboard.jsx';

describe('leaderboard loading state', () => {
  afterEach(cleanup);

  it('says it is loading instead of claiming there is no data', async () => {
    let resolveFetch;
    api.get.mockImplementation(
      () => new Promise((resolve) => { resolveFetch = resolve; }),
    );

    render(
      <MemoryRouter>
        <Leaderboard />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Loading leaderboard…')).toBeTruthy();
    expect(screen.queryByText('No leaderboard data yet.')).toBeNull();

    resolveFetch({ data: { leaderboard: [{ userId: 'u9', name: 'Alpha', score: 10, badges: {} }] } });

    // The row shows the contributor more than once (name and author code).
    await waitFor(() => expect(screen.getAllByText('Alpha').length).toBeGreaterThan(0));
    expect(screen.queryByText('Loading leaderboard…')).toBeNull();
    expect(screen.queryByText('No leaderboard data yet.')).toBeNull();
  });

  it('keeps the empty message for a finished load with nothing in it', async () => {
    api.get.mockResolvedValue({ data: { leaderboard: [] } });

    render(
      <MemoryRouter>
        <Leaderboard />
      </MemoryRouter>,
    );

    expect(await screen.findByText('No leaderboard data yet.')).toBeTruthy();
    expect(screen.queryByText('Loading leaderboard…')).toBeNull();
  });
});
