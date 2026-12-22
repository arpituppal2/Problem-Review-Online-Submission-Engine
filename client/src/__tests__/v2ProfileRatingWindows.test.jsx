// @vitest-environment jsdom
//
// Rating-chart windows must plot only real measurements. An empty history has
// no line/dot/tooltip; one measurement inside 12M is one dot, not a fabricated
// window anchor; 3M with no measurements is an honest empty state; All renders
// exactly the two stored measurements.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({
    user: {
      id: 'u1',
      firstName: 'WP11',
      lastName: 'Sparse',
      solverElo: 1600,
      authorElo: 1700,
    },
  }),
}));
vi.mock('../components/KatexRenderer.jsx', () => ({
  default: ({ latex }) => <span>{latex}</span>,
}));

import Profile from '../v2/pages/Profile.jsx';

const DAY = 86400000;
const oldAt = new Date(Date.now() - 540 * DAY).toISOString();
const recentAt = new Date(Date.now() - 120 * DAY).toISOString();

let history;

const renderProfile = () =>
  render(
    <MemoryRouter initialEntries={['/profile']}>
      <Routes>
        <Route path="/profile" element={<Profile />} />
      </Routes>
    </MemoryRouter>
  );

const chart = () => document.querySelector('.v2-prof-chart');

const waitForChart = async (range = '12m') => {
  if (!chart()) {
    fireEvent.click(screen.getByRole('button', { name: 'Show growth graph' }));
  }
  await waitFor(() => expect(chart()).toBeTruthy());
  await waitFor(() => expect(chart()?.dataset.range).toBe(range));
  return chart();
};

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage?.clear?.();
  history = [];
  api.get.mockImplementation((url) => {
    if (url === '/user/profile') {
      return Promise.resolve({
        data: {
          id: 'u1',
          firstName: 'WP11',
          lastName: history.length ? 'Sparse' : 'Empty',
          solverElo: 1600,
          authorElo: 1700,
          problems: [],
          eloHistory: history,
        },
      });
    }
    if (url.startsWith('/stats/user/')) {
      return Promise.resolve({
        data: {
          totalProblems: 0,
          reviewsGiven: 0,
          score: 0,
          badges: { hallOfFame: 0, endorsed: 0, idea: 0, needsReview: 0, resolved: 0 },
        },
      });
    }
    if (url === '/feedback/my-feedback') return Promise.resolve({ data: [] });
    return Promise.resolve({ data: [] });
  });
});

afterEach(cleanup);

describe('RatingGraph sparse/empty windows', () => {
  it('keeps the growth graph hidden until its toggle is used', async () => {
    renderProfile();
    expect(chart()).toBeNull();
    const toggle = screen.getByRole('button', { name: 'Show growth graph' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(toggle);
    await waitFor(() => expect(chart()).toBeTruthy());
    expect(
      screen.getByRole('button', { name: 'Hide growth graph' }).getAttribute('aria-expanded')
    ).toBe('true');
  });

  it('renders no data marks or tooltip for an empty history', async () => {
    renderProfile();
    const node = await waitForChart();
    expect(node.dataset.points).toBe('0');
    expect(node.querySelector('.v2-prof-chart-empty').textContent).toBe(
      'No rating history yet.'
    );
    expect(node.querySelector('polyline')).toBeNull();
    expect(node.querySelector('circle')).toBeNull();
    expect(node.querySelector('.v2-prof-tip')).toBeNull();
  });

  it('plots only the real measurements in 12M, 3M, and All', async () => {
    history = [
      { at: oldAt, rating: 1475 },
      { at: recentAt, rating: 1575 },
    ];
    renderProfile();
    let node = await waitForChart('12m');
    expect(node.dataset.points).toBe('1');
    expect(node.querySelector('polyline')).toBeNull();
    expect(node.querySelectorAll('circle')).toHaveLength(1);
    expect(node.querySelector('.v2-prof-tip').textContent).toContain('1,575');
    expect(node.querySelector('.v2-prof-tip').textContent).not.toContain('1,475');

    fireEvent.click(screen.getByRole('button', { name: '3M' }));
    await waitFor(() => expect(chart()?.dataset.range).toBe('3m'));
    node = chart();
    expect(node.dataset.points).toBe('0');
    expect(node.querySelector('.v2-prof-chart-empty').textContent).toBe(
      'No rating changes in this window.'
    );
    expect(node.querySelector('polyline')).toBeNull();
    expect(node.querySelector('circle')).toBeNull();
    expect(node.querySelector('.v2-prof-tip')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    await waitFor(() => expect(chart()?.dataset.range).toBe('all'));
    node = chart();
    expect(node.dataset.points).toBe('2');
    expect(node.querySelectorAll('polyline')).toHaveLength(1);
    expect(node.querySelector('polyline').getAttribute('points').trim().split(/\s+/)).toHaveLength(2);
    expect(node.querySelectorAll('circle')).toHaveLength(1);
    expect(node.querySelector('.v2-prof-tip').textContent).toContain('1,575');
  });
});
