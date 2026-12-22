// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { forwardRef } from 'react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';

expect.extend(jestDomMatchers);

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
  streamPost: vi.fn(),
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

import Dock from '../v2/scout/Dock.jsx';
import ScoutPage from '../v2/pages/Scout.jsx';
import Shell from '../v2/shell/Shell.jsx';

const SCOUT_USER = {
  id: 'u1',
  name: 'Ada',
  preferences: { scoutEnabled: true },
  scoutEnabled: true,
  scoutWorkspaceEnabled: true,
  scoutRoleAllowed: true,
};

const msg = (id, role, content) => ({
  id,
  role,
  content,
  trace: {},
  actions: {},
  refusalCode: null,
  createdAt: '2026-12-18T10:00:00.000Z',
});

const savedThread = ({ id = 't-1', title = 'First question', messages } = {}) => ({
  id,
  title,
  kind: 'chat',
  pinnedAt: null,
  archivedAt: null,
  lastMessageAt: '2026-12-18T10:00:00.000Z',
  summaryThroughTurn: 0,
  tokens: 0,
  hasSummary: false,
  summary: null,
  messages: messages || [
    msg('m-1', 'user', 'First question'),
    msg('m-2', 'assistant', 'First reply.'),
  ],
});

function LocationProbe() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <div data-testid="location">{`${location.pathname}${location.search}`}</div>
      <div data-testid="where">{location.pathname}</div>
      <button type="button" onClick={() => navigate('/scout')}>Open Scout page</button>
      <button type="button" onClick={() => navigate('/home')}>Go home</button>
    </>
  );
}

function ScoutPageProbe() {
  const navigate = useNavigate();
  return (
    <>
      <ScoutPage />
      <button type="button" onClick={() => navigate('/inventory')}>Leave Scout</button>
    </>
  );
}

function renderDock() {
  return render(
    <MemoryRouter initialEntries={['/inventory']}>
      <Routes>
        <Route path="*" element={<><Dock open onClose={vi.fn()} /><LocationProbe /></>} />
      </Routes>
    </MemoryRouter>,
  );
}

function renderShell(url = '/inventory') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route element={<Shell user={SCOUT_USER} />}>
          <Route path="/scout" element={<ScoutPageProbe />} />
          <Route path="*" element={<LocationProbe />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

async function ask(text) {
  const input = screen.getByRole('textbox', { name: 'Ask Scout' });
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: 'Enter' });
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  api.get.mockResolvedValue({ data: { threads: [], suggestions: [] } });
  api.post.mockResolvedValue({ data: {} });
  api.patch.mockResolvedValue({ data: {} });
  api.delete.mockResolvedValue({ data: {} });
  api.put.mockResolvedValue({ data: {} });
  api.streamPost.mockReset();
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Scout response controls', () => {
  it('keeps header controls enabled while responding and lets Stop cancel the stream', async () => {
    api.streamPost.mockResolvedValueOnce({
      data: { threadId: 't-1', thread: savedThread(), reply: 'First reply.' },
    });
    renderDock();
    await ask('First question');
    expect(await screen.findByText('First reply.')).toBeInTheDocument();

    let signal = null;
    api.streamPost.mockImplementationOnce((url, body, options = {}) => {
      signal = options.signal;
      options.onDelta?.('Partial answer');
      return new Promise((resolve, reject) => {
        options.signal?.addEventListener('abort', () => {
          const error = new Error('Aborted');
          error.name = 'AbortError';
          reject(error);
        }, { once: true });
      });
    });
    await ask('Second question');
    expect(await screen.findByText('Partial answer')).toBeInTheDocument();

    expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Chat history: First question/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'New chat' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Chat options' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Open in Scout' })).toBeEnabled();

    // Drafting a follow-up while Scout is replying must survive Stop.
    const composer = screen.getByRole('textbox', { name: 'Ask Scout' });
    fireEvent.change(composer, { target: { value: 'Draft while waiting' } });
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(signal?.aborted).toBe(true);
    expect(await screen.findByText('You stopped this response.')).toBeInTheDocument();
    expect(composer).toHaveValue('Draft while waiting');
    expect(screen.getAllByText('Second question').length).toBeGreaterThan(0);
    expect(screen.getByText('Partial answer')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();

    const continued = savedThread({
      messages: [
        msg('m-1', 'user', 'First question'),
        msg('m-2', 'assistant', 'First answer.'),
        msg('m-3', 'user', 'Second question'),
        msg('m-4', 'assistant', 'Recovered.'),
      ],
    });
    api.streamPost.mockResolvedValueOnce({
      data: { threadId: 't-1', thread: continued, reply: 'Recovered.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Recovered.')).toBeInTheDocument();
    expect(screen.queryByText('You stopped this response.')).toBeNull();
  });

  it('keeps the user message, attachment and partial reply in place when Stop is pressed', async () => {
    renderDock();
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'diagram.png', { type: 'image/png' });
    fireEvent.change(document.querySelector('[data-scout="attach-input"]'), { target: { files: [file] } });
    expect(await screen.findByText('diagram.png')).toBeInTheDocument();

    let signal = null;
    api.streamPost.mockImplementationOnce((url, body, options = {}) => {
      signal = options.signal;
      options.onDelta?.('Partial');
      return new Promise((resolve, reject) => {
        options.signal?.addEventListener('abort', () => {
          const error = new Error('Aborted');
          error.name = 'AbortError';
          reject(error);
        }, { once: true });
      });
    });
    const input = screen.getByRole('textbox', { name: 'Ask Scout' });
    fireEvent.change(input, { target: { value: 'Read this image.' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(await screen.findByText('Partial')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(signal?.aborted).toBe(true);
    expect(await screen.findByText('You stopped this response.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Ask Scout' })).toHaveValue(''));
    expect(document.querySelector('[data-scout="attachments"]')).toBeNull();
    expect(screen.getByAltText('diagram.png')).toBeInTheDocument();
    expect(screen.getAllByText('Read this image.').length).toBeGreaterThan(0);
    expect(screen.getByText('Partial')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('edits a stopped message and resends it as the next turn', async () => {
    api.streamPost.mockResolvedValueOnce({
      data: { threadId: 't-1', thread: savedThread(), reply: 'First reply.' },
    });
    renderDock();
    await ask('First question');
    expect(await screen.findByText('First reply.')).toBeInTheDocument();

    api.streamPost.mockImplementationOnce((url, body, options = {}) => {
      options.onDelta?.('Partial answer');
      return new Promise((resolve, reject) => {
        options.signal?.addEventListener('abort', () => {
          const error = new Error('Aborted');
          error.name = 'AbortError';
          reject(error);
        }, { once: true });
      });
    });
    await ask('Second question');
    expect(await screen.findByText('Partial answer')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(await screen.findByText('You stopped this response.')).toBeInTheDocument();

    const stopped = document.querySelector('[data-scout="stopped"]');
    expect(stopped).toBeTruthy();
    const composer = screen.getByRole('textbox', { name: 'Ask Scout' });
    fireEvent.change(composer, { target: { value: 'Draft while waiting' } });
    const followUp = new File([new Uint8Array([137, 80, 78, 71])], 'followup.png', { type: 'image/png' });
    fireEvent.change(document.querySelector('[data-scout="attach-input"]'), { target: { files: [followUp] } });
    expect(await screen.findByText('followup.png')).toBeInTheDocument();
    fireEvent.click(within(stopped).getByRole('button', { name: 'Edit message' }));
    const field = within(stopped).getByLabelText('Message');
    expect(field).toHaveValue('Second question');
    fireEvent.change(field, { target: { value: 'Edited stopped question' } });

    api.streamPost.mockResolvedValueOnce({
      data: {
        threadId: 't-1',
        thread: savedThread({
          messages: [
            msg('m-1', 'user', 'First question'),
            msg('m-2', 'assistant', 'First reply.'),
            msg('m-3', 'user', 'Edited stopped question'),
            msg('m-4', 'assistant', 'Edited reply.'),
          ],
        }),
        reply: 'Edited reply.',
      },
    });
    fireEvent.click(within(stopped).getByRole('button', { name: 'Save and resend' }));
    await waitFor(() => expect(api.streamPost).toHaveBeenCalledTimes(3));
    const [, resendBody] = api.streamPost.mock.calls[2];
    expect(resendBody).toMatchObject({ threadId: 't-1', message: 'Edited stopped question' });
    expect(resendBody.revision).toBeUndefined();
    expect(resendBody.attachments).toBeUndefined();
    expect(await screen.findByText('Edited reply.')).toBeInTheDocument();
    expect(screen.queryByText('You stopped this response.')).toBeNull();
    expect(screen.queryByText('Partial answer')).toBeNull();
    expect(composer).toHaveValue('Draft while waiting');
    expect(screen.getByText('followup.png')).toBeInTheDocument();
    expect(document.querySelector('[data-scout="attachments"]')).not.toBeNull();
  });

  it('keeps the stopped turn, attachments and draft when resending the edit fails', async () => {
    api.streamPost.mockResolvedValueOnce({
      data: { threadId: 't-1', thread: savedThread(), reply: 'First reply.' },
    });
    renderDock();
    await ask('First question');
    expect(await screen.findByText('First reply.')).toBeInTheDocument();

    const diagram = new File([new Uint8Array([137, 80, 78, 71])], 'diagram.png', { type: 'image/png' });
    fireEvent.change(document.querySelector('[data-scout="attach-input"]'), { target: { files: [diagram] } });
    expect(await screen.findByText('diagram.png')).toBeInTheDocument();
    api.streamPost.mockImplementationOnce((url, body, options = {}) => {
      options.onDelta?.('Partial answer');
      return new Promise((resolve, reject) => {
        options.signal?.addEventListener('abort', () => {
          const error = new Error('Aborted');
          error.name = 'AbortError';
          reject(error);
        }, { once: true });
      });
    });
    await ask('Second question');
    expect(await screen.findByText('Partial answer')).toBeInTheDocument();
    const composer = screen.getByRole('textbox', { name: 'Ask Scout' });
    fireEvent.change(composer, { target: { value: 'Keep this draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(await screen.findByText('You stopped this response.')).toBeInTheDocument();

    let stopped = document.querySelector('[data-scout="stopped"]');
    fireEvent.click(within(stopped).getByRole('button', { name: 'Edit message' }));
    fireEvent.change(within(stopped).getByLabelText('Message'), { target: { value: 'Edited stopped question' } });
    api.streamPost.mockRejectedValueOnce(new Error('Scout is down'));
    fireEvent.click(within(stopped).getByRole('button', { name: 'Save and resend' }));
    await waitFor(() => expect(api.streamPost).toHaveBeenCalledTimes(3));
    const [, resendBody] = api.streamPost.mock.calls[2];
    expect(resendBody.message).toBe('Edited stopped question');
    expect(resendBody.attachments).toEqual([
      expect.objectContaining({ name: 'diagram.png', type: 'image/png' }),
    ]);
    expect(resendBody.attachments[0].dataUrl).toContain('data:image/png');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('You stopped this response.')).toBeInTheDocument();
    expect(screen.getByText('Partial answer')).toBeInTheDocument();
    stopped = document.querySelector('[data-scout="stopped"]');
    expect(within(stopped).getByAltText('diagram.png')).toBeInTheDocument();
    expect(composer).toHaveValue('Keep this draft');
  });

  it('closes the retry confirmation before streaming so Stop stays reachable', async () => {
    api.streamPost.mockResolvedValueOnce({
      data: {
        threadId: 't-1',
        thread: savedThread({
          messages: [
            msg('m-1', 'user', 'First question'),
            msg('m-2', 'assistant', 'First reply.'),
            msg('m-3', 'user', 'Second question'),
            msg('m-4', 'assistant', 'Second reply.'),
          ],
        }),
        reply: 'Second reply.',
      },
    });
    renderDock();
    await ask('First question');
    expect(await screen.findByText('Second reply.')).toBeInTheDocument();

    let signal = null;
    api.streamPost.mockImplementationOnce((url, body, options = {}) => {
      signal = options.signal;
      options.onDelta?.('Retried partial');
      return new Promise((resolve, reject) => {
        options.signal?.addEventListener('abort', () => {
          const error = new Error('Aborted');
          error.name = 'AbortError';
          reject(error);
        }, { once: true });
      });
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Retry' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Retry reply?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Retried partial')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Retry reply?' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(signal?.aborted).toBe(true);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull());
    expect(screen.getByText('Second reply.')).toBeInTheDocument();
    expect(screen.queryByText('Retried partial')).toBeNull();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('cancels the active reply when New chat is used while responding', async () => {
    api.streamPost.mockResolvedValueOnce({
      data: { threadId: 't-1', thread: savedThread(), reply: 'First reply.' },
    });
    renderDock();
    await ask('First question');
    expect(await screen.findByText('First reply.')).toBeInTheDocument();

    let signal = null;
    api.streamPost.mockImplementationOnce((url, body, options = {}) => {
      signal = options.signal;
      options.onDelta?.('Halfway');
      return new Promise((resolve, reject) => {
        options.signal?.addEventListener('abort', () => {
          const error = new Error('Aborted');
          error.name = 'AbortError';
          reject(error);
        }, { once: true });
      });
    });
    await ask('Second question');
    expect(await screen.findByText('Halfway')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(signal?.aborted).toBe(true);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Chat history: New chat/ })).toBeInTheDocument(),
    );
    expect(screen.queryByText('Halfway')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Ask Scout' })).toHaveValue('');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Scout sidebar unread dot', () => {
  const mockShellGets = () => {
    api.get.mockImplementation(async (url) => {
      if (url === '/ai/scout/threads') return { data: { threads: [] } };
      if (url === '/ai/scout/signals') return { data: { suggestions: [] } };
      if (url === '/feedback/reviewable') return { data: [] };
      if (url === '/user/notifications') return { data: { notifications: [], unreadCount: 0 } };
      return { data: {} };
    });
  };

  it('does not mark the Scout tab unread when the open dock is visible', async () => {
    mockShellGets();
    renderShell('/inventory');
    fireEvent.click(screen.getByRole('button', { name: 'Scout' }));
    expect(await screen.findByRole('textbox', { name: 'Ask Scout' })).toBeInTheDocument();

    api.streamPost.mockResolvedValueOnce({
      data: {
        threadId: 't-1',
        thread: savedThread({ messages: [msg('m-1', 'user', 'Hello'), msg('m-2', 'assistant', 'Right there.')] }),
        reply: 'Right there.',
      },
    });
    await ask('Hello');
    expect(await screen.findByText('Right there.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Scout' }).querySelector('.dot')).toBeNull();
  });

  it('shows the Scout unread dot when a full-page reply finishes after leaving Scout', async () => {
    mockShellGets();
    renderShell('/scout');
    expect(await screen.findByRole('textbox', { name: 'Ask Scout' })).toBeInTheDocument();

    let resolveStream = null;
    api.streamPost.mockImplementationOnce((url, body, options = {}) => {
      options.onDelta?.('Page answer in progress');
      return new Promise((resolve) => { resolveStream = resolve; });
    });
    await ask('Page question');
    expect(await screen.findByText('Page answer in progress')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Leave Scout' }));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/inventory'));
    await act(async () => {
      resolveStream({
        data: {
          threadId: 't-page',
          thread: savedThread({
            id: 't-page',
            title: 'Page question',
            messages: [msg('m-1', 'user', 'Page question'), msg('m-2', 'assistant', 'Finished off page.')],
          }),
          reply: 'Finished off page.',
        },
      });
    });
    expect(screen.getByTestId('location').textContent).toBe('/inventory');
    const scoutLink = screen.getByRole('link', { name: 'Scout' });
    await waitFor(() => expect(scoutLink.querySelector('.dot')).not.toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'Open Scout page' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Ask Scout' })).toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('link', { name: 'Scout' }).querySelector('.dot')).toBeNull());
  });

  it('shows the Scout unread dot for a minimized dock reply on the Scout page', async () => {
    mockShellGets();
    renderShell('/scout');
    expect(await screen.findByRole('textbox', { name: 'Ask Scout' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Scout' }));
    const dockInput = document.querySelector('.v2-scout textarea');
    expect(dockInput).not.toBeNull();
    let resolveStream = null;
    api.streamPost.mockImplementationOnce((url, body, options = {}) => {
      options.onDelta?.('Dock partial');
      return new Promise((resolve) => { resolveStream = resolve; });
    });
    fireEvent.change(dockInput, { target: { value: 'Dock question' } });
    fireEvent.keyDown(dockInput, { key: 'Enter' });
    expect(await screen.findByText('Dock partial')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Minimize Scout' }));
    await act(async () => {
      resolveStream({
        data: {
          threadId: 't-dock',
          thread: savedThread({
            id: 't-dock',
            title: 'Dock question',
            messages: [msg('m-1', 'user', 'Dock question'), msg('m-2', 'assistant', 'Dock reply.')],
          }),
          reply: 'Dock reply.',
        },
      });
    });
    const scoutLink = screen.getByRole('link', { name: 'Scout' });
    await waitFor(() => expect(scoutLink.querySelector('.dot')).not.toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'Scout' }));
    await waitFor(() => expect(screen.getByRole('link', { name: 'Scout' }).querySelector('.dot')).toBeNull());
  });

  it('shows the Scout unread dot after a reply finishes off-screen and clears it when Scout opens', async () => {
    mockShellGets();
    let hidden = false;
    const originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    try {
      renderShell('/inventory');
      fireEvent.click(screen.getByRole('button', { name: 'Scout' }));
      expect(await screen.findByRole('textbox', { name: 'Ask Scout' })).toBeInTheDocument();

      let resolveStream = null;
      api.streamPost.mockImplementationOnce((url, body, options = {}) => {
        options.onDelta?.('Working on it');
        return new Promise((resolve) => { resolveStream = resolve; });
      });
      await ask('Background question');
      expect(await screen.findByText('Working on it')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Minimize Scout' }));
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
      await act(async () => {
        resolveStream({
          data: {
            threadId: 't-1',
            thread: savedThread({
              messages: [msg('m-1', 'user', 'Background question'), msg('m-2', 'assistant', 'Finished while away.')],
            }),
            reply: 'Finished while away.',
          },
        });
      });
      const scoutLink = screen.getByRole('link', { name: 'Scout' });
      await waitFor(() => expect(scoutLink.querySelector('.dot')).not.toBeNull());

      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      expect(screen.getByRole('link', { name: 'Scout' }).querySelector('.dot')).not.toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Open Scout page' }));
      await waitFor(() => expect(screen.getByRole('textbox', { name: 'Ask Scout' })).toBeInTheDocument());
      await waitFor(() =>
        expect(screen.getByRole('link', { name: 'Scout' }).querySelector('.dot')).toBeNull(),
      );
    } finally {
      if (originalHidden) Object.defineProperty(document, 'hidden', originalHidden);
      else delete document.hidden;
    }
  });
});
