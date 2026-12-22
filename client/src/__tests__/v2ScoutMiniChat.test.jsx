// @vitest-environment jsdom
//
// The bottom Scout button opens the dock mini-chat on every page, including
// the full Scout page. The page behind keeps its own chat.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { forwardRef } from 'react';

expect.extend(jestDomMatchers);
afterEach(cleanup);

const api = vi.hoisted(() => ({
  get: vi.fn(() => Promise.resolve({ data: { threads: [], suggestions: [] } })),
  post: vi.fn(() => Promise.resolve({ data: {} })),
  patch: vi.fn(() => Promise.resolve({ data: {} })),
  delete: vi.fn(() => Promise.resolve({ data: {} })),
}));

vi.mock('../utils/api.js', () => ({
  default: api,
  getApiErrorMessage: (err, fallback) => fallback,
}));
vi.mock('../components/latex/LatexEditor.jsx', () => ({
  default: forwardRef(({ value, label }, ref) => <textarea ref={ref} aria-label={label} value={value} readOnly />),
}));
vi.mock('../components/KatexRenderer.jsx', () => ({
  default: ({ latex }) => <span>{latex}</span>,
}));
vi.mock('../v2/shell/AccountMenu.jsx', () => ({
  default: () => <div data-testid="account" />,
}));
vi.mock('../utils/DemoContext.jsx', () => ({
  useDemo: () => ({ isDemo: false }),
  useOptionalDemo: () => ({ isDemo: false }),
}));
vi.mock('../components/GlobalChatDrawer.jsx', () => ({ default: () => null }));
vi.mock('../utils/AuthContext.jsx', () => {
  const auth = () => ({
    user: { id: 'u1', name: 'Ada', preferences: { scoutEnabled: true } },
    applyUserPatch: vi.fn(),
    logout: vi.fn(),
  });
  return { useAuth: () => auth(), useOptionalAuth: () => auth() };
});

import Shell from '../v2/shell/Shell.jsx';

const SCOUT_USER = {
  id: 'u1',
  name: 'Ada',
  preferences: { scoutEnabled: true },
  scoutEnabled: true,
  scoutWorkspaceEnabled: true,
  scoutRoleAllowed: true,
};

function LocationProbe() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <div data-testid="location">{`${location.pathname}${location.search}`}</div>
      <button type="button" onClick={() => navigate('/inventory')}>Go inventory</button>
    </>
  );
}

function renderShell(url = '/scout') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route element={<Shell user={SCOUT_USER} />}>
          <Route
            path="*"
            element={
              <>
                <div data-testid="page">Scout page body</div>
                <LocationProbe />
              </>
            }
          />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

const threadRow = {
  id: 't-1',
  title: 'Older chat',
  kind: 'chat',
  pinnedAt: null,
  archivedAt: null,
  lastMessageAt: new Date().toISOString(),
  summaryThroughTurn: 0,
  tokens: 0,
  hasSummary: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  api.get.mockResolvedValue({ data: { threads: [], suggestions: [] } });
  api.post.mockResolvedValue({ data: {} });
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
});

describe('Scout mini-chat from the bottom button', () => {
  it('opens the dock mini-chat on /scout without leaving or replacing the page', () => {
    renderShell('/scout?thread=page-thread');

    fireEvent.click(screen.getByRole('button', { name: 'Scout' }));

    const dock = document.querySelector('.v2-scout');
    expect(dock).not.toBeNull();
    expect(dock.getAttribute('role')).toBe('dialog');
    expect(dock.getAttribute('data-scout')).toBe('dock');
    expect(screen.getByTestId('location').textContent).toBe('/scout?thread=page-thread');
    expect(screen.getByTestId('page')).toHaveTextContent('Scout page body');

    fireEvent.click(screen.getByRole('button', { name: 'Scout' }));
    expect(document.querySelector('.v2-scout')).toBeNull();
  });

  it('starts a fresh mini-chat each time it opens from the bottom button', async () => {
    api.get.mockImplementation(async (url) => {
      if (url === '/ai/scout/threads') return { data: { threads: [threadRow] } };
      if (url === '/ai/scout/threads/t-1') {
        return { data: { thread: { ...threadRow, messages: [{ id: 'm-1', role: 'user', content: 'Old question' }] } } };
      }
      return { data: { threads: [], suggestions: [] } };
    });
    renderShell('/scout');
    await waitFor(() => expect(api.get).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Scout' }));
    expect(document.querySelector('.scout-start--dock')).not.toBeNull();
    expect(document.querySelector('.scout-start--dock .scout-hero')).not.toBeNull();
    expect(document.querySelector('.scout-dock-hero-area .scout-hero--dock + .scout-dock-hero-title')).not.toBeNull();
    expect(screen.getByText('What are we working on today?')).toBeInTheDocument();
    const openRecent = await screen.findByRole('button', { name: /^Older chat/ });
    fireEvent.click(openRecent);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Chat history: Older chat/ })).toBeInTheDocument()
    );
    expect(document.querySelector('.v2-fl-thread-open')).toHaveTextContent('Older chat');

    fireEvent.click(screen.getByRole('button', { name: 'Minimize Scout' }));
    expect(document.querySelector('.v2-scout')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Scout' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Chat history: New chat/ })).toBeInTheDocument()
    );
    expect(screen.getByTestId('location').textContent).toBe('/scout');
  });

  it('selects the thread pill instead of the Scout button when a thread opens from the bottom bar', async () => {
    window.localStorage.setItem('prose.scout.activeThread', 't-1');
    api.get.mockImplementation(async (url) => {
      if (url === '/ai/scout/threads') return { data: { threads: [threadRow] } };
      if (url === '/ai/scout/threads/t-1') {
        return { data: { thread: { ...threadRow, messages: [{ id: 'm-1', role: 'user', content: 'Old question' }] } } };
      }
      return { data: { threads: [], suggestions: [] } };
    });
    renderShell('/home');
    await waitFor(() => expect(document.querySelector('.v2-fl-thread-open')).toBeTruthy());

    const pill = document.querySelector('.v2-fl-thread-open');
    fireEvent.click(pill);
    await waitFor(() => expect(document.querySelector('.v2-scout')).not.toBeNull());

    expect(pill.closest('.v2-fl-thread')).toHaveClass('on');
    expect(screen.getByRole('button', { name: 'Scout' })).not.toHaveClass('on');
  });

  it('keeps the page chat pill while the mini-chat opens and resumes a minimized mini-chat', async () => {
    window.localStorage.setItem('prose.scout.activeThread', 'page-thread');
    api.get.mockImplementation(async (url) => {
      if (url === '/ai/scout/threads') {
        return {
          data: {
            threads: [
              { ...threadRow, id: 'page-thread', title: 'Page chat' },
              threadRow,
            ],
          },
        };
      }
      if (url === '/ai/scout/threads/t-1') {
        return {
          data: {
            thread: {
              ...threadRow,
              messages: [{ id: 'm-1', role: 'user', content: 'Old question' }],
            },
          },
        };
      }
      return { data: { threads: [], suggestions: [] } };
    });
    renderShell('/scout?thread=page-thread');
    const activePill = () => document.querySelector('.v2-fl-thread-open');
    const pillFor = (title) => Array.from(document.querySelectorAll('.v2-fl-thread'))
      .find((element) => element.querySelector('.v2-fl-thread-title')?.textContent === title);
    await waitFor(() => expect(activePill()).toHaveTextContent('Page chat'));

    fireEvent.click(screen.getByRole('button', { name: 'Scout' }));
    expect(document.querySelector('.v2-scout')).not.toBeNull();
    expect(activePill()).toHaveTextContent('Page chat');
    expect(screen.getByRole('button', { name: 'Scout' })).toHaveClass('on');
    expect(activePill().closest('.v2-fl-thread')).not.toHaveClass('on');

    fireEvent.click(await screen.findByRole('button', { name: /^Older chat/ }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Chat history: Older chat/ })).toBeInTheDocument()
    );
    expect(pillFor('Older chat')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Minimize Scout' }));
    expect(document.querySelector('.v2-scout')).toBeNull();
    await waitFor(() => expect(pillFor('Older chat')).toBeTruthy());

    fireEvent.click(pillFor('Older chat').querySelector('.v2-fl-thread-open'));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Chat history: Older chat/ })).toBeInTheDocument()
    );
    expect(screen.getByTestId('location').textContent).toBe('/scout?thread=page-thread');
    expect(pillFor('Older chat')).toHaveClass('on');
    expect(screen.getByRole('button', { name: 'Scout' })).not.toHaveClass('on');

    fireEvent.click(screen.getByRole('button', { name: 'Close Scout' }));
    expect(document.querySelector('.v2-scout')).toBeNull();
    await waitFor(() => expect(pillFor('Older chat')).toBeUndefined());
    expect(pillFor('Page chat')).toBeTruthy();
    expect(pillFor('Page chat')).not.toHaveClass('on');
  });

  it('opens bottom-bar history chats in the dock on /scout without changing the page URL', async () => {
    api.get.mockImplementation(async (url) => {
      if (url === '/ai/scout/threads') return { data: { threads: [threadRow] } };
      if (url === '/ai/scout/threads/t-1') {
        return { data: { thread: { ...threadRow, messages: [{ id: 'm-1', role: 'user', content: 'Old question' }] } } };
      }
      return { data: { threads: [], suggestions: [] } };
    });
    renderShell('/scout?thread=page-thread');

    fireEvent.click(screen.getByRole('button', { name: 'Scout history' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Older chat/ }));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Chat history: Older chat/ })).toBeInTheDocument()
    );
    expect(document.querySelector('.v2-scout')).not.toBeNull();
    expect(screen.getByTestId('location').textContent).toBe('/scout?thread=page-thread');
  });

  it('opens an empty saved chat in the dock instead of showing recent chats again', async () => {
    const emptyThread = { ...threadRow, id: 't-empty', title: 'Empty chat' };
    api.get.mockImplementation(async (url) => {
      if (url === '/ai/scout/threads') return { data: { threads: [emptyThread] } };
      if (url === '/ai/scout/threads/t-empty') {
        return { data: { thread: { ...emptyThread, messages: [] } } };
      }
      return { data: { threads: [], suggestions: [] } };
    });
    renderShell('/home');

    fireEvent.click(screen.getByRole('button', { name: 'Scout' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Empty chat/ }));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Chat history: Empty chat/ })).toBeInTheDocument()
    );
    expect(document.querySelector('.scout-dock-recent')).toBeNull();
    expect(await screen.findByText(/no saved messages yet/)).toBeInTheDocument();
  });

  it('keeps an open dock thread across route changes instead of resetting to New chat', async () => {
    let created = false;
    const createdThread = {
      ...threadRow,
      id: 't-new',
      title: 'Persistent mini chat',
      messages: [
        { id: 'm-1', role: 'user', content: 'Keep this question', trace: {} },
        { id: 'm-2', role: 'assistant', content: 'Kept reply.', trace: {} },
      ],
    };
    api.get.mockImplementation(async (url) => {
      if (url === '/ai/scout/threads') return { data: { threads: created ? [createdThread] : [] } };
      return { data: { threads: [], suggestions: [] } };
    });
    api.post.mockImplementation(async () => {
      created = true;
      return { data: { threadId: 't-new', thread: createdThread, reply: 'Kept reply.' } };
    });
    renderShell('/home');

    fireEvent.click(screen.getByRole('button', { name: 'Scout' }));
    const input = await screen.findByRole('textbox', { name: 'Ask Scout' });
    fireEvent.change(input, { target: { value: 'Keep this question' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(screen.getByText('Kept reply.')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Go inventory' }));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/inventory'));
    expect(screen.getByRole('button', { name: /Chat history: Persistent mini chat/ })).toBeInTheDocument();
    expect(screen.getByText('Keep this question')).toBeInTheDocument();
    expect(document.querySelector('.scout-start--dock')).toBeNull();
    expect(document.querySelector('.v2-fl-thread')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Minimize Scout' }));
    expect(document.querySelector('.v2-scout')).toBeNull();
    await waitFor(() => expect(document.querySelector('.v2-fl-thread-open')).toHaveTextContent('Persistent mini chat'));
    expect(document.querySelector('.v2-fl-thread')).not.toHaveClass('on');
  });

  it('adds a fresh mini-chat from the bottom Scout button to the bottom bar after its first turn', async () => {
    let created = false;
    const createdThread = {
      ...threadRow,
      id: 't-new',
      title: 'New mini chat',
      messages: [
        { id: 'm-1', role: 'user', content: 'Hello', trace: {} },
        { id: 'm-2', role: 'assistant', content: 'Hi there.', trace: {} },
      ],
    };
    api.get.mockImplementation(async (url) => {
      if (url === '/ai/scout/threads') return { data: { threads: created ? [createdThread] : [] } };
      return { data: { threads: [], suggestions: [] } };
    });
    let finishReply;
    api.post.mockImplementation(() => new Promise((resolve) => {
      finishReply = () => {
        created = true;
        resolve({ data: { threadId: 't-new', thread: createdThread, reply: 'Hi there.' } });
      };
    }));
    renderShell('/home');

    fireEvent.click(screen.getByRole('button', { name: 'Scout' }));
    const input = await screen.findByRole('textbox', { name: 'Ask Scout' });
    expect(screen.getByText('What are we working on today?')).toBeInTheDocument();
    fireEvent.change(input, { target: { value: 'Hello' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(document.querySelector('.scout-start--dock')).toBeNull());
    expect(screen.queryByText('What are we working on today?')).toBeNull();
    expect(screen.queryByText('Hi there.')).toBeNull();
    finishReply();
    await waitFor(() => expect(screen.getByText('Hi there.')).toBeInTheDocument());
    expect(screen.queryByText('What are we working on today?')).toBeNull();
    expect(document.querySelector('.v2-fl-thread')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close Scout' }));
    expect(document.querySelector('.v2-scout')).toBeNull();
    await waitFor(() =>
      expect(document.querySelector('.v2-fl-thread-open')).toHaveTextContent('New mini chat')
    );
    expect(document.querySelector('.v2-fl-thread')).not.toHaveClass('on');
  });

  it('keeps a new mini-chat in the popup until Minimize closes it', async () => {
    let created = false;
    const createdThread = {
      ...threadRow,
      id: 't-new',
      title: 'Parked mini chat',
      messages: [
        { id: 'm-1', role: 'user', content: 'Hello', trace: {} },
        { id: 'm-2', role: 'assistant', content: 'Hi there.', trace: {} },
      ],
    };
    api.get.mockImplementation(async (url) => {
      if (url === '/ai/scout/threads') return { data: { threads: created ? [createdThread] : [] } };
      return { data: { threads: [], suggestions: [] } };
    });
    api.post.mockImplementation(async () => {
      created = true;
      return { data: { threadId: 't-new', thread: createdThread, reply: 'Hi there.' } };
    });
    renderShell('/home');

    fireEvent.click(screen.getByRole('button', { name: 'Scout' }));
    const input = await screen.findByRole('textbox', { name: 'Ask Scout' });
    fireEvent.change(input, { target: { value: 'Hello' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(screen.getByText('Hi there.')).toBeInTheDocument());
    expect(document.querySelector('.v2-fl-thread')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Minimize Scout' }));
    expect(document.querySelector('.v2-scout')).toBeNull();
    await waitFor(() =>
      expect(document.querySelector('.v2-fl-thread-open')).toHaveTextContent('Parked mini chat')
    );
  });

  it('hides Minimize on a blank new chat and shows it once a thread is open', async () => {
    api.get.mockImplementation(async (url) => {
      if (url === '/ai/scout/threads') return { data: { threads: [threadRow] } };
      if (url === '/ai/scout/threads/t-1') {
        return { data: { thread: { ...threadRow, messages: [{ id: 'm-1', role: 'user', content: 'Old question' }] } } };
      }
      return { data: { threads: [], suggestions: [] } };
    });
    renderShell('/home');
    fireEvent.click(screen.getByRole('button', { name: 'Scout' }));
    expect(document.querySelector('.scout-start--dock')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Minimize Scout' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Close Scout' })).toBeInTheDocument();

    fireEvent.click(await screen.findByRole('button', { name: /^Older chat/ }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Minimize Scout' })).toBeInTheDocument()
    );
  });

  it('lists up to three bottom recent chats oldest to newest and dismisses one without refilling it', async () => {
    const rows = ['One chat', 'Two chat', 'Three chat', 'Four chat'].map((title, index) => ({
      ...threadRow,
      id: `t-${index + 1}`,
      title,
      lastMessageAt: new Date(Date.now() - index * 60000).toISOString(),
    }));
    api.get.mockImplementation(async (url) => {
      if (url === '/ai/scout/threads') return { data: { threads: rows } };
      const match = url.match(/^\/ai\/scout\/threads\/(t-\d+)$/);
      if (match) {
        const row = rows.find((item) => item.id === match[1]);
        return { data: { thread: { ...row, messages: [{ id: 'm-1', role: 'user', content: `${row.title} question`, trace: {} }] } } };
      }
      return { data: { threads: [], suggestions: [] } };
    });
    renderShell('/home');
    fireEvent.click(screen.getByRole('button', { name: 'Scout' }));

    for (const row of rows.slice(0, 3)) {
      if (row !== rows[0]) fireEvent.click(await screen.findByRole('button', { name: 'New chat' }));
      fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${row.title}`) }));
      await waitFor(() =>
        expect(screen.getByRole('button', { name: new RegExp(`Chat history: ${row.title}`) })).toBeInTheDocument()
      );
    }
    expect(Array.from(document.querySelectorAll('.v2-fl-thread')).map((node) => node.dataset.threadId))
      .toEqual(['t-1', 't-2', 't-3']);

    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Four chat/ }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Chat history: Four chat/ })).toBeInTheDocument()
    );
    expect(Array.from(document.querySelectorAll('.v2-fl-thread')).map((node) => node.dataset.threadId))
      .toEqual(['t-2', 't-3', 't-4']);

    const threeChip = Array.from(document.querySelectorAll('.v2-fl-thread'))
      .find((node) => node.dataset.threadId === 't-3');
    fireEvent.click(threeChip.querySelector('.v2-fl-thread-x'));
    expect(Array.from(document.querySelectorAll('.v2-fl-thread')).map((node) => node.dataset.threadId))
      .toEqual(['t-2', 't-4']);
    expect(api.delete).not.toHaveBeenCalled();
    const rowChildren = Array.from(document.querySelector('.v2-floaters').children);
    expect(rowChildren.map((node) => node.classList.contains('v2-fl-thread')
      ? node.querySelector('.v2-fl-thread-title').textContent
      : node.classList.contains('v2-fl--scout') ? 'Scout'
        : node.classList.contains('v2-fl-history') ? 'History' : 'Other'))
      .toEqual(['Two chat', 'Four chat', 'Scout', 'History']);
  });

  it('raises the dock orb when the recent list scrolls and lowers it again at the top', async () => {
    const rows = Array.from({ length: 5 }, (_, index) => ({
      ...threadRow,
      id: `t-${index + 1}`,
      title: `Recent ${index + 1}`,
      lastMessageAt: new Date(Date.now() - index * 60000).toISOString(),
    }));
    api.get.mockImplementation(async (url) => {
      if (url === '/ai/scout/threads') return { data: { threads: rows } };
      return { data: { threads: [], suggestions: [] } };
    });
    renderShell('/home');
    fireEvent.click(screen.getByRole('button', { name: 'Scout' }));
    await screen.findByRole('button', { name: /^Recent 1/ });
    const start = document.querySelector('.scout-start--dock');
    const recent = document.querySelector('.scout-dock-recent');
    expect(start).not.toHaveClass('is-recent-scrolled');

    fireEvent.wheel(start, { deltaY: 120 });
    expect(start).toHaveClass('is-recent-scrolled');
    expect(start).toHaveAttribute('data-recent-scrolled', '1');

    fireEvent.wheel(start, { deltaY: -120 });
    expect(start).not.toHaveClass('is-recent-scrolled');

    Object.defineProperty(recent, 'scrollTop', { configurable: true, writable: true, value: 40 });
    fireEvent.scroll(recent);
    expect(start).toHaveClass('is-recent-scrolled');
  });

  it('opens the mini-chat from the phone New chat action on an open Scout chat', async () => {
    window.matchMedia = vi.fn().mockImplementation((query) => ({
      matches: query === '(max-width: 600px)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }));
    renderShell('/scout?thread=page-thread');

    const action = await screen.findByRole('button', { name: 'New chat' });
    fireEvent.click(action);

    const dock = document.querySelector('.v2-scout');
    expect(dock).not.toBeNull();
    expect(dock.getAttribute('data-scout')).toBe('dock');
    expect(screen.getByTestId('location').textContent).toBe('/scout?thread=page-thread');
  });
});
