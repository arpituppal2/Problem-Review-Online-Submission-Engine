// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  peek: vi.fn(),
}));

vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../v2/routePrefetch.js', () => ({
  prefetchRoute: vi.fn(() => Promise.resolve()),
}));
vi.mock('../v2/shell/AccountMenu.jsx', () => ({ default: () => null }));

import Sidebar from '../v2/shell/Sidebar.jsx';

const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

function renderAt(path = '/inbox') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Sidebar user={{ name: 'Ada' }} onSearch={() => {}} />
      <Routes>
        <Route path="/inbox" element={<p>inbox screen</p>} />
        <Route path="/home" element={<p>home screen</p>} />
        <Route path="/leaderboard" element={<p>leaderboard screen</p>} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  api.peek.mockReturnValue(null);
  api.get.mockImplementation((url) => {
    if (url === '/feedback/reviewable') return Promise.resolve({ data: [] });
    if (url === '/user/notifications') {
      return Promise.resolve({ data: { notifications: [], unreadCount: 0 } });
    }
    return Promise.resolve({ data: [] });
  });
});

afterEach(() => {
  cleanup();
});

describe('rail tab switches', () => {
  it('keeps the current screen until the destination data is ready', async () => {
    const cockpit = deferred();
    const scratchpad = deferred();
    api.get.mockImplementation((url) => {
      if (url === '/feedback/reviewable') return Promise.resolve({ data: [] });
      if (url === '/user/notifications') {
        return Promise.resolve({ data: { notifications: [], unreadCount: 0 } });
      }
      if (url === '/stats/cockpit') return cockpit.promise;
      if (url === '/user/scratchpad') return scratchpad.promise;
      return Promise.resolve({ data: [] });
    });

    renderAt('/inbox');
    expect(screen.getByText('inbox screen')).toBeTruthy();

    const dashboard = screen.getByRole('link', { name: 'Dashboard' });
    fireEvent.click(dashboard);

    expect(dashboard).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('inbox screen')).toBeTruthy();
    expect(screen.queryByText('home screen')).toBeNull();

    await act(async () => {
      cockpit.resolve({ data: { waiting: [] } });
      scratchpad.resolve({ data: [] });
      await Promise.resolve();
    });

    expect(await screen.findByText('home screen')).toBeTruthy();
    expect(screen.queryByText('inbox screen')).toBeNull();
    expect(dashboard).not.toHaveAttribute('aria-busy');
  });

  it('lets the latest tab click win when two are waiting', async () => {
    const cockpit = deferred();
    const scratchpad = deferred();
    const leaderboard = deferred();
    api.get.mockImplementation((url) => {
      if (url === '/feedback/reviewable') return Promise.resolve({ data: [] });
      if (url === '/user/notifications') {
        return Promise.resolve({ data: { notifications: [], unreadCount: 0 } });
      }
      if (url === '/stats/cockpit') return cockpit.promise;
      if (url === '/user/scratchpad') return scratchpad.promise;
      if (url === '/stats/leaderboard?season=current') return leaderboard.promise;
      return Promise.resolve({ data: [] });
    });

    renderAt('/inbox');
    fireEvent.click(screen.getByRole('link', { name: 'Dashboard' }));
    fireEvent.click(screen.getByRole('link', { name: 'Leaderboard' }));

    await act(async () => {
      cockpit.resolve({ data: {} });
      scratchpad.resolve({ data: [] });
      await Promise.resolve();
    });
    expect(screen.getByText('inbox screen')).toBeTruthy();

    await act(async () => {
      leaderboard.resolve({ data: { leaderboard: [] } });
      await Promise.resolve();
    });
    expect(await screen.findByText('leaderboard screen')).toBeTruthy();
    expect(screen.queryByText('home screen')).toBeNull();
  });

  it('cancels a waiting switch when the current tab is clicked again', async () => {
    const cockpit = deferred();
    const scratchpad = deferred();
    api.get.mockImplementation((url) => {
      if (url === '/feedback/reviewable') return Promise.resolve({ data: [] });
      if (url === '/user/notifications') {
        return Promise.resolve({ data: { notifications: [], unreadCount: 0 } });
      }
      if (url === '/stats/cockpit') return cockpit.promise;
      if (url === '/user/scratchpad') return scratchpad.promise;
      return Promise.resolve({ data: [] });
    });

    renderAt('/inbox');
    fireEvent.click(screen.getByRole('link', { name: 'Dashboard' }));
    fireEvent.click(screen.getByRole('link', { name: 'Inbox' }));

    await act(async () => {
      cockpit.resolve({ data: {} });
      scratchpad.resolve({ data: [] });
      await Promise.resolve();
    });

    expect(screen.getByText('inbox screen')).toBeTruthy();
    expect(screen.queryByText('home screen')).toBeNull();
  });

  it('falls back to the destination after the hold cap', async () => {
    vi.useFakeTimers();
    try {
      api.get.mockImplementation((url) => {
        if (url === '/feedback/reviewable') return Promise.resolve({ data: [] });
        if (url === '/user/notifications') {
          return Promise.resolve({ data: { notifications: [], unreadCount: 0 } });
        }
        return new Promise(() => {});
      });

      renderAt('/inbox');
      fireEvent.click(screen.getByRole('link', { name: 'Dashboard' }));
      expect(screen.getByText('inbox screen')).toBeTruthy();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1200);
      });

      expect(screen.getByText('home screen')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});
