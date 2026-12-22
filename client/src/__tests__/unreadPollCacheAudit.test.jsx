// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({
  get: vi.fn(() => Promise.resolve({ data: { unreadCount: 2 } })),
}));

vi.mock('../utils/api.js', () => ({ default: api }));

import { useUnreadPoll } from '../utils/unreadCount.js';

function PollProbe() {
  useUnreadPoll('u1');
  return null;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('unread notification poll cache', () => {
  it('asks the API layer not to cache the live unread count', async () => {
    render(<PollProbe />);
    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith('/user/notifications?inbox=true&limit=1', {
        cache: false,
      }),
    );
  });
});
