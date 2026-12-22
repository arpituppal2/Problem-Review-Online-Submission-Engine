// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';

const scoutCss = readFileSync('src/v2/styles/scout.css', 'utf8');

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('../utils/api.js', () => ({ default: api }));
const { default: ScoutPage } = await import('../v2/pages/Scout.jsx');

const userMessage = {
  id: 'm-1', role: 'user', trace: {}, actions: {}, refusalCode: null,
  content: 'How do I add a settings dialog? It should open from the gear icon in the header.',
  createdAt: '2026-12-17T05:00:00.000Z',
};
const replyText = [
  'Install Dialog, then open it from the gear button in `site-header.tsx`.',
  '',
  '```bash',
  'npx shadcn@latest add dialog',
  '```',
  '',
  'Wrap the button in a `DialogTrigger` and put the settings form in `DialogContent`.',
].join('\n');
const assistantMessage = {
  id: 'm-2', role: 'assistant', trace: {}, actions: {}, refusalCode: null,
  content: replyText,
  createdAt: '2026-12-17T05:00:01.000Z',
};

const thread = {
  id: 't-1', title: 'Scout thread', kind: 'chat', pinnedAt: null, archivedAt: null,
  lastMessageAt: '2026-12-17T05:00:01.000Z', summaryThroughTurn: 0, tokens: 0,
  messages: [userMessage, assistantMessage],
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn(() => Promise.resolve()) },
  });
  api.get.mockImplementation(async (url) => {
    if (url === '/ai/scout/threads') {
      return { data: { threads: [{ ...thread, messages: undefined }], nextCursor: null, cap: 20 } };
    }
    if (url === '/ai/scout/memories') {
      return { data: { memories: [], settings: {}, instructionsMax: 2000 } };
    }
    if (url === '/ai/scout/threads/t-1') return { data: { thread, cap: 200 } };
    throw new Error(`unexpected GET ${url}`);
  });
});

afterEach(cleanup);

describe('Scout Message pattern', () => {
  it('matches the AI Elements Message turn layout and renders code blocks', async () => {
    render(<MemoryRouter initialEntries={['/scout?thread=t-1']}><ScoutPage /></MemoryRouter>);

    const userBubble = await screen.findByText(/How do I add a settings dialog/);
    const bubble = userBubble.closest('[data-slot="bubble"]');
    expect(bubble).toBeTruthy();
    expect(bubble.getAttribute('data-variant')).toBe('muted');
    expect(bubble.getAttribute('data-align')).toBe('end');
    expect(bubble.closest('[data-slot="message-content"]').querySelector('.scout-user-message')).toBeTruthy();
    const userTurn = bubble.closest('[data-slot="message-content"]');
    const userFooter = userTurn.querySelector('[data-slot="message-footer"]');
    expect(userFooter).toBeTruthy();
    expect(bubble.compareDocumentPosition(userFooter) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(userFooter.className).toContain('scout-user-actions');
    expect(scoutCss).toMatch(
      /\.scout-surface \[data-slot='message-content'\]\[data-from='user'\]:not\(\.scout-inline-edit\)\s*\{[^}]*flex-direction:\s*row-reverse/s
    );
    expect(scoutCss).toMatch(
      /\.scout-surface \[data-slot='message-content'\]\[data-from='user'\]:not\(\.scout-inline-edit\)\s*\{[^}]*align-items:\s*center/s
    );
    expect(scoutCss).toMatch(
      /\.scout-surface \[data-slot='message-content'\]\[data-from='user'\]:not\(\.scout-inline-edit\) > \[data-slot='bubble'\]\s*\{[^}]*align-self:\s*flex-start/s
    );
    expect(scoutCss).toMatch(
      /\.scout-surface \[data-slot='message-content'\]\[data-from='user'\]:not\(\.scout-inline-edit\) \.scout-user-actions\s*\{[^}]*align-self:\s*center;[^}]*margin-top:\s*0;[^}]*opacity:\s*0/s
    );
    expect(scoutCss).toMatch(
      /\.scout-surface \[data-slot='message-content'\]\[data-from='user'\]:not\(\.scout-inline-edit\):hover \.scout-user-actions,[\s\S]*?:focus-within \.scout-user-actions\s*\{[^}]*opacity:\s*1/s
    );
    expect(scoutCss).toMatch(
      /@media \(hover: none\), \(pointer: coarse\)\s*\{\s*\.scout-surface \[data-slot='message-content'\]\[data-from='user'\]:not\(\.scout-inline-edit\) \.scout-user-actions\s*\{[^}]*opacity:\s*1/s
    );
    expect(scoutCss).toMatch(/\.scout-user-turn\s*\{[^}]*align-items:\s*flex-end[^}]*gap:\s*6px/s);
    expect(scoutCss).toMatch(/\.scout-user-context\s*\{[^}]*border:\s*0[^}]*background:\s*transparent[^}]*font-size:\s*11px/s);
    expect(scoutCss).not.toMatch(/\.scout-user-context\s*\{[^}]*var\(--accent\)/s);
    for (const name of ['Copy message', 'Edit message', 'Delete last message']) {
      expect(screen.getByRole('button', { name })).toBeTruthy();
    }

    const reply = await screen.findByText(/Wrap the button in a/);
    const replyRoot = reply.closest('[data-slot="message"]');
    expect(replyRoot.getAttribute('data-from')).toBe('assistant');
    const replyBody = replyRoot.querySelector('[data-slot="message-content"]');
    expect(replyBody.querySelector('[data-slot="bubble"]')).toBeNull();
    const replyFooter = replyBody.querySelector('[data-slot="message-footer"]');
    expect(replyFooter.contains(screen.getByRole('button', { name: 'Copy reply' }))).toBe(true);

    const codeBlock = replyRoot.querySelector('.msg [data-slot="code-block"]');
    expect(codeBlock).toBeTruthy();
    expect(codeBlock.querySelector('[data-slot="code-block-title"]').textContent).toBe('bash');
    expect(codeBlock.querySelector('[data-slot="code-block-line-number"]').textContent).toBe('1');
    expect(codeBlock.querySelector('.scout-code__command').textContent).toBe('npx');
    expect(codeBlock.querySelector('code').textContent).toContain('npx shadcn@latest add dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith('npx shadcn@latest add dialog'));

    fireEvent.click(screen.getByRole('button', { name: 'Copy message' }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(userMessage.content));
    expect(await screen.findByText('Message copied')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Copy reply' }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(replyText));
    expect(await screen.findByText('Reply copied')).toBeTruthy();
  });

  it('replaces a saved malformed ideation reply and hides its collision row', async () => {
    const legacyContent = [
      '**New problem idea**',
      '',
      '{"ideas":[{"title":"Sum of Unit Digits","statement":"Let $S$ be the set of positive integers $n$ with $1 \\le n \\le 9$.","solution":"Use $n \\equiv 2 \\pmod 3$.","answer":"12","whatIsNew":"A smaller digit sum."}]}',
      '',
      '**What is new:** A smaller digit sum.',
      '',
      '**Collision check:** Found 1 overlap.',
    ].join('\n');
    const legacyThread = {
      ...thread,
      messages: [
        userMessage,
        {
          ...assistantMessage,
          content: legacyContent,
          trace: {
            timeline: [{ kind: 'tool', toolCallId: 'gate-1', toolName: 'find_similar_problems', phase: 'end', resultCount: 1 }],
            sources: [{ label: 'Workspace problem', title: 'Example', path: '/problem/p1' }],
          },
        },
      ],
    };
    api.get.mockImplementation(async (url) => {
      if (url === '/ai/scout/threads') {
        return { data: { threads: [{ ...legacyThread, messages: undefined }], nextCursor: null, cap: 20 } };
      }
      if (url === '/ai/scout/memories') {
        return { data: { memories: [], settings: {}, instructionsMax: 2000 } };
      }
      if (url === '/ai/scout/threads/t-1') return { data: { thread: legacyThread, cap: 200 } };
      throw new Error(`unexpected GET ${url}`);
    });
    render(<MemoryRouter initialEntries={['/scout?thread=t-1']}><ScoutPage /></MemoryRouter>);

    expect(await screen.findByText(/This saved reply came from an older Scout bug/)).toBeTruthy();
    expect(screen.queryByText(/\{"ideas"/)).toBeNull();
    expect(screen.queryByText(/Sum of Unit Digits/)).toBeNull();
    expect(screen.queryByText('Ran the collision checker')).toBeNull();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });

  it('keeps the copy labels when the clipboard write fails', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(() => Promise.reject(new Error('denied'))) },
    });
    render(<MemoryRouter initialEntries={['/scout?thread=t-1']}><ScoutPage /></MemoryRouter>);
    await screen.findByText(/How do I add a settings dialog/);
    await screen.findByText(/Wrap the button in a/);
    fireEvent.click(screen.getByRole('button', { name: 'Copy reply' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy message' }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('Reply copied')).toBeNull();
    expect(screen.queryByText('Message copied')).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy reply' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy message' })).toBeTruthy();
  });
});
