// @vitest-environment jsdom
// The inbox toolbar used to rebuild the queue on the server: unread, category
// and the archive toggle each changed the request. At scale that is one query
// per click. This pins the contract: one page of both shelves, filtered here.
// Vitest compiles this test with the classic JSX runtime.
// eslint-disable-next-line no-unused-vars, unused-imports/no-unused-imports
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
  peek: vi.fn(),
}));

vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { id: 'u1', name: 'Reviewer' } }),
}));
vi.mock('../utils/DemoContext.jsx', () => ({
  useOptionalDemo: () => ({ isDemo: false }),
  useDemo: () => ({ isDemo: false }),
}));

import Inbox from '../v2/pages/Inbox.jsx';

const feed = [
  {
    id: 'n1',
    title: 'Unread active',
    type: 'feedback',
    category: 'Reviews',
    createdAt: '2026-11-11T10:00:00Z',
    isRead: false,
    problem: { displayId: 'I-0001' },
  },
  {
    id: 'n2',
    title: 'Read active',
    type: 'comment',
    category: 'Comments',
    createdAt: '2026-11-10T10:00:00Z',
    isRead: true,
    problem: { displayId: 'I-0002' },
  },
  {
    id: 'n3',
    title: 'Archived unread',
    type: 'exam',
    category: 'Exams',
    createdAt: '2026-11-09T10:00:00Z',
    isRead: false,
    archivedAt: '2026-11-10T10:00:00Z',
    problem: { displayId: 'I-0003' },
  },
];

const memoryStorage = () => {
  const values = new Map();
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(String(key), String(value)),
    removeItem: (key) => values.delete(key),
    clear: () => values.clear(),
  };
};

const inboxRequests = () =>
  api.get.mock.calls.filter(([url]) => url === '/user/notifications').length;

beforeEach(() => {
  vi.clearAllMocks();
  if (!window.localStorage) window.localStorage = memoryStorage();
  if (!window.sessionStorage) window.sessionStorage = memoryStorage();
  window.localStorage.clear();
  api.peek.mockReturnValue(null);
  api.get.mockImplementation((url) => {
    if (url === '/user/notifications') {
      return Promise.resolve({
        data: {
          notifications: feed,
          activeCount: 2,
          unreadCount: 1,
          archiveCount: 1,
          scopeTotal: 3,
          categoryCounts: { Reviews: 1, Comments: 1, Exams: 1 },
          hasMore: false,
        },
      });
    }
    return Promise.resolve({ data: [] });
  });
  api.patch.mockResolvedValue({ data: {} });
  api.post.mockResolvedValue({ data: { ok: true } });
});

afterEach(cleanup);

describe('inbox filters', () => {
  it('narrows the loaded page instead of asking the server again', async () => {
    render(
      <MemoryRouter initialEntries={['/inbox']}>
        <Inbox />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Unread active')).toBeTruthy();
    expect(screen.getByText('Read active')).toBeTruthy();

    // One page of both shelves, with no filter baked into the request.
    expect(inboxRequests()).toBe(1);
    const params = api.get.mock.calls.find(([url]) => url === '/user/notifications')[1].params;
    expect(params).toMatchObject({ state: 'all' });
    expect(params.unread).toBeUndefined();
    expect(params.category).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: 'Show unread only' }));
    await waitFor(() => expect(screen.queryByText('Read active')).toBeNull());
    expect(screen.getByText('Unread active')).toBeTruthy();
    expect(inboxRequests()).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: 'Inbox options' }));
    fireEvent.click(await screen.findByRole('switch', { name: 'Show archived' }));
    expect(await screen.findByText('Archived unread')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Unread active')).toBeNull());
    expect(inboxRequests()).toBe(1);
  });

  it('exposes Done as a visible shelf that still reads from the same page', async () => {
    render(
      <MemoryRouter initialEntries={['/inbox']}>
        <Inbox />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Unread active')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Done,/ }));

    expect(await screen.findByText('Archived unread')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Unread active')).toBeNull());
    expect(inboxRequests()).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: /^Inbox,/ }));
    expect(await screen.findByText('Unread active')).toBeTruthy();
    expect(screen.queryByText('Archived unread')).toBeNull();
  });

  it('warns before Mark done and offers Undo', async () => {
    render(
      <MemoryRouter initialEntries={['/inbox']}>
        <Inbox />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByText('Read active'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark done' }));

    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/leaves Inbox and moves to Done/i)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(api.post).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Mark done' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Mark done' }));

    expect(await screen.findByText(/moved to Done/i)).toBeTruthy();
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/user/notifications/bulk', {
        ids: ['n2'],
        action: 'archive',
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/user/notifications/bulk', {
        ids: ['n2'],
        action: 'restore',
      }),
    );
    await waitFor(() => expect(screen.queryByText(/moved to Done/i)).toBeNull());
  });

  it('paints the first page from the GET cache before the request settles', async () => {
    api.peek.mockReturnValue({
      data: {
        notifications: feed,
        activeCount: 2,
        unreadCount: 1,
        archiveCount: 1,
        scopeTotal: 3,
        categoryCounts: { Reviews: 1, Comments: 1, Exams: 1 },
        hasMore: false,
      },
    });
    api.get.mockImplementation(() => new Promise(() => {}));

    render(
      <MemoryRouter initialEntries={['/inbox']}>
        <Inbox />
      </MemoryRouter>,
    );

    expect(screen.getByText('Unread active')).toBeTruthy();
    expect(screen.getByText('Read active')).toBeTruthy();
    expect(document.querySelector('.v2-inbox-row')).not.toBeNull();
  });
});
