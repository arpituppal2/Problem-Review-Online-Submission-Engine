// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { id: 'u1', name: 'Reader One', initials: 'RO' } }),
}));
const { default: ScoutPage } = await import('../v2/pages/Scout.jsx');

afterEach(cleanup);

const msg = (id, role, content, index) => ({
  id, role, content, trace: {}, actions: {}, refusalCode: null,
  createdAt: new Date(2026, 0, 1, 0, 0, index).toISOString(),
});
const row = (id, role, content, index) => msg(id, role, content, index);
const baseMessages = () => [
  row('m-1', 'user', 'First question', 0),
  row('m-2', 'assistant', 'First reply', 1),
  row('m-3', 'user', 'Later question', 2),
  row('m-4', 'assistant', 'Later reply', 3),
];
const makeThread = (messages, extra = {}) => ({
  id: 't-1', title: 'Chat', kind: 'chat', pinnedAt: null, archivedAt: null,
  lastMessageAt: '2026-11-28T10:00:00.000Z', summaryThroughTurn: 0, tokens: 0,
  summary: null, messages, ...extra,
});
const resolvedProblem = {
  id: 'I-0040',
  displayId: 'DR-0005',
  latex: 'Walk through this problem.',
  stage: 'Ready',
  eloRating: 1748,
  tags: ['Combinatorics'],
};
function LocationProbe() {
  const location = useLocation();
  return (
    <>
      <span data-testid="location">{location.pathname}{location.search}</span>
      <span data-testid="location-state">{location.state?.draftTransferId || ''}</span>
    </>
  );
}

const renderPage = (messages = baseMessages(), { resolveProblem = false, threadFor = null } = {}) => {
  api.get.mockImplementation(async (url) => {
    if (url === '/ai/scout/threads') return { data: { threads: [{ ...makeThread([]), messages: undefined }], nextCursor: null, cap: 20 } };
    if (url === '/ai/scout/threads/t-1') {
      return { data: { thread: threadFor ? threadFor(messages) : makeThread(messages), cap: 200 } };
    }
    if (resolveProblem && url === '/problems/I-0040') return { data: resolvedProblem };
    throw new Error(`unexpected GET ${url}`);
  });
  return render(
    <MemoryRouter initialEntries={['/scout?thread=t-1']}>
      <Routes>
        <Route path="/scout" element={<ScoutPage />} />
        <Route path="*" element={<span data-testid="destination" />} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  api.post.mockResolvedValue({ data: {} });
});

describe('Scout message revisions', () => {
  it('edits a user message inline and warns before dropping later turns', async () => {
    renderPage();
    await screen.findByText('Later reply');
    const edits = screen.getAllByRole('button', { name: 'Edit message' });
    let scrollHeight = 132;
    const scrollHeightSpy = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => scrollHeight);
    let resizeCallback;
    const observe = vi.fn();
    const disconnect = vi.fn();
    const originalResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(callback) { resizeCallback = callback; }
      observe = observe;
      disconnect = disconnect;
    };
    try {
      fireEvent.click(edits[0]);
      expect(screen.queryByRole('dialog', { name: 'Edit message' })).toBeNull();
      expect(screen.getByText(/removes all later messages/)).toBeTruthy();
      const field = screen.getByLabelText('Message');
      expect(field.value).toBe('First question');
      expect(field.className).toContain('scout-inline-edit__field');
      expect(field.rows).toBe(2);
      expect(field.style.height).toBe('132px');
      expect(observe).toHaveBeenCalledWith(field);
      fireEvent.change(field, { target: { value: 'Revised question' } });
      expect(field.style.height).toBe('132px');
      scrollHeight = 176;
      resizeCallback([{ contentRect: { width: 320 } }]);
      expect(field.style.height).toBe('176px');
      api.post.mockResolvedValue({
        data: {
          threadId: 't-1',
          thread: makeThread([msg('u-new', 'user', 'Revised question', 0), msg('a-new', 'assistant', 'Revised reply', 1)]),
        },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save and resend' }));
      await waitFor(() => expect(api.post).toHaveBeenCalled());
      expect(api.post).toHaveBeenCalledTimes(1);
      const [path, body] = api.post.mock.calls[0];
      expect(path).toBe('/ai/scout/turns');
      expect(body).toMatchObject({
        threadId: 't-1',
        message: 'Revised question',
        revision: { mode: 'edit', messageId: 'm-1', expectedTailId: 'm-4', discardLater: true },
      });
      expect(body.history).toBeUndefined();
      expect(await screen.findByText('Revised reply')).toBeTruthy();
      expect(screen.queryByText('Later reply')).toBeNull();
      expect(screen.queryByLabelText('Message')).toBeNull();
      expect(disconnect).toHaveBeenCalled();
    } finally {
      scrollHeightSpy.mockRestore();
      if (originalResizeObserver) globalThis.ResizeObserver = originalResizeObserver;
      else delete globalThis.ResizeObserver;
    }
  });

  it('shows the counter and error in the inline editor instead of truncating', async () => {
    renderPage();
    await screen.findByText('Later reply');
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit message' })[0]);
    const field = await screen.findByLabelText('Message');
    expect(field.getAttribute('maxlength')).toBeNull();
    fireEvent.change(field, { target: { value: 'x'.repeat(3800) } });
    expect(document.querySelector('[data-scout="char-count"]').textContent).toContain('200 characters left');
    fireEvent.change(field, { target: { value: 'x'.repeat(4001) } });
    expect(field.value).toHaveLength(4001);
    expect(document.querySelector('[data-scout="char-count"]').textContent).toContain('-1 character over limit');
    expect(screen.getByRole('alert').textContent).toMatch(/4,000 characters/);
    expect(screen.getByRole('button', { name: 'Save and resend' }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save and resend' }));
    expect(api.post).not.toHaveBeenCalled();
  });

  it('deletes the last message turn from the inline control', async () => {
    renderPage([row('m-1', 'user', 'Only question', 0), row('m-2', 'assistant', 'Only reply', 1)]);
    await screen.findByText('Only reply');
    fireEvent.click(screen.getByRole('button', { name: 'Delete last message' }));
    api.post.mockResolvedValue({
      data: { success: true, deleted: true, threadId: 't-1', thread: makeThread([], {}) },
    });
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    const [path, body] = api.post.mock.calls[0];
    expect(path).toBe('/ai/scout/turns');
    expect(body.revision).toMatchObject({ mode: 'delete', messageId: 'm-1', expectedTailId: 'm-2', discardLater: false });
  });

  it('retries one reply without sending it as a new message, confirming later turns', async () => {
    renderPage();
    await screen.findByText('Later reply');
    const retries = screen.getAllByRole('button', { name: 'Retry' });
    fireEvent.click(retries[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Retry reply?' });
    api.post.mockResolvedValue({
      data: { threadId: 't-1', thread: makeThread([msg('m-1', 'user', 'First question', 0), msg('a-new', 'assistant', 'Retried reply', 1)]) },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(api.post).toHaveBeenCalledTimes(1);
    const [, body] = api.post.mock.calls[0];
    expect(body.message).toBeUndefined();
    expect(body.revision).toEqual({ mode: 'retry', messageId: 'm-2', expectedTailId: 'm-4', discardLater: true });
    expect(await screen.findByText('Retried reply')).toBeTruthy();
    expect(screen.queryByText('First reply')).toBeNull();
    expect(screen.queryByText('Later question')).toBeNull();
  });

  it('shows the display code above the user bubble and in the retry dialog, not the internal id', async () => {
    const messages = [
      { ...row('m-1', 'user', 'Explain this problem', 0), trace: { context: { page: '/problem/I-0040', problemId: 'I-0040', problemDisplayId: 'DR-0005' } } },
      row('m-2', 'assistant', 'First reply', 1),
      row('m-3', 'user', 'Later question', 2),
      row('m-4', 'assistant', 'Later reply', 3),
    ];
    renderPage(messages, { resolveProblem: true });
    await screen.findByText('Later reply');
    const code = screen.getByRole('button', { name: 'DR-0005' });
    expect(code.querySelector('svg')).toBeTruthy();
    expect(code.className).toBe('scout-user-context');
    const bubble = screen.getByText('Explain this problem').closest('[data-slot="bubble"]');
    expect(bubble.contains(code)).toBe(false);
    expect(code.closest('.scout-user-turn')?.firstElementChild).toBe(code);
    expect(screen.queryByText(/I-0040/)).toBeNull();
    expect(screen.queryByText(/· Problem/)).toBeNull();
    fireEvent.click(code);
    expect(screen.getByTestId('location').textContent).toBe('/problem/I-0040');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('makes the Write Problem eyebrow a button that returns to Write Problem', async () => {
    const messages = [
      { ...row('m-1', 'user', 'Polish this draft', 0), trace: { context: { page: '/write' } } },
      row('m-2', 'assistant', 'First reply', 1),
    ];
    renderPage(messages);
    await screen.findByText('First reply');
    const context = screen.getByRole('button', { name: 'Write Problem' });
    expect(context.tagName).toBe('BUTTON');
    expect(context.className).toBe('scout-user-context');
    expect(context.getAttribute('title')).toBe('Open Write Problem');
    const bubble = screen.getByText('Polish this draft').closest('[data-slot="bubble"]');
    expect(bubble.contains(context)).toBe(false);
    expect(context.closest('.scout-user-turn')?.firstElementChild).toBe(context);
    expect(context.className).not.toContain('pill');
    fireEvent.click(context);
    expect(screen.getByTestId('location').textContent).toBe('/write');
    expect(screen.getByTestId('location-state').textContent).toBe('');
  });

  it('reopens the saved draft behind a Write Problem question instead of a blank Write page', async () => {
    const messages = [
      {
        ...row('m-1', 'user', 'Polish this draft', 0),
        trace: { context: { page: '/write', draft: { draftId: 'd-42', draftSaved: true, latex: 'Find x.' } } },
      },
      row('m-2', 'assistant', 'First reply', 1),
    ];
    renderPage(messages);
    await screen.findByText('First reply');
    const context = screen.getByRole('button', { name: 'Write Problem' });
    fireEvent.click(context);
    expect(screen.getByTestId('location').textContent).toBe('/write');
    expect(screen.getByTestId('location-state').textContent).toBe('d-42');
  });

  it('updates the open chat from Write Problem to the published problem without a reload', async () => {
    const original = [
      { ...row('m-1', 'user', 'Fix the typo of minimum', 0), trace: { context: { page: '/write', draft: { draftId: 'draft-9', draftSaved: true } } } },
      row('m-2', 'assistant', 'First reply', 1),
    ];
    const updated = [
      {
        ...row('m-1', 'user', 'Fix the typo of minimum', 0),
        trace: {
          context: {
            page: '/problem/I-0039',
            problemId: 'I-0039',
            problemDisplayId: 'CP-0005',
            displayId: 'CP-0005',
          },
        },
      },
      row('m-2', 'assistant', 'First reply', 1),
    ];
    let published = false;
    renderPage(original, { threadFor: () => makeThread(published ? updated : original) });
    await screen.findByText('First reply');
    const before = screen.getByRole('button', { name: 'Write Problem' });
    expect(before.closest('.scout-user-turn')?.firstElementChild).toBe(before);

    published = true;
    await act(async () => {
      window.dispatchEvent(new CustomEvent('prose:scout-problem-published', {
        detail: { problemId: 'I-0039', displayId: 'CP-0005', draftKeys: ['draft-9'] },
      }));
    });
    const after = await screen.findByRole('button', { name: 'CP-0005' });
    expect(screen.queryByRole('button', { name: 'Write Problem' })).toBeNull();
    fireEvent.click(after);
    expect(screen.getByTestId('location').textContent).toBe('/problem/I-0039');
  });

  it('returns to a saved draft page from its Write Problem eyebrow', async () => {
    const messages = [
      { ...row('m-1', 'user', 'Check the wording', 0), trace: { context: { page: '/drafts/d-42' } } },
      row('m-2', 'assistant', 'First reply', 1),
    ];
    renderPage(messages);
    await screen.findByText('First reply');
    const context = screen.getByRole('button', { name: 'Write Problem' });
    fireEvent.click(context);
    expect(screen.getByTestId('location').textContent).toBe('/drafts/d-42');
  });

  it('recovers the problem code from an older context page without problemDisplayId', async () => {
    const messages = [
      { ...row('m-1', 'user', 'Explain this problem', 0), trace: { context: { page: '/problem/DR-0005', problemId: 'DR-0005' } } },
      row('m-2', 'assistant', 'First reply', 1),
      row('m-3', 'user', 'Later question', 2),
      row('m-4', 'assistant', 'Later reply', 3),
    ];
    renderPage(messages);
    await screen.findByText('Later reply');
    expect(screen.getByRole('button', { name: 'DR-0005' })).toBeTruthy();
    expect(screen.queryByText(/· Problem/)).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Retry' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Retry reply?' });
    expect(dialog.textContent).toContain('DR-0005');
    expect(dialog.textContent).not.toContain('· Problem');
  });

  it('resolves an old internal-id context to the display code and returns to the problem page', async () => {
    const messages = [
      { ...row('m-1', 'user', 'Explain this problem', 0), trace: { context: { page: '/problem/I-0040', problemId: 'I-0040' } } },
      row('m-2', 'assistant', 'First reply', 1),
    ];
    renderPage(messages, { resolveProblem: true });
    const button = await screen.findByRole('button', { name: 'DR-0005' });
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/problems/I-0040'));
    expect(screen.queryByText(/I-0040/)).toBeNull();
    fireEvent.click(button);
    expect(screen.getByTestId('location').textContent).toBe('/problem/I-0040');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the stored reply and reports the conflict when an edit is refused', async () => {
    renderPage();
    await screen.findByText('Later reply');
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit message' })[1]);
    const field = await screen.findByLabelText('Message');
    fireEvent.change(field, { target: { value: 'My draft' } });
    api.post.mockRejectedValueOnce({
      response: { status: 409, data: { error: { code: 'CONFIRM_REPLACE', message: 'This will replace later messages.' } } },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save and resend' }));
    expect(await screen.findByText(/will replace later messages/)).toBeTruthy();
    expect(screen.getByText('Later reply')).toBeTruthy();
  });
});
