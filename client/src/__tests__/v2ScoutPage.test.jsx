// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { readFileSync } from 'node:fs';

const scoutCss = readFileSync('src/v2/styles/scout.css', 'utf8');

const api = vi.hoisted(() => ({
  get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(),
}));
vi.mock('../utils/api.js', () => ({ default: api }));

const { default: ScoutPage } = await import('../v2/pages/Scout.jsx');
const { default: Floaters } = await import('../v2/shell/Floaters.jsx');
afterEach(cleanup);

const threadRow = (overrides = {}) => ({
  id: 't-1', title: 'What should I review next?', kind: 'chat', pinnedAt: null, archivedAt: null,
  lastMessageAt: '2026-11-28T10:00:00.000Z', summaryThroughTurn: 0, tokens: 0, hasSummary: false, ...overrides,
});
const messageRow = (id, role, content, index = 0) => ({
  id, role, content, trace: {}, actions: {}, refusalCode: null,
  createdAt: new Date(2026, 0, 1, 0, 0, index).toISOString(),
});
const detail = (overrides = {}) => ({
  ...threadRow(overrides), summary: overrides.summary || null,
  messages: overrides.messages || [messageRow('m-1', 'user', 'What should I review next?')],
});
const route = (handlers) => {
  api.get.mockImplementation(async (url) => {
    if (url === '/ai/scout/threads') return { data: handlers.list() };
    const match = url.match(/^\/ai\/scout\/threads\/(.+)$/);
    if (match) return { data: { thread: handlers.thread(decodeURIComponent(match[1])), cap: 200 } };
    throw new Error(`unexpected GET ${url}`);
  });
};
function Probe() {
  const location = useLocation();
  return <div data-testid="where">{`${location.pathname}${location.search}`}</div>;
}
const renderPage = (url = '/scout?thread=t-1') => render(
  <MemoryRouter initialEntries={[url]}><ScoutPage /><Probe /></MemoryRouter>
);
const renderWithFloaters = (url) => render(
  <MemoryRouter initialEntries={[url]}>
    <ScoutPage />
    <Floaters onScout={() => {}} scoutEnabled />
    <Probe />
  </MemoryRouter>
);

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  api.post.mockResolvedValue({ data: { reply: 'ok' } });
  api.patch.mockResolvedValue({ data: { success: true, thread: {} } });
  api.delete.mockResolvedValue({ data: { success: true } });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { writeText: vi.fn(() => Promise.resolve()) },
  });
});

describe('Scout page', () => {
  it('opens a linked thread and renders its messages', async () => {
    route({
      list: () => ({ threads: [threadRow()], nextCursor: null, cap: 20 }),
      thread: () => detail({ messages: [
        messageRow('m-1', 'user', 'What should I review next?'),
        messageRow('m-2', 'assistant', 'Start with the oldest idea.', 1),
      ] }),
    });
    renderPage();
    expect(await screen.findByText('Start with the oldest idea.')).toBeTruthy();
    expect(screen.getAllByText('What should I review next?').length).toBeGreaterThan(0);
  });

  it('shows the open thread pill after a direct load even when storage had no active id', async () => {
    route({
      list: () => ({ threads: [threadRow()], nextCursor: null, cap: 20 }),
      thread: () => detail(),
    });
    renderWithFloaters('/scout?thread=t-1');

    await waitFor(() =>
      expect(document.querySelector('.v2-fl-thread-open')?.textContent).toBe('What should I review next?')
    );
  });

  it('resumes the last active thread on a bare /scout return and keeps its recent pill', async () => {
    window.localStorage.setItem('prose.scout.activeThread', 't-1');
    route({
      list: () => ({ threads: [threadRow()], nextCursor: null, cap: 20 }),
      thread: () => detail(),
    });
    renderWithFloaters('/scout');

    expect(await screen.findAllByText('What should I review next?')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/scout?thread=t-1'));
    expect(window.localStorage.getItem('prose.scout.activeThread')).toBe('t-1');
    await waitFor(() =>
      expect(document.querySelector('.v2-fl-thread-open')?.textContent).toBe('What should I review next?')
    );
  });

  it('shows an unread dot in the header recents menu and clears it when that thread opens', async () => {
    const current = threadRow({ id: 't-1', title: 'Current chat' });
    const unread = threadRow({ id: 't-2', title: 'Unread chat', lastMessageAt: '2026-12-18T09:00:00.000Z' });
    window.localStorage.setItem('prose.scout.unreadThreads', JSON.stringify(['t-2']));
    route({
      list: () => ({ threads: [current, unread], nextCursor: null, cap: 20 }),
      thread: (id) => detail(id === 't-2' ? { ...unread } : { ...current }),
    });
    renderPage('/scout?thread=t-1');
    await screen.findAllByText('What should I review next?');
    await userEvent.click(screen.getByRole('button', { name: /Chat history: Current chat/ }));
    const unreadItem = await screen.findByRole('menuitem', { name: /Unread chat/ });
    expect(unreadItem.querySelector('[data-scout="thread-unread"]')).toBeTruthy();
    const currentItem = await screen.findByRole('menuitem', { name: /Current chat/ });
    expect(currentItem.querySelector('[data-scout="thread-unread"]')).toBeNull();
    await userEvent.click(unreadItem);
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/scout?thread=t-2'));
    await waitFor(() => expect(window.localStorage.getItem('prose.scout.unreadThreads')).toBeNull());
  });

  it('opens an empty saved thread visibly instead of the new-chat start view', async () => {
    route({
      list: () => ({ threads: [threadRow({ id: 't-empty', title: 'Empty chat' })], nextCursor: null, cap: 20 }),
      thread: () => detail({ id: 't-empty', title: 'Empty chat', messages: [] }),
    });
    renderPage('/scout?thread=t-empty');

    expect(await screen.findByText(/no saved messages yet/)).toBeTruthy();
    expect(screen.queryByText(/What are we working on/)).toBeNull();
    expect(document.querySelector('.scout-start')).toBeNull();
    expect(document.querySelector('.scout-transcript')).not.toBeNull();
  });

  it('starts an empty page on just the composer, without essay copy', async () => {
    route({ list: () => ({ threads: [], nextCursor: null, cap: 20 }), thread: () => null });
    renderPage('/scout');
    expect(await screen.findByLabelText('Ask Scout')).toBeTruthy();
    expect(document.querySelector('.scout-start .scout-hero')).not.toBeNull();
    expect(document.querySelector('.scout-start .scout-composer-wrap')).not.toBeNull();
    expect(screen.queryByText(/Draft a problem/)).toBeNull();
    expect(screen.queryByText(/What Scout can see/)).toBeNull();
    expect(screen.queryByText('What should I review next?')).toBeNull();
  });

  it('starts a bare /scout on a new chat even when history exists', async () => {
    route({
      list: () => ({ threads: [threadRow()], nextCursor: null, cap: 20 }),
      thread: () => detail({ messages: [messageRow('old', 'assistant', 'Old reply')] }),
    });
    renderPage('/scout');
    expect(await screen.findByLabelText('Ask Scout')).toBeTruthy();
    expect(screen.queryByText('Old reply')).toBeNull();
    expect(api.get).not.toHaveBeenCalledWith('/ai/scout/threads/t-1');
  });

  it('opens the thread named in the URL instead of the newest', async () => {
    route({
      list: () => ({ threads: [threadRow({ id: 't-1', title: 'Newest' }), threadRow({ id: 't-2', title: 'Requested' })], nextCursor: null, cap: 20 }),
      thread: (id) => id === 't-2' ? detail({ id, title: 'Requested', messages: [messageRow('d', 'assistant', 'Deep linked reply')] }) : detail({ id, messages: [messageRow('n', 'assistant', 'Newest reply')] }),
    });
    renderPage('/scout?thread=t-2');
    expect(await screen.findByText('Deep linked reply')).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith('/ai/scout/threads/t-2');
    expect(screen.queryByText('Newest reply')).toBeNull();
  });

  it('sends into the open thread without resending its history', async () => {
    route({
      list: () => ({ threads: [threadRow()], nextCursor: null, cap: 20 }),
      thread: () => detail({ messages: [messageRow('m-1', 'user', 'What should I review next?')] }),
    });
    const saved = detail({ messages: [messageRow('m-1', 'user', 'What should I review next?'), messageRow('m-2', 'user', 'and now?', 1), messageRow('m-3', 'assistant', 'Here is the answer.', 2)] });
    api.post.mockResolvedValue({ data: { threadId: 't-1', thread: saved, reply: 'Here is the answer.' } });
    renderPage();
    await screen.findAllByText('What should I review next?');
    fireEvent.change(screen.getByLabelText('Ask Scout'), { target: { value: 'and now?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Here is the answer.')).toBeTruthy();
    const [path, body] = api.post.mock.calls[0];
    expect(path).toBe('/ai/scout/turns');
    expect(body.threadId).toBe('t-1');
    expect(body.message).toBe('and now?');
    expect(body.history).toBeUndefined();
  });

  it('starts a new chat from the header icon', async () => {
    route({ list: () => ({ threads: [threadRow()], nextCursor: null, cap: 20 }), thread: () => detail() });
    renderPage();
    await screen.findAllByText('What should I review next?');
    const actions = document.querySelector('.scout-header-actions');
    expect(actions).not.toBeNull();
    expect(actions.contains(screen.getByRole('button', { name: 'New chat' }))).toBe(true);
    expect(actions.contains(screen.getByRole('button', { name: 'Chat options' }))).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(await screen.findByRole('button', { name: /Chat history: New chat/ })).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe('/scout');
  });

  it('keeps the unsent composer draft when New chat starts', async () => {
    route({ list: () => ({ threads: [threadRow()], nextCursor: null, cap: 20 }), thread: () => detail() });
    renderPage();
    await screen.findAllByText('What should I review next?');
    fireEvent.change(screen.getByLabelText('Ask Scout'), { target: { value: 'My unsent draft' } });
    await userEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(await screen.findByRole('button', { name: /Chat history: New chat/ })).toBeTruthy();
    expect(screen.getByLabelText('Ask Scout').value).toBe('My unsent draft');
  });

  it('starts a new chat from the title menu', async () => {
    route({ list: () => ({ threads: [threadRow()], nextCursor: null, cap: 20 }), thread: () => detail() });
    renderPage();
    await screen.findAllByText('What should I review next?');
    await userEvent.click(screen.getByRole('button', { name: /Chat history/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /New chat/ }));
    expect(await screen.findByRole('button', { name: /Chat history: New chat/ })).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe('/scout');
  });

  it('opens chat row actions from the three-dot button without opening that chat', async () => {
    const current = threadRow({ id: 't-1', title: 'Current chat' });
    const other = threadRow({ id: 't-2', title: 'Other chat' });
    route({
      list: () => ({ threads: [current, other], nextCursor: null, cap: 20 }),
      thread: (id) => detail(id === 't-2' ? { ...other } : { ...current }),
    });
    renderPage('/scout?thread=t-1');
    await screen.findAllByText('What should I review next?');
    await userEvent.click(screen.getByRole('button', { name: /Chat history: Current chat/ }));
    await screen.findByRole('menuitem', { name: /Other chat/ });
    const otherMore = screen.getByRole('button', { name: 'Chat actions for Other chat' });
    const otherItem = screen.getByRole('menuitem', { name: /Other chat/ });
    fireEvent.pointerDown(otherMore);
    fireEvent.pointerUp(otherItem);
    expect(screen.getByTestId('where').textContent).toBe('/scout?thread=t-1');
    expect(api.get).not.toHaveBeenCalledWith('/ai/scout/threads/t-2');
    await userEvent.click(otherMore);
    expect(await screen.findByRole('menu', { name: 'Chat actions for Other chat' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /New chat/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Chat history: Current chat/ })).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe('/scout?thread=t-1');
    expect(api.get).not.toHaveBeenCalledWith('/ai/scout/threads/t-2');
    await userEvent.click(screen.getByRole('menuitem', { name: 'Pin' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/ai/scout/threads/t-2', { pinned: true }));
    expect(screen.queryByRole('menu', { name: 'Chat actions for Other chat' })).toBeNull();
    expect(screen.getByTestId('where').textContent).toBe('/scout?thread=t-1');
  });

  it('keeps the selected check left of the time and aligns time and hover dots in the same right slot', async () => {
    const current = threadRow({ id: 't-1', title: 'Current chat' });
    const other = threadRow({ id: 't-2', title: 'Other chat' });
    route({
      list: () => ({ threads: [current, other], nextCursor: null, cap: 20 }),
      thread: (id) => detail(id === 't-2' ? { ...other } : { ...current }),
    });
    renderPage('/scout?thread=t-1');
    await screen.findAllByText('What should I review next?');
    await userEvent.click(screen.getByRole('button', { name: /Chat history: Current chat/ }));
    const currentItem = await screen.findByRole('menuitem', { name: /Current chat/ });
    const check = currentItem.querySelector('.scout-thread-check');
    const time = currentItem.querySelector('.scout-thread-time');
    expect(check).toBeTruthy();
    expect(time).toBeTruthy();
    expect(check.compareDocumentPosition(time) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(scoutCss).toMatch(
      /\.scout-menu \[data-slot='dropdown-menu-item'\]\.scout-thread-item\s*\{[^}]*padding:\s*6px 10px;/s,
    );
    expect(scoutCss).toMatch(/\.scout-thread-more\s*\{[^}]*right:\s*10px;/s);
    expect(scoutCss).toMatch(
      /\.scout-thread-time\s*\{[^}]*min-width:\s*24px;[^}]*text-align:\s*right;/s,
    );
    expect(scoutCss).toMatch(
      /\.scout-thread-row:hover \.scout-thread-time,\s*\.scout-thread-row:focus-within \.scout-thread-time\s*\{\s*opacity:\s*0;/s,
    );
    expect(scoutCss).not.toMatch(/\.scout-thread-row:hover \.scout-thread-time[^}]*display:\s*none;/s);
    expect(scoutCss).toMatch(
      /@media \(hover: none\)\s*\{\s*\.scout-thread-row \.scout-thread-time\s*\{\s*opacity:\s*0;\s*\}\s*\.scout-thread-more\s*\{\s*opacity:\s*1;/s,
    );
  });

  it('renames a chat from the options menu dialog', async () => {
    route({ list: () => ({ threads: [threadRow()], nextCursor: null, cap: 20 }), thread: () => detail() });
    renderPage();
    await screen.findAllByText('What should I review next?');
    await userEvent.click(screen.getByRole('button', { name: 'Chat options' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /Rename/ }));
    const input = await screen.findByLabelText('Thread title');
    fireEvent.change(input, { target: { value: 'Review order' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/ai/scout/threads/t-1', { title: 'Review order' }));
    expect(await screen.findByRole('button', { name: /Chat history: Review order/ })).toBeTruthy();
  });

  it('deletes a chat after confirmation and clears the page', async () => {
    route({ list: () => ({ threads: [threadRow()], nextCursor: null, cap: 20 }), thread: () => detail() });
    renderPage();
    await screen.findAllByText('What should I review next?');
    await userEvent.click(screen.getByRole('button', { name: 'Chat options' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /Delete/ }));
    expect(await screen.findByRole('dialog', { name: 'Delete chat?' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Delete chat' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/ai/scout/threads/t-1'));
    expect(await screen.findByLabelText('Ask Scout')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/scout'));
  });

  it('copies the conversation as Markdown from the options menu', async () => {
    route({
      list: () => ({ threads: [threadRow()], nextCursor: null, cap: 20 }),
      thread: () => detail({ messages: [messageRow('m-1', 'user', 'Ask me'), messageRow('m-2', 'assistant', 'Hello **there**', 1)] }),
    });
    renderPage();
    await screen.findByText(/Hello/);
    await userEvent.click(screen.getByRole('button', { name: 'Chat options' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /Copy as Markdown/ }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining('**You**\n\nAsk me'));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining('**Scout**\n\nHello **there**'));
  });

  it('renders math in both sides and copies its TeX separately', async () => {
    route({
      list: () => ({ threads: [threadRow()], nextCursor: null, cap: 20 }),
      thread: () => detail({ messages: [
        messageRow('m-1', 'user', 'Is $x^2$ correct?'),
        messageRow('m-2', 'assistant', 'Yes, $x^2$ and $$y+1$$ match.', 1),
      ] }),
    });
    renderPage();
    expect(await screen.findByText(/match\./)).toBeTruthy();
    expect(document.querySelectorAll('.katex').length).toBeGreaterThan(1);
    fireEvent.click(screen.getByRole('button', { name: 'Copy LaTeX' }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith('$x^2$\n\n$$y+1$$'));
    expect(await screen.findByText('Copied')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Thumbs up' })).toBeNull();
  });

  it('folds compacted messages and reveals them without an essay', async () => {
    route({
      list: () => ({ threads: [threadRow({ summaryThroughTurn: 4 })], nextCursor: null, cap: 20 }),
      thread: () => detail({ summaryThroughTurn: 4, messages: [
        messageRow('f-1', 'user', 'folded one', 0), messageRow('f-2', 'assistant', 'folded two', 1),
        messageRow('f-3', 'user', 'folded three', 2), messageRow('f-4', 'assistant', 'folded four', 3),
        messageRow('m-5', 'user', 'after the fold', 4), messageRow('m-6', 'assistant', 'answered after the fold', 5),
      ] }),
    });
    renderPage();
    expect(await screen.findByText('Earlier messages compacted')).toBeTruthy();
    expect(screen.getByText('after the fold')).toBeTruthy();
    expect(screen.getByText('answered after the fold')).toBeTruthy();
    expect(screen.queryByText('folded one')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Earlier messages compacted' }));
    expect(await screen.findByText('folded one')).toBeTruthy();
  });
});
