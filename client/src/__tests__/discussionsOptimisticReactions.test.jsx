// @vitest-environment jsdom
// Vitest compiles this test with the classic JSX runtime.
// eslint-disable-next-line no-unused-vars, unused-imports/no-unused-imports
import React from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import Discussions, {
  getReactionMenuPlacement,
  reactionTooltip,
} from '../v2/pages/Discussions.jsx';
import api from '../utils/api.js';

expect.extend(jestDomMatchers);
afterEach(cleanup);

// Mock api
vi.mock('../utils/api.js', () => {
  const mockCache = {
    '/discussions/summary': {
      data: {
        paid: true,
        boards: [{ slug: 'pw-general', name: 'pw-general' }],
        members: [{ id: 'u1', name: 'Muztaba Syed' }],
      },
    },
    '/discussions/conversations': {
      data: [
        {
          id: 'conv-1',
          title: 'Muztaba Syed',
          members: [
            { id: 'u1', name: 'Muztaba Syed' },
            { id: 'me', name: 'Arpit Uppal' },
          ],
          messages: [
            {
              id: 'm1',
              senderId: 'u1',
              sender: { id: 'u1', name: 'Muztaba Syed' },
              body: 'yoooo',
              createdAt: '2026-11-21T18:00:00Z',
              reactions: [],
            },
          ],
        },
      ],
    },
  };

  return {
    default: {
      get: vi.fn().mockImplementation((url) => {
        if (mockCache[url]) return Promise.resolve(mockCache[url]);
        if (url === '/discussions/posts') return Promise.resolve({ data: [] });
        return Promise.resolve({ data: {} });
      }),
      peek: vi.fn().mockImplementation((url) => mockCache[url] || null),
      post: vi.fn().mockResolvedValue({ data: { id: 'saved-1' } }),
      patch: vi.fn().mockResolvedValue({ data: { id: 'patched-1' } }),
      delete: vi.fn().mockResolvedValue({ data: { ok: true } }),
    },
  };
});

vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({
    user: { id: 'me', name: 'Arpit Uppal', initials: 'AU', isAdmin: true },
  }),
}));

vi.mock('../utils/DemoContext.jsx', () => ({
  useOptionalDemo: () => ({ isDemo: false }),
}));

describe('reaction menu placement', () => {
  it('opens below and shifts left when the message list has no room above', () => {
    const placement = getReactionMenuPlacement(
      { top: 395, bottom: 427, left: 705 },
      { top: 173, bottom: 996, left: 625, right: 956 }
    );
    expect(placement.openBelow).toBe(true);
    expect(placement.offsetLeft).toBe(-15);
    expect(placement.maxHeight).toBe(320);
  });

  it('keeps an upward tray when there is room above', () => {
    const placement = getReactionMenuPlacement(
      { top: 700, bottom: 732, left: 700 },
      { top: 173, bottom: 996, left: 625, right: 996 }
    );
    expect(placement.openBelow).toBe(false);
    expect(placement.offsetLeft).toBe(0);
    expect(placement.maxHeight).toBe(320);
  });
});

describe('Discussions Optimistic Parity and Caching', () => {
  it('instantly pre-hydrates direct messages from api.peek without blank screen', () => {
    render(
      <MemoryRouter initialEntries={['/discussions/dm/conv-1']}>
        <Routes>
          <Route path="/discussions/dm/:conversationId" element={<Discussions />} />
        </Routes>
      </MemoryRouter>
    );

    // Initial render synchronously paints conversation title from cache
    expect(screen.getAllByText('Muztaba Syed').length).toBeGreaterThan(0);
    expect(screen.getAllByText('yoooo').length).toBeGreaterThan(0);
  });

  it('optimistically toggles reactions on direct messages', async () => {
    render(
      <MemoryRouter initialEntries={['/discussions/dm/conv-1']}>
        <Routes>
          <Route path="/discussions/dm/:conversationId" element={<Discussions />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findAllByText('yoooo');
    const reactBtn = screen.getAllByTitle('React 👍')[0];
    expect(reactBtn).toBeInTheDocument();

    fireEvent.click(reactBtn);

    // Reaction is immediately displayed with count 1
    await waitFor(() => {
      expect(screen.getAllByText('👍').length).toBeGreaterThan(1);
      expect(screen.getByText('1')).toBeInTheDocument();
    });

    const pill = await screen.findByRole('button', { name: 'You reacted with 👍' });
    expect(pill).toHaveAttribute('title', 'You reacted with 👍');
  });

  it('rolls back a direct-message reaction when the save fails', async () => {
    render(
      <MemoryRouter initialEntries={['/discussions/dm/conv-1']}>
        <Routes>
          <Route path="/discussions/dm/:conversationId" element={<Discussions />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith('/discussions/conversations')
    );
    await screen.findAllByText('yoooo');
    api.post.mockClear();
    api.post.mockImplementation(() => Promise.reject(new Error('reaction failed')));
    fireEvent.click(screen.getAllByTitle('React 👍')[0]);
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/discussions/messages/m1/reactions', {
        reaction: '👍',
      })
    );
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'You reacted with 👍' })).toBeNull()
    );
    expect(await screen.findByText('Could not save that reaction.')).toBeInTheDocument();
  });

  it('names reactors in reaction tooltips', () => {
    const names = new Map([
      ['u1', 'Muztaba Syed'],
      ['u2', 'Chloe Park'],
    ]);

    expect(reactionTooltip({ reaction: '?', count: 1, userIds: ['u1'] }, names, 'me')).toBe(
      'Muztaba Syed reacted with ?'
    );
    expect(reactionTooltip({ reaction: '👍', count: 2, userIds: ['u1', 'me'] }, names, 'me')).toBe(
      'You and Muztaba Syed reacted with 👍'
    );
    expect(
      reactionTooltip({ reaction: '👍', count: 3, userIds: ['u1', 'u2'] }, names, 'me')
    ).toBe('Muztaba Syed and Chloe Park, and 1 other reacted with 👍');
    expect(reactionTooltip({ reaction: '👍', count: 2 }, names, 'me')).toBe(
      '2 people reacted with 👍'
    );
  });
});
