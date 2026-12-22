// @vitest-environment jsdom
// Vitest compiles this test with the classic JSX runtime.
// eslint-disable-next-line no-unused-vars, unused-imports/no-unused-imports
import React from 'react';
//
// WP-10 community surfaces: the leaderboard must read the API's configured
// points policy and per-category badges, the profile must render the viewer's
// real problems/history, discussions must render API posts and DM senders with
// unread state, and the Hall of Fame year menu must follow the data.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  put: vi.fn(),
  peek: vi.fn(),
}));
vi.mock('../utils/api.js', () => ({ default: api }));
const authState = vi.hoisted(() => ({
  user: {
    id: 'u1',
    name: 'WP10 Manager',
    initials: 'WM',
    solverElo: 1600,
    authorElo: 1700,
    membership: { permissions: { 'discussions.manageBoards': true } },
  },
}));
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({ user: authState.user }),
}));
vi.mock('../utils/DemoContext.jsx', () => ({ useOptionalDemo: () => ({ isDemo: false }) }));
vi.mock('../components/KatexRenderer.jsx', () => ({
  default: ({ latex }) => <span>{latex}</span>,
}));

import Leaderboard from '../v2/pages/Leaderboard.jsx';
import Profile from '../v2/pages/Profile.jsx';
import Discussions, { canManageDiscussionBoards } from '../v2/pages/Discussions.jsx';
import Archive from '../v2/pages/Archive.jsx';

const POLICY = {
  hallOfFame: 9,
  endorsed: 4,
  resolved: 3,
  idea: 2,
  needsReview: -1,
  reviewGiven: 0.25,
};

const leaderboard = {
  leaderboard: [
    {
      userId: 'u1',
      author: 'WP10 Manager',
      initials: 'WM',
      badges: { hallOfFame: 1, endorsed: 1, idea: 1, needsReview: 1, resolved: 1 },
      reviewsGiven: 2,
      score: 17.5,
    },
    {
      userId: 'u2',
      author: 'WP10 Reviewer',
      initials: 'WR',
      badges: { hallOfFame: 0, endorsed: 0, idea: 0, needsReview: 1, resolved: 1 },
      reviewsGiven: 1,
      score: 2.25,
    },
  ],
  managementPolicy: { leaderboardPoints: POLICY },
};

const profile = {
  id: 'u1',
  firstName: 'WP10',
  lastName: 'Manager',
  initials: 'WM',
  solverElo: 1600,
  authorElo: 1700,
  createdAt: '2025-01-15T00:00:00Z',
  eloHistory: [
    { at: '2026-01-15', rating: 1500 },
    { at: '2026-06-15', rating: 1560 },
    { at: '2026-10-15', rating: 1590 },
  ],
  problems: [
    {
      id: 'p1',
      displayId: 'WP10-HOF-1',
      latex: 'Let $a+b=13$ and $3a+2b=31$.',
      stage: 'Published',
      eloRating: 1725,
      createdAt: '2026-10-20T09:00:00Z',
    },
    {
      id: 'p2',
      displayId: 'WP10-ARCH-1',
      latex: 'A retired problem.',
      stage: 'Archived',
      eloRating: 1500,
      createdAt: '2026-10-01T09:00:00Z',
    },
  ],
};

const userStats = {
  totalProblems: 5,
  reviewsGiven: 2,
  score: 17.5,
  rank: 1,
  total: 1,
  badges: { hallOfFame: 1, endorsed: 1, idea: 1, needsReview: 1, resolved: 1 },
};

const discussion = {
  posts: [
    {
      id: 'post1',
      title: 'WP10 wording thread',
      body: 'Opening the thread with $a+b$ and asking for the exact form. See @[I-0011] for the original, @[WP10 Reviewer] for the wording, and @[WP10 Invitational] for the set.',
      board: { name: 'PROSE/items', slug: 'items' },
      tags: ['wording'],
      mentions: [
        {
          id: 'mention-i11',
          token: 'I-0011',
          kind: 'problem',
          label: 'I-0011',
          problem: { id: 'p11', displayId: 'I-0011' },
        },
      ],
      author: { id: 'u1', firstName: 'WP10', lastName: 'Manager', initials: 'WM' },
      commentCount: 1,
      comments: [
        {
          id: 'c1',
          body: 'The answer line invites a decimal; make it a fraction.',
          author: { id: 'u2', firstName: 'WP10', lastName: 'Reviewer', initials: 'WR' },
          createdAt: '2026-11-06T11:00:00Z',
        },
      ],
      lastActivityAt: '2026-11-06T12:00:00Z',
      createdAt: '2026-11-06T10:00:00Z',
    },
  ],
  boards: [{ slug: 'items', name: 'PROSE/items' }],
  conversations: [
    {
      id: 'dm1',
      title: null,
      members: [
        { id: 'u1', name: 'WP10 Manager' },
        { id: 'u2', name: 'WP10 Reviewer' },
      ],
      unread: 2,
      lastMessageAt: '2026-11-06T12:00:00Z',
      messages: [
        {
          id: 'm1',
          body: 'Second unread message with $x^2$.',
          sender: { id: 'u2', firstName: 'WP10', lastName: 'Reviewer', initials: 'WR' },
          createdAt: '2026-11-06T12:00:00Z',
        },
      ],
    },
    {
      id: 'pc1',
      title: 'Round 3 writers',
      isGroup: true,
      members: [
        { id: 'u1', name: 'WP10 Manager' },
        { id: 'u2', name: 'WP10 Reviewer' },
        { id: 'u3', name: 'WP10 Author' },
      ],
      unread: 0,
      lastMessageAt: '2026-11-06T11:00:00Z',
      messages: [],
    },
  ],
};

const placement = {
  id: 'pl1',
  roundName: 'Team',
  slotLabel: 'Team P3',
  publishedAt: '2026-10-20T09:00:00Z',
  test: { name: 'WP10 Invitational' },
  problem: {
    id: 'p1',
    displayId: 'WP10-HOF-1',
    latex: 'Let $a+b=13$ and $3a+2b=31$.',
    eloRating: 1725,
    author: { firstName: 'WP10', lastName: 'Manager' },
  },
};

const responses = {
  '/stats/leaderboard': leaderboard,
  '/user/profile': profile,
  '/stats/user/u1': userStats,
  '/feedback/my-feedback': [],
  '/discussions/summary': { boards: discussion.boards },
  '/discussions/posts': discussion.posts,
  '/discussions/conversations': discussion.conversations,
  '/problems/hall-of-fame': [placement],
  '/problems?stage=Archived': [],
  '/discussions/posts?archive=true': [
    {
      id: 'old1',
      title: 'Retired wording thread',
      lastActivityAt: '2026-04-02T10:00:00Z',
      createdAt: '2026-04-01T10:00:00Z',
    },
  ],
  '/problems/I-0011': {
    id: 'p11',
    displayId: 'I-0011',
    latex: 'Elapsed $2026$ seconds, modulo $7$.',
    answer: '5',
    solution: 'Reduce 2026 modulo 7.',
    stage: 'Draft',
    eloRating: 1725,
    author: { id: 'u2', name: 'WP10 Reviewer' },
  },
  '/exams': [{ id: 'e1', name: 'WP10 Invitational' }],
};

const renderAt = (path, element) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={path} element={element} />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  vi.clearAllMocks();
  authState.user = {
    id: 'u1',
    name: 'WP10 Manager',
    initials: 'WM',
    solverElo: 1600,
    authorElo: 1700,
    membership: { permissions: { 'discussions.manageBoards': true } },
  };
  api.peek.mockReturnValue(null);
  api.get.mockImplementation((url) => {
    if (url.startsWith('/problems?search=')) {
      return Promise.resolve({ data: [{ id: 'p11', displayId: 'I-0011', latex: 'x' }] });
    }
    if (url.startsWith('/stats/leaderboard')) {
      return Promise.resolve({ data: leaderboard });
    }
    if (Object.prototype.hasOwnProperty.call(responses, url)) {
      return Promise.resolve({ data: responses[url] });
    }
    return Promise.resolve({ data: [] });
  });
});

afterEach(cleanup);

describe('WP-10 leaderboard', () => {
  it('paints a cached leaderboard without another API read', async () => {
    api.peek.mockReturnValue({ status: 200, data: leaderboard });
    renderAt('/leaderboard', <Leaderboard />);
    await waitFor(() =>
      expect(document.querySelector('.v2-lb-tbl .v2-lb-tr:not(.head)')).toBeTruthy()
    );
    expect(api.get).not.toHaveBeenCalled();
  });

  it('shows the loader instead of the empty state until the first response arrives', async () => {
    let resolveLeaderboard;
    api.get.mockImplementationOnce(
      () => new Promise((resolve) => { resolveLeaderboard = resolve; })
    );
    renderAt('/leaderboard', <Leaderboard />);

    expect(screen.queryByText('No leaderboard data yet.')).toBeNull();
    expect(screen.getByText('Loading leaderboard…')).toBeTruthy();

    resolveLeaderboard({ data: leaderboard });
    await waitFor(() =>
      expect(document.querySelector('.v2-lb-tbl .v2-lb-tr:not(.head)')).toBeTruthy()
    );
    expect(screen.queryByText('No leaderboard data yet.')).toBeNull();
  });

  it('renders API badges, review counts, score, and the configured policy', async () => {
    renderAt('/leaderboard', <Leaderboard />);
    await waitFor(() =>
      expect(document.querySelector('.v2-lb-tbl .v2-lb-tr:not(.head)')).toBeTruthy()
    );
    const row = document.querySelector('.v2-lb-tbl .v2-lb-tr:not(.head)');
    const cells = [...row.querySelectorAll('.v2-lb-num')].map((cell) =>
      cell.textContent.trim()
    );
    expect(cells).toEqual(['1', '1', '1', '1', '1', '2', '17.5']);
    expect(within(row).getByRole('link', { name: 'WP10 Manager' }).getAttribute('href')).toBe(
      '/users/u1'
    );
    fireEvent.click(screen.getByRole('button', { name: /Points explained/ }));
    expect(screen.getByText('+9')).toBeTruthy();
    expect(screen.getByText('-1')).toBeTruthy();
    expect(screen.getByText('+0.25')).toBeTruthy();
    expect(screen.queryByText('Maya Lin')).toBeNull();
  });
});

describe('WP-10 profile history', () => {
  it('renders the viewer-authored problems, real stats, and rating history', async () => {
    renderAt('/profile', <Profile />);
    await screen.findByText('WP10-HOF-1');
    const cards = [...document.querySelectorAll('.v2-prof-stat')].map((card) => [
      card.querySelector('span')?.textContent.trim(),
      card.querySelector('b')?.textContent.trim(),
    ]);
    expect(cards).toEqual([
      ['Points', '17.5'],
      ['Items', '2'],
      ['Reviews', '2'],
      ['Endorsed', '1'],
    ]);
    const meta = document.querySelector('.v2-prof-meta')?.textContent || '';
    expect(meta).toContain('2 items');
    expect(meta).toContain('2 reviews');
    expect(meta).toContain('Rank #1 of 1');
    const ids = () =>
      [...document.querySelectorAll('.v2-prof-row__id')].map((el) => el.textContent.trim());
    expect(ids()).toEqual(['WP10-HOF-1', 'WP10-ARCH-1']);
    fireEvent.change(screen.getByLabelText('Sort'), { target: { value: 'oldest' } });
    expect(ids()).toEqual(['WP10-ARCH-1', 'WP10-HOF-1']);
    fireEvent.change(screen.getByLabelText('Search submissions'), {
      target: { value: 'retired' },
    });
    expect(ids()).toEqual(['WP10-ARCH-1']);
    fireEvent.click(screen.getByRole('button', { name: 'Show growth graph' }));
    await waitFor(() =>
      expect(document.querySelector('.v2-prof-tip')?.textContent).toContain('1,590')
    );
    expect(screen.queryByText('AU-0014')).toBeNull();
  });
});

describe('WP-10 discussions', () => {
  const openWordingThread = async () => {
    await screen.findAllByText('WP10 wording thread');
    fireEvent.click(screen.getByRole('button', { name: /WP10 wording thread/ }));
    await screen.findByRole('heading', { name: 'WP10 wording thread' });
  };

  it('renders API posts, real senders, and DM unread state', async () => {
    renderAt('/discussions', <Discussions />);
    await screen.findAllByText('WP10 wording thread');
    expect(screen.getByRole('tab', { name: /Threads/ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: /Direct Messages/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Filter tags' }));
    expect(
      screen.getByRole('menuitemradio', { name: '#wording' }).getAttribute('aria-checked')
    ).toBe('false');
    fireEvent.click(screen.getByRole('menuitemradio', { name: '#wording' }));
    expect(screen.getByRole('button', { name: 'Filter tags (1 active)' })).toBeTruthy();
    expect(document.body.textContent).toContain('1 reply');
    expect(document.body.textContent).toContain('Opening the thread');
    await openWordingThread();
    expect(document.body.textContent).toContain('The answer line invites a decimal');
    const postAuthor = document.querySelector('.v2-disc-msg .v2-disc-mh a');
    expect(postAuthor?.getAttribute('href')).toBe('/users/u1');
    fireEvent.click(screen.getByRole('tab', { name: /Direct Messages/ }));
    const dm = [...document.querySelectorAll('.v2-disc-dmrow')].find((row) =>
      row.textContent.includes('WP10 Reviewer')
    );
    expect(dm?.querySelector('i')?.getAttribute('aria-label')).toBe('2 unread');
    expect(screen.queryByText('Two equations on the team round')).toBeNull();
  });

  it('opens a problem preview from an @ mention', async () => {
    renderAt('/discussions', <Discussions />);
    await openWordingThread();
    fireEvent.click(screen.getAllByRole('button', { name: 'Preview problem I-0011' })[0]);
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/problems/I-0011'));
    expect(await screen.findByRole('button', { name: 'Go to problem' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Review problem' })).toBeTruthy();
    expect(screen.getByText('1,725 Elo')).toBeTruthy();
    expect(screen.queryByLabelText('Keyboard shortcuts')).toBeNull();
  });

  it('shows canonical problem codes in the thread title and opens the preview', async () => {
    const posts = responses['/discussions/posts'];
    responses['/discussions/posts'] = [
      {
        ...posts[0],
        title: 'Answer check on @[I-0011]: elapsed vs remaining',
      },
    ];
    try {
      renderAt('/discussions', <Discussions />);
      const row = await screen.findByRole('button', { name: /Answer check on I-0011/ });
      expect(row.textContent).not.toContain('@[I-0011]');
      fireEvent.click(row);
      const heading = await waitFor(() => {
        const node = document.querySelector('h1.v2-disc-title');
        expect(node).toBeTruthy();
        return node;
      });
      expect(heading.textContent).toBe('Answer check on I-0011: elapsed vs remaining');
      fireEvent.click(
        within(heading).getByRole('button', { name: 'Preview problem I-0011' })
      );
      await waitFor(() => expect(api.get).toHaveBeenCalledWith('/problems/I-0011'));
      expect(await screen.findByRole('button', { name: 'Go to problem' })).toBeTruthy();
    } finally {
      responses['/discussions/posts'] = posts;
    }
  });

  it('opens a docked thread panel with a usable reply composer', async () => {
    renderAt('/discussions', <Discussions />);
    await openWordingThread();
    fireEvent.click(screen.getAllByTitle('Start thread')[0]);
    await waitFor(() => expect(document.querySelector('.v2-disc.has-thread-panel')).toBeTruthy());
    expect(document.querySelector('.v2-disc-thread-panel')).toBeTruthy();
    expect(screen.getByPlaceholderText('Reply in thread...')).toBeTruthy();
    expect(screen.queryByLabelText('Keyboard shortcuts')).toBeNull();
  });

  it('uses the real post id as parent for a side thread opened from the opening post', async () => {
    api.post.mockResolvedValueOnce({
      data: { id: 'c2', body: 'side reply', createdAt: '2026-11-06T12:05:00Z', parentId: null },
    });
    renderAt('/discussions', <Discussions />);
    await openWordingThread();
    fireEvent.click(screen.getAllByTitle('Start thread')[0]);
    const panel = await waitFor(() => {
      const node = document.querySelector('.v2-disc-thread-panel');
      expect(node).toBeTruthy();
      return node;
    });
    fireEvent.change(within(panel).getByLabelText('Message'), {
      target: { value: 'side reply' },
    });
    fireEvent.click(within(panel).getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/discussions/posts/post1/comments', {
        body: 'side reply',
        parentId: 'post1',
      })
    );
  });

  it('filters reactions and keeps the picker open for shift-click batches', async () => {
    renderAt('/discussions', <Discussions />);
    await openWordingThread();
    fireEvent.click(screen.getAllByLabelText('Add reaction')[0]);
    fireEvent.change(screen.getByLabelText('Search reactions'), { target: { value: 'rocket' } });
    const rocket = await screen.findByRole('menuitem', { name: 'React 🚀' });
    fireEvent.click(rocket, { shiftKey: true });
    await waitFor(() =>
      expect([...document.querySelectorAll('.v2-disc-rxbtn')].some((chip) => chip.textContent.includes('🚀'))).toBe(true)
    );
    expect(document.querySelector('.v2-disc-rxmenu.is-picker')).toBeTruthy();
  });

  it('edits the latest own message from an empty composer with ArrowUp', async () => {
    renderAt('/discussions', <Discussions />);
    await openWordingThread();
    const composer = screen.getByLabelText('Message');
    fireEvent.keyDown(composer, { key: 'ArrowUp' });
    expect(await screen.findByLabelText('Edit message text')).toBeTruthy();
    expect(screen.getByLabelText('Edit message text').value).toBe('Opening the thread with $a+b$ and asking for the exact form. See @[I-0011] for the original, @[WP10 Reviewer] for the wording, and @[WP10 Invitational] for the set.');
  });

  it('toggles the reply mention and cancels the reply with Escape', async () => {
    renderAt('/discussions', <Discussions />);
    await openWordingThread();
    fireEvent.click(screen.getAllByTitle('Reply')[0]);
    const mention = await screen.findByRole('button', { name: /Mention on/ });
    expect(mention.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(mention);
    expect(screen.getByRole('button', { name: /Mention off/ }).getAttribute('aria-pressed')).toBe('false');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(document.querySelector('.v2-disc-reply-banner')).toBeNull());
  });

  it('prompts to delete when an emptied edit is entered', async () => {
    renderAt('/discussions', <Discussions />);
    await openWordingThread();
    fireEvent.keyDown(screen.getByLabelText('Message'), { key: 'ArrowUp' });
    const edit = await screen.findByLabelText('Edit message text');
    fireEvent.change(edit, { target: { value: '' } });
    fireEvent.keyDown(edit, { key: 'Enter' });
    expect(await screen.findByText(/Delete this (message|thread)/)).toBeTruthy();
  });

  it('persists a pin through the pin endpoint and keeps the optimistic state', async () => {
    api.post.mockResolvedValueOnce({ data: { id: 'p1', isPinned: true } });
    renderAt('/discussions', <Discussions />);
    await openWordingThread();
    fireEvent.click(screen.getAllByTitle('Pin message')[0]);
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        expect.stringMatching(/^\/discussions\/(posts|comments|messages)\/.+\/pin$/)
      )
    );
    expect(await screen.findByText('Message pinned')).toBeTruthy();
    expect(screen.getAllByTitle('Unpin message').length).toBeGreaterThan(0);
  });

  it('offers Copy Text without Copy Message Link and confirms the copy', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    renderAt('/discussions', <Discussions />);
    await openWordingThread();
    fireEvent.contextMenu(document.querySelector('.v2-disc-msg'));
    expect(screen.queryByText('Copy Message Link')).toBeNull();
    fireEvent.click(screen.getByText('Copy Text'));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(await screen.findByText('Copied to clipboard')).toBeTruthy();
  });

  it('suggests people and problems after @ in a message', async () => {
    renderAt('/discussions', <Discussions />);
    await openWordingThread();
    const reply = screen.getByLabelText('Message');
    fireEvent.change(reply, { target: { value: '@' } });
    fireEvent.click(await screen.findByRole('option', { name: /WP10 Reviewer/ }));
    expect(reply.value).toBe('@[WP10 Reviewer] ');
    fireEvent.change(reply, { target: { value: `${reply.value}@I-0` } });
    fireEvent.click(await screen.findByRole('option', { name: /I-0011/ }));
    expect(reply.value).toContain('@[I-0011] ');
  });

  it('offers topics and exam projects in the same @ menu', async () => {
    renderAt('/discussions', <Discussions />);
    await openWordingThread();
    const reply = screen.getByLabelText('Message');
    fireEvent.change(reply, { target: { value: '@' } });

    expect(await screen.findByRole('option', { name: /#wording/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: /WP10 Invitational/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('option', { name: /WP10 Invitational/ }));
    expect(reply.value).toBe('@[WP10 Invitational] ');
  });

  it('renders person and exam mentions as links instead of problem chips', async () => {
    renderAt('/discussions', <Discussions />);
    await openWordingThread();
    expect(screen.getByRole('link', { name: '@WP10 Reviewer' }).getAttribute('href')).toBe(
      '/users/u2'
    );
    expect(screen.getByRole('link', { name: '@WP10 Invitational' }).getAttribute('href')).toBe(
      '/exams/e1'
    );
  });

  it('keeps edit and delete controls on a reply after it is sent', async () => {
    api.post.mockResolvedValueOnce({
      data: {
        id: 'c2',
        body: 'A new reply',
        createdAt: '2026-11-06T12:05:00Z',
        votes: { score: 1, mine: 1 },
        reactions: [],
      },
    });
    renderAt('/discussions', <Discussions />);
    await openWordingThread();
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'A new reply' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => {
      const message = screen
        .getAllByText('A new reply')
        .find((node) => node.closest('.v2-disc-msg'));
      const article = message.closest('.v2-disc-msg');
      expect(within(article).getByRole('button', { name: 'Edit message' })).toBeTruthy();
      expect(within(article).getByRole('button', { name: 'Delete message' })).toBeTruthy();
    });
  });

  it('uploads a PDF from the composer and posts it with the thread', async () => {
    api.post
      .mockResolvedValueOnce({
        data: {
          attachment: {
            key: 'discussions/org1/notes.pdf',
            name: 'notes.pdf',
            size: 4,
            kind: 'application/pdf',
          },
        },
      })
      .mockResolvedValueOnce({
        data: {
          id: 'post2',
          title: 'Notes for the round',
          body: 'Please read this.',
          author: { id: 'u1', name: 'WP10 Manager' },
          tags: [],
        },
      });
    renderAt('/discussions', <Discussions />);
    await screen.findAllByText('WP10 wording thread');
    fireEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'New discussion' }));
    fireEvent.change(screen.getByLabelText('New discussion title'), {
      target: { value: 'Notes for the round' },
    });
    fireEvent.change(screen.getByLabelText('Discussion body'), {
      target: { value: 'Please read this.' },
    });
    const fileInput = document.querySelector('input[type="file"][aria-label="Attach file"]');
    fireEvent.change(fileInput, {
      target: { files: [new File(['%PDF'], 'notes.pdf', { type: 'application/pdf' })] },
    });
    expect(await screen.findByText('notes.pdf')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Post discussion' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenNthCalledWith(1, '/discussions/attachments', expect.any(FormData))
    );
    await waitFor(() =>
      expect(api.post).toHaveBeenNthCalledWith(2, '/discussions/posts', {
        title: 'Notes for the round',
        body: 'Please read this.',
        attachment: {
          key: 'discussions/org1/notes.pdf',
          name: 'notes.pdf',
          size: 4,
          kind: 'application/pdf',
        },
        tags: [],
        boardSlug: undefined,
      })
    );
    api.patch.mockResolvedValue({ data: { ok: true } });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit message' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove file' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith('/discussions/posts/post2', {
        body: 'Please read this.',
        attachment: null,
      })
    );
  });

  it('reacts to a thread message', async () => {
    renderAt('/discussions', <Discussions />);
    await openWordingThread();
    fireEvent.click(screen.getAllByRole('button', { name: 'Add reaction' })[0]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'React 👍' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/discussions/posts/post1/reactions', {
        reaction: '👍',
      })
    );
  });

  it('lists archived threads and restores one', async () => {
    renderAt('/discussions', <Discussions />);
    await screen.findAllByText('WP10 wording thread');
    fireEvent.click(screen.getByRole('tab', { name: /Archived/ }));
    expect(await screen.findByText('Retired wording thread')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/discussions/posts/old1/unarchive')
    );
  });

  it('renders a full-width thread feed without the legacy channel rail', async () => {
    renderAt('/discussions', <Discussions />);
    await screen.findAllByText('WP10 wording thread');
    expect(document.querySelector('.v2-disc-side')).toBeNull();
    expect(document.querySelector('.v2-disc-feedview')).toBeTruthy();
    expect(document.querySelector('.v2-disc-trow .v2-disc-trow__title')?.textContent).toContain(
      'WP10 wording thread'
    );
    expect(document.body.textContent).toContain('Opening the thread');
    expect(screen.getByRole('tab', { name: /Active/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Archived/ })).toBeTruthy();
  });

  it('starts a direct message from the plus menu in the dedicated DM tab', async () => {
    renderAt('/discussions', <Discussions />);
    await screen.findAllByText('WP10 wording thread');

    fireEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Direct message' }));
    expect(screen.getByRole('heading', { name: 'New message' })).toBeTruthy();
    
    // Member dropdown combobox: focus search input, select teammate option
    const searchInput = screen.getByLabelText('Search teammates');
    fireEvent.focus(searchInput);
    const dropdown = await screen.findByRole('listbox');
    const option = within(dropdown).getByText('WP10 Reviewer').closest('.v2-disc-member-option');
    expect(option).toBeTruthy();
    fireEvent.click(option);

    expect(document.querySelector('.v2-disc-chip').textContent).toContain('WP10 Reviewer');
    fireEvent.change(screen.getByLabelText('Group first message'), {
      target: { value: 'Can you take a look?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        '/discussions/conversations',
        expect.objectContaining({ body: 'Can you take a look?', memberIds: ['u2'] })
      )
    );
  });

  it('offers only New discussion and Direct message in the create menu', async () => {
    renderAt('/discussions', <Discussions />);
    await screen.findAllByText('WP10 wording thread');

    fireEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    expect(screen.getByRole('menuitem', { name: 'New discussion' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Direct message' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: /Create Channel/ })).toBeNull();
  });

  it('keeps Manage discussion boards permission checks for announcement threads', () => {
    expect(canManageDiscussionBoards({ membership: { role: 'admin', permissions: {} } })).toBe(
      false
    );
    expect(
      canManageDiscussionBoards({
        membership: { role: 'admin', permissions: { 'discussions.manageBoards': false } },
      })
    ).toBe(false);
    expect(
      canManageDiscussionBoards({
        membership: { role: 'prose_manager', permissions: {} },
      })
    ).toBe(true);
    expect(
      canManageDiscussionBoards({
        membership: { permissions: { 'discussions.manageBoards': true } },
      })
    ).toBe(true);
  });

  it('opens an archived thread from its row and shows the reopen banner', async () => {
    renderAt('/discussions', <Discussions />);
    await screen.findAllByText('WP10 wording thread');

    fireEvent.click(screen.getByRole('tab', { name: /Archived/ }));
    const row = await screen.findByRole('button', { name: /Retired wording thread/ });
    fireEvent.click(row);

    expect(await screen.findByRole('heading', { name: 'Retired wording thread' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(/Archived after 7 days of inactivity/);
  });

  const renderDm = () =>
    render(
      <MemoryRouter initialEntries={['/discussions/dm/dm1']}>
        <Routes>
          <Route path="/discussions/dm/:conversationId" element={<Discussions />} />
        </Routes>
      </MemoryRouter>
    );

  const dmGet = (messages) => (url) => {
    if (url === '/discussions/conversations')
      return Promise.resolve({ data: [{ ...discussion.conversations[0], messages }] });
    if (url === '/discussions/posts') return Promise.resolve({ data: discussion.posts });
    if (url === '/discussions/summary')
      return Promise.resolve({ data: { boards: discussion.boards } });
    return Promise.resolve({ data: [] });
  };

  it('lets a manager delete but not edit someone else\'s reply', async () => {
    authState.user = { ...authState.user, role: 'prose_manager' };
    renderAt('/discussions', <Discussions />);
    await openWordingThread();

    const body = await screen.findByText('The answer line invites a decimal; make it a fraction.');
    const article = body.closest('.v2-disc-msg');
    expect(within(article).queryByRole('button', { name: 'Edit message' })).toBeNull();
    expect(within(article).getByRole('button', { name: 'Delete message' })).toBeTruthy();

    fireEvent.contextMenu(article);
    expect(screen.queryByText('Edit Message')).toBeNull();
    expect(screen.getByText('Delete Message')).toBeTruthy();
  });

  it('keeps edit and delete on your own direct message', async () => {
    const dm = discussion.conversations[0];
    api.get.mockImplementation(
      dmGet([
        ...dm.messages,
        {
          id: 'm2',
          body: 'My own note.',
          sender: { id: 'u1', firstName: 'WP10', lastName: 'Manager', initials: 'WM' },
          createdAt: '2026-11-06T12:05:00Z',
        },
      ])
    );
    renderDm();

    expect(await screen.findByRole('button', { name: 'Edit message' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete message' })).toBeTruthy();
    expect(screen.getAllByLabelText('Attach file').length).toBeGreaterThan(0);
  });

  it('uploads a document in a direct message', async () => {
    const dm = discussion.conversations[0];
    api.get.mockImplementation(dmGet(dm.messages));
    api.post
      .mockResolvedValueOnce({ data: { ok: true } })
      .mockResolvedValueOnce({
        data: {
          attachment: {
            key: 'discussions/org1/brief.pdf',
            name: 'brief.pdf',
            size: 5,
            kind: 'application/pdf',
          },
        },
      })
      .mockResolvedValueOnce({
        data: {
          id: 'm3',
          body: '',
          attachment: {
            key: 'discussions/org1/brief.pdf',
            name: 'brief.pdf',
            size: 5,
            kind: 'application/pdf',
          },
          sender: { id: 'u1', firstName: 'WP10', lastName: 'Manager', initials: 'WM' },
          createdAt: '2026-11-06T12:06:00Z',
        },
      });
    renderDm();
    await screen.findByLabelText('Message');
    const fileInput = document.querySelector('input[type="file"][aria-label="Attach file"]');
    fireEvent.change(fileInput, {
      target: { files: [new File(['%PDF'], 'brief.pdf', { type: 'application/pdf' })] },
    });
    expect(await screen.findByText('brief.pdf')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenNthCalledWith(3, '/discussions/conversations/dm1/messages', {
        body: '',
        attachment: {
          key: 'discussions/org1/brief.pdf',
          name: 'brief.pdf',
          size: 5,
          kind: 'application/pdf',
        },
      })
    );
  });

  it('shows a stored attachment when a direct message reloads', async () => {
    const dm = discussion.conversations[0];
    api.get.mockImplementation(
      dmGet([
        {
          ...dm.messages[0],
          attachment: {
            key: 'discussions/org1/brief.pdf',
            name: 'brief.pdf',
            size: 5,
            kind: 'application/pdf',
          },
        },
      ])
    );
    renderDm();
    expect(await screen.findByText('brief.pdf')).toBeTruthy();
  });

  it('closes the conversation menu on an outside click and Escape', async () => {
    api.get.mockImplementation(dmGet(discussion.conversations[0].messages));
    renderDm();

    fireEvent.click(await screen.findByRole('button', { name: 'Conversation options' }));
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Conversation options' }));
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('opens the dedicated two-pane Direct Messages tab with group chats and unread state', async () => {
    renderAt('/discussions', <Discussions />);
    await screen.findAllByText('WP10 wording thread');
    expect(screen.queryByText('New discussion')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /Direct Messages/ }));
    expect(document.querySelector('.v2-disc-dmview')).toBeTruthy();
    expect(document.querySelector('.v2-disc-dmlist')).toBeTruthy();
    expect(document.querySelector('.v2-disc-dmchat')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Direct Messages' })).toBeTruthy();
    const groupRow = screen.getByRole('link', { name: /Round 3 writers/ });
    expect(groupRow.textContent).toContain('Group');
    const dmRow = [...document.querySelectorAll('.v2-disc-dmrow')].find((row) =>
      row.textContent.includes('WP10 Reviewer')
    );
    expect(dmRow?.querySelector('i')?.getAttribute('aria-label')).toBe('2 unread');
    expect(screen.getByRole('tab', { name: /Direct Messages/ }).getAttribute('aria-selected')).toBe(
      'true'
    );
    expect(document.body.textContent).not.toContain('for math');

    fireEvent.click(screen.getByRole('button', { name: 'New direct message' }));
    expect(screen.getByRole('heading', { name: 'New message' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    expect(screen.getByRole('menuitem', { name: /New discussion/ })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: /Create Channel/ })).toBeNull();
  });

  it('leaves the new discussion composer on Cancel or Escape', async () => {
    renderAt('/discussions', <Discussions />);
    await screen.findAllByText('WP10 wording thread');

    fireEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'New discussion' }));
    expect(screen.getByRole('heading', { name: 'New discussion' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('heading', { name: 'New discussion' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'New discussion' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('heading', { name: 'New discussion' })).toBeNull();
  });

  it('keeps each message avatar beside the body so the copy spans the thread', async () => {
    renderAt('/discussions', <Discussions />);
    await openWordingThread();
    const messages = [...document.querySelectorAll('.v2-disc-msg')];
    expect(messages.length).toBeGreaterThan(0);
    for (const message of messages) {
      // The row is a 28px avatar column plus a wide body column. Without the
      // avatar the grid places the body in the 28px column and wraps it
      // character by character, so this structure is the layout contract.
      expect(message.firstElementChild.className).toContain('av');
      expect(message.firstElementChild.textContent.trim()).not.toBe('');
      const body = message.querySelector('.v2-disc-msgmain');
      expect(body).toBeTruthy();
      expect(body.querySelector('.v2-disc-copy')).toBeTruthy();
      expect(body.querySelector('.av')).toBeNull();
    }
  });
});

describe('WP-10 Hall of Fame', () => {
  it('follows the data year and renders the official placement', async () => {
    renderAt('/archive/hall-of-fame', <Archive />);
    await screen.findByText('WP10-HOF-1');
    fireEvent.click(screen.getByRole('button', { name: 'Filter archive' }));
    expect(screen.getByLabelText('Year').value).toBe('2026');
    expect(screen.getAllByText('Team · Team P3').length).toBeGreaterThan(0);
    expect(screen.getByText('1,725')).toBeTruthy();
    expect(screen.queryByText('Riverside Open 2025 · Team P9')).toBeNull();
  });
});

describe('WP-10 archive columns', () => {
  it('filters by archive tag and never prints a status as a reason', async () => {
    const fallback = api.get.getMockImplementation();
    api.get.mockImplementation((url) => {
      if (url === '/problems?stage=Archived') {
        return Promise.resolve({
          data: [
            {
              id: 'archived-tag-1',
              displayId: 'ARCH-TAG-1',
              latex: 'A saved warm-up problem.',
              archiveReason: 'Kept for practice material.',
              archiveStatus: 'Saved for later',
              author: { firstName: 'WP10', lastName: 'Manager' },
              archivedAt: '2026-10-01T09:00:00Z',
            },
            {
              id: 'archived-tag-2',
              displayId: 'ARCH-TAG-2',
              latex: 'A problem without a recorded reason.',
              archiveStatus: 'Active',
              author: { firstName: 'WP10', lastName: 'Manager' },
              archivedAt: '2026-10-02T09:00:00Z',
            },
          ],
        });
      }
      return fallback(url);
    });

    renderAt('/archive', <Archive />);
    await screen.findByText('Kept for practice material.');
    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.queryByText('Active')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Filter archive' }));
    fireEvent.change(screen.getByLabelText('Reason'), {
      target: { value: 'Saved for later' },
    });
    await waitFor(() => expect(screen.queryByText('ARCH-TAG-2')).toBeNull());
    expect(screen.getByText('ARCH-TAG-1')).toBeTruthy();
  });

  it('makes Restore an icon that asks before it changes the archive', async () => {
    const fallback = api.get.getMockImplementation();
    api.get.mockImplementation((url) => {
      if (url === '/problems?stage=Archived') {
        return Promise.resolve({
          data: [
            {
              id: 'arch-restore',
              displayId: 'ARCH-R',
              latex: 'Restore this archived problem.',
              archiveReason: 'Retired',
              author: { firstName: 'WP10', lastName: 'Manager' },
              archivedAt: '2026-10-01T09:00:00Z',
            },
          ],
        });
      }
      return fallback(url);
    });
    api.put.mockResolvedValue({ data: { success: true } });

    renderAt('/archive', <Archive />);
    await screen.findByText('Restore this archived problem.');

    const restoreBtn = screen.getByRole('button', { name: 'Restore ARCH-R' });
    expect(restoreBtn.textContent).toBe('');
    expect(restoreBtn.querySelector('svg')).toBeTruthy();

    fireEvent.click(restoreBtn);
    expect(api.put).not.toHaveBeenCalled();

    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Restore ARCH-R?');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore problem' }));

    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/problems/arch-restore/unarchive')
    );
    await waitFor(() =>
      expect(screen.queryByText('Restore this archived problem.')).toBeNull()
    );
  });

  it('keeps the full reason available and resizes the reason column', async () => {
    const reason = 'A long archive reason that does not fit in the original column.';
    const fallback = api.get.getMockImplementation();
    api.get.mockImplementation((url) => {
      if (url === '/problems?stage=Archived') {
        return Promise.resolve({
          data: [
            {
              id: 'archived-1',
              displayId: 'ARCH-1',
              latex: 'An archived problem.',
              archiveReason: reason,
              author: { firstName: 'WP10', lastName: 'Manager' },
              archivedAt: '2026-10-01T09:00:00Z',
            },
          ],
        });
      }
      return fallback(url);
    });

    renderAt('/archive', <Archive />);
    const reasonCell = await screen.findByText(reason);
    expect(reasonCell.getAttribute('title')).toBe(reason);

    const grip = screen.getByRole('separator', { name: 'Resize Reason column' });
    expect(grip.getAttribute('aria-valuenow')).toBe('300');
    fireEvent.keyDown(grip, { key: 'ArrowRight' });
    expect(grip.getAttribute('aria-valuenow')).toBe('316');
  });
});
