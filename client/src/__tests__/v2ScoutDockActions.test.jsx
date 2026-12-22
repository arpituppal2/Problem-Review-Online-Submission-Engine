// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

import { setScoutLiveDraft } from '../v2/scout/liveDraft.js';
import { setScoutPageContext } from '../v2/scout/liveContext.js';

expect.extend(jestDomMatchers);
afterEach(() => {
  cleanup();
  setScoutPageContext(null);
  setScoutLiveDraft(null);
});

const api = vi.hoisted(() => ({
  get: vi.fn(() => Promise.resolve({ data: { threads: [] } })),
  post: vi.fn(),
  patch: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));
vi.mock('../utils/api.js', () => ({ default: api }));

import Dock from '../v2/scout/Dock.jsx';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

function renderDock(onClose = vi.fn(), path = '/inventory') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="*" element={<><Dock open onClose={onClose} /><LocationProbe /></>} />
      </Routes>
    </MemoryRouter>
  );
}

async function ask(text) {
  const input = screen.getByRole('textbox', { name: 'Ask Scout' });
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: 'Enter' });
}

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockResolvedValue({ data: { threads: [] } });
  api.post.mockResolvedValue({ data: {} });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn(() => Promise.resolve()) },
  });
});

describe('Scout dock', () => {
  it('renders the server navigation action and opens the problem', async () => {
    api.post.mockResolvedValue({
      data: { reply: 'Opening MS-0015.', action: { type: 'navigate', path: '/problem/p1', label: 'Go to MS-0015' } },
    });
    const onClose = vi.fn();
    renderDock(onClose);
    await ask('Take me to MS-0015');
    fireEvent.click(await screen.findByRole('button', { name: 'Go to MS-0015' }));
    expect(screen.getByTestId('location').textContent).toBe('/problem/p1');
    expect(onClose).not.toHaveBeenCalled();
    expect(api.post).toHaveBeenCalledWith('/ai/scout', expect.objectContaining({ message: 'Take me to MS-0015' }));
  });

  it('opens the review page for a problem from a review action', async () => {
    api.post.mockResolvedValue({
      data: { reply: 'The review page for CP-0001 is ready.', action: { type: 'navigate', path: '/review/I-0003', label: 'Review CP-0001' } },
    });
    renderDock();
    await ask('open CP-0001 for review');
    fireEvent.click(await screen.findByRole('button', { name: 'Review CP-0001' }));
    expect(screen.getByTestId('location').textContent).toBe('/review/I-0003');
  });

  it('does not follow an off-site or protocol-relative action', async () => {
    api.post.mockResolvedValue({
      data: { reply: 'Opening.', action: { type: 'navigate', path: '//evil.example', label: 'Go' } },
    });
    renderDock();
    await ask('Take me to MS-0015');
    expect(await screen.findByText('Opening.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Go' })).toBeNull();
    expect(screen.getByTestId('location').textContent).toBe('/inventory');
  });

  it('copies the reply and confirms it', async () => {
    api.post.mockResolvedValue({ data: { reply: 'Clean statement. No errors found.' } });
    renderDock();
    await ask('Clean up the TeX');
    fireEvent.click(await screen.findByRole('button', { name: 'Copy reply' }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('Clean statement. No errors found.');
    expect(await screen.findByText('Copied')).toBeInTheDocument();
  });

  it('renders Markdown and TeX, never raw HTML', async () => {
    api.post.mockResolvedValue({
      data: { reply: 'Here is **bold** and $x^2$ and <img src=x onerror="alert(1)"> done.' },
    });
    renderDock();
    await ask('how does this read?');
    await screen.findByText(/done\./);
    const reply = document.querySelector('.v2-scout .reply .msg');
    expect(reply.querySelector('strong')?.textContent).toBe('bold');
    expect(reply.querySelector('.katex')).not.toBeNull();
    expect(reply.querySelector('img')).toBeNull();
    expect(reply.textContent).toContain('<img src=x onerror="alert(1)">');
    expect(document.querySelector('[onerror]')).toBeNull();
  });

  it('offers no skills, static prompts, ratings or replay controls', () => {
    renderDock();
    expect(screen.queryByRole('button', { name: /skills/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /What SCOUT can do/ })).toBeNull();
    expect(screen.queryByText(/Scout proposes/)).toBeNull();
    expect(screen.queryByText('Tell me if you want a diagram, a draft, a source fix, or a look at an exam.')).toBeNull();
    expect(document.querySelectorAll('[data-scout="suggestion"]')).toHaveLength(0);
  });

  it('shows the counter near the limit and blocks over-limit sends without truncating', () => {
    renderDock();
    const input = screen.getByRole('textbox', { name: 'Ask Scout' });
    expect(input).not.toHaveAttribute('maxlength');
    fireEvent.change(input, { target: { value: 'x'.repeat(3799) } });
    expect(input.value).toHaveLength(3799);
    expect(document.querySelector('[data-scout="char-count"]')).toBeNull();
    fireEvent.change(input, { target: { value: 'x'.repeat(3800) } });
    expect(document.querySelector('[data-scout="char-count"]')).toHaveTextContent('200 characters left');
    fireEvent.change(input, { target: { value: 'x'.repeat(4000) } });
    expect(document.querySelector('[data-scout="char-count"]')).toHaveTextContent('0 characters left');
    expect(document.querySelector('[data-scout="limit-error"]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    fireEvent.change(input, { target: { value: 'x'.repeat(4002) } });
    expect(input.value).toHaveLength(4002);
    expect(document.querySelector('[data-scout="char-count"]')).toHaveTextContent('-2 characters over limit');
    expect(document.querySelector('[data-scout="limit-error"]')).toHaveTextContent(/4,000 characters/);
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'x'.repeat(4000) } });
    expect(document.querySelector('[data-scout="limit-error"]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  });

  it('sends a message at exactly 4,000 characters', async () => {
    api.post.mockResolvedValue({ data: { reply: 'Okay.' } });
    renderDock();
    const input = screen.getByRole('textbox', { name: 'Ask Scout' });
    const text = 'x'.repeat(4000);
    fireEvent.change(input, { target: { value: text } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(await screen.findByText('Okay.')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/ai/scout', expect.objectContaining({ message: text }));
  });

  it('clears an attachment from the composer as soon as the message is sent', async () => {
    let resolvePost;
    api.post
      .mockResolvedValueOnce({ data: { reply: 'First reply.' } })
      .mockImplementationOnce(() => new Promise((resolve) => { resolvePost = resolve; }));
    renderDock();
    await ask('First question');
    await screen.findByText('First reply.');

    const file = new File([new Uint8Array([137, 80, 78, 71])], 'diagram.png', { type: 'image/png' });
    fireEvent.change(document.querySelector('[data-scout="attach-input"]'), { target: { files: [file] } });
    expect(await screen.findByText('diagram.png')).toBeInTheDocument();
    expect(document.querySelector('[data-scout="attachments"]')).not.toBeNull();

    const input = screen.getByRole('textbox', { name: 'Ask Scout' });
    fireEvent.change(input, { target: { value: 'Read this image.' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(document.querySelector('[data-scout="attachments"]')).toBeNull());
    expect(screen.queryByText('diagram.png')).toBeNull();
    const pendingImages = document.querySelectorAll('.scout-user-image');
    expect(pendingImages).toHaveLength(1);
    expect(pendingImages[0].getAttribute('alt')).toBe('diagram.png');
    expect(api.post).toHaveBeenCalledTimes(2);

    resolvePost({ data: { reply: 'I see the diagram.' } });
    expect(await screen.findByText('I see the diagram.')).toBeInTheDocument();
    expect(document.querySelector('[data-scout="attachments"]')).toBeNull();
    expect(document.querySelectorAll('.scout-user-image')).toHaveLength(1);
    expect(document.querySelector('.scout-user-image').getAttribute('alt')).toBe('diagram.png');
  });

  it('clears an image after a successful first send from the start view and keeps it in the saved message', async () => {
    let resolvePost;
    api.post.mockImplementationOnce(() => new Promise((resolve) => { resolvePost = resolve; }));
    renderDock();
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'diagram.png', { type: 'image/png' });
    fireEvent.change(document.querySelector('[data-scout="attach-input"]'), { target: { files: [file] } });
    expect(await screen.findByText('diagram.png')).toBeInTheDocument();
    const input = screen.getByRole('textbox', { name: 'Ask Scout' });
    fireEvent.change(input, { target: { value: 'First image message.' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(document.querySelector('[data-scout="attachments"]')).toBeNull());
    expect(document.querySelectorAll('.scout-user-image')).toHaveLength(1);

    resolvePost({ data: { reply: 'Saved image reply.' } });
    expect(await screen.findByText('Saved image reply.')).toBeInTheDocument();
    expect(document.querySelector('[data-scout="attachments"]')).toBeNull();
    expect(document.querySelectorAll('.scout-user-image')).toHaveLength(1);
    expect(document.querySelector('.scout-user-image').getAttribute('alt')).toBe('diagram.png');
  });

  it('sends an image with no typed text using a short default message', async () => {
    api.post.mockResolvedValue({ data: { reply: 'I see the image.' } });
    renderDock();
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'diagram.png', { type: 'image/png' });
    fireEvent.change(document.querySelector('[data-scout="attach-input"]'), { target: { files: [file] } });
    expect(await screen.findByText('diagram.png')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('I see the image.')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/ai/scout', expect.objectContaining({
      message: 'Please look at the attached image.',
      attachments: [expect.objectContaining({ name: 'diagram.png' })],
    }));
    expect(document.querySelector('[data-scout="attachments"]')).toBeNull();
  });

  it('drops an unsent attachment but keeps the composer draft when a new chat starts', async () => {
    renderDock();
    const input = screen.getByRole('textbox', { name: 'Ask Scout' });
    fireEvent.change(input, { target: { value: 'Keep this draft' } });
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'diagram.png', { type: 'image/png' });
    fireEvent.change(document.querySelector('[data-scout="attach-input"]'), { target: { files: [file] } });
    expect(await screen.findByText('diagram.png')).toBeInTheDocument();
    fireEvent(window, new Event('prose:scout-new-chat'));
    await waitFor(() => expect(document.querySelector('[data-scout="attachments"]')).toBeNull());
    expect(screen.queryByText('diagram.png')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Ask Scout' }).value).toBe('Keep this draft');
  });

  it('restores an attachment in the composer when sending fails', async () => {
    api.post.mockRejectedValue(Object.assign(new Error('failed'), {
      response: { status: 400, data: { error: 'Scout could not read that image.' } },
    }));
    renderDock();
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'diagram.png', { type: 'image/png' });
    fireEvent.change(document.querySelector('[data-scout="attach-input"]'), { target: { files: [file] } });
    expect(await screen.findByText('diagram.png')).toBeInTheDocument();
    const input = screen.getByRole('textbox', { name: 'Ask Scout' });
    fireEvent.change(input, { target: { value: 'Read this image.' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(await screen.findByRole('alert')).toHaveTextContent('Scout could not read that image.');
    expect(await screen.findByText('diagram.png')).toBeInTheDocument();
    expect(document.querySelector('[data-scout="attachments"]')).not.toBeNull();
  });

  it('waits out a short budget queue and does not duplicate the question', async () => {
    api.post
      .mockRejectedValueOnce(Object.assign(new Error('busy'), {
        response: { status: 503, data: { error: { code: 'AI_BUSY', message: 'Scout is at capacity.' } }, headers: { 'retry-after': '1' } },
      }))
      .mockResolvedValueOnce({ data: { reply: 'Back online.' } });
    renderDock();
    await ask('Clean up the TeX');
    expect(await screen.findByRole('status')).toHaveTextContent(/Retrying in 1s/);
    expect(await screen.findByText('Back online.', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledTimes(2);
    expect(document.querySelectorAll('.scout-user-message')).toHaveLength(1);
  });

  it('shows the wait for a long cooldown and restores the question', async () => {
    api.post.mockRejectedValue(Object.assign(new Error('limited'), {
      response: { status: 503, data: { error: { code: 'AI_RATE_LIMITED', message: 'Scout is cooling down.' } }, headers: { 'retry-after': '300' } },
    }));
    renderDock();
    await ask('Clean up the TeX');
    expect(await screen.findByRole('alert')).toHaveTextContent(/Try again in about 300s/);
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('textbox', { name: 'Ask Scout' }).value).toBe('Clean up the TeX');
  });

  it('reports a reply once and disables it after sending', async () => {
    api.post.mockImplementation((url) => {
      if (url === '/ai/scout') return Promise.resolve({ data: { reply: 'Clean statement.', turnId: 'turn-1' } });
      if (url === '/ai/scout/reports') return Promise.resolve({ data: { success: true } });
      return Promise.resolve({ data: {} });
    });
    renderDock();
    await ask('Clean up the TeX');
    fireEvent.click(await screen.findByRole('button', { name: 'Report reply' }));
    expect(await screen.findByRole('dialog', { name: 'Report this reply' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Reason (optional)'), { target: { value: 'incorrect' } });
    fireEvent.change(screen.getByLabelText('What went wrong? (optional)'), { target: { value: 'The patch is wrong.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByRole('button', { name: 'Reply reported' })).toBeDisabled();
    expect(api.post).toHaveBeenCalledWith('/ai/scout/reports', { turnId: 'turn-1', reason: 'incorrect', note: 'The patch is wrong.' });
    expect(api.post.mock.calls.filter(([url]) => url === '/ai/scout/reports')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Reply reported' }));
    expect(api.post.mock.calls.filter(([url]) => url === '/ai/scout/reports')).toHaveLength(1);
  });

  it('copies a TikZ proposal and confirms it', async () => {
    const code = '\\begin{tikzpicture}\\draw (0,0) -- (2,0);\\end{tikzpicture}';
    api.post.mockResolvedValue({
      data: { reply: 'Here is a figure.', proposal: { type: 'tikz', code, label: 'a segment' } },
    });
    renderDock();
    await ask('Draw a line');
    fireEvent.click(await screen.findByRole('button', { name: /Copy figure/ }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(code);
    expect(await screen.findByText('Figure copied.')).toBeInTheDocument();
  });

  it('sends the current Fix route instead of a stale page context', async () => {
    api.post.mockResolvedValue({ data: { reply: 'Fixed.' } });
    setScoutPageContext({
      page: '/problem/p-old',
      problemId: 'p-old',
      latex: 'Old statement.',
    });
    renderDock(vi.fn(), '/problem/p1/fix');
    await ask('Fix the double factorial');
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    const call = api.post.mock.calls.find(([url]) => url === '/ai/scout');
    expect(call?.[1]?.context).toMatchObject({ page: '/problem/p1/fix' });
  });
});
