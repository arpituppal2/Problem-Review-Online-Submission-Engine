// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));
vi.mock('../utils/api.js', () => ({ default: api }));

const { default: ScoutPage } = await import('../v2/pages/Scout.jsx');

afterEach(cleanup);

const message = (id, role, content) => ({
  id,
  role,
  content,
  trace: {},
  actions: {},
  refusalCode: null,
  createdAt: '2026-11-28T10:00:00.000Z',
});

const thread = {
  id: 't-1',
  title: 'What should I review next?',
  kind: 'chat',
  pinnedAt: null,
  archivedAt: null,
  lastMessageAt: '2026-11-28T10:00:00.000Z',
  summaryThroughTurn: 0,
  tokens: 0,
  messages: [
    message('m-1', 'user', 'Which combinatorics problems are drafts?'),
    {
      ...message('m-2', 'assistant', '3 problems match Combinatorics · Draft.'),
      trace: {
        steps: [
          { key: 'context', label: 'Read the page', done: true },
          { key: 'tool', label: 'Counted matching rows', done: true },
        ],
        sources: [
          { label: 'NW-0001', title: 'Triangles', path: '/problem/p-1', snippet: 'Count the triangles.' },
        ],
        followUps: ['Show only unsolved ones', 'Open the inventory'],
        payload: type_payload(),
      },
    },
  ],
};

function type_payload() {
  return { type: 'inventory-filter', filters: { topics: ['Combinatorics'], stages: ['Draft'] } };
}

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockImplementation(async (url) => {
    if (url === '/ai/scout/threads') return { data: { threads: [{ ...thread, messages: undefined }], cap: 20 } };
    if (url === '/ai/scout/memories') {
      return { data: { memories: [], settings: { memoryEnabled: true } } };
    }
    if (url.startsWith('/ai/scout/threads/')) return { data: { thread, cap: 200 } };
    throw new Error(`unexpected GET ${url}`);
  });
});

const renderPage = async () => {
  render(
    <MemoryRouter initialEntries={['/scout?thread=t-1']}>
      <ScoutPage />
    </MemoryRouter>
  );
  await screen.findByText(/3 problems match/);
};

describe('Scout page — accessibility of the new surfaces', () => {
  it('announces the transcript and keeps the composer labelled', async () => {
    await renderPage();
    const log = screen.getByRole('log');
    expect(log.getAttribute('aria-live')).toBe('polite');
    expect(log.getAttribute('aria-busy')).toBe('false');
    expect(screen.getByLabelText('Ask Scout').tagName).toBe('TEXTAREA');
    expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
  });

  it('does not add step narration or approval copy around the reply', async () => {
    await renderPage();
    expect(screen.queryByRole('button', { name: /steps/i })).toBeNull();
    expect(screen.queryByText(/Worked through/)).toBeNull();
    expect(screen.queryByText(/Scout proposes/)).toBeNull();
    expect(screen.getByText('3 problems match Combinatorics · Draft.')).toBeTruthy();
  });

  it('keeps the sources fold and the action bar keyboard-reachable', async () => {
    await renderPage();
    const sources = screen.getByRole('button', { name: 'Used 1 source' });
    expect(sources.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(sources);
    expect(sources.getAttribute('aria-expanded')).toBe('true');
    // The source row shows the title and display id and points at the problem.
    const links = screen.getAllByRole('link', { name: /NW-0001/ });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(link.getAttribute('href')).toBe('/problem/p-1');

    for (const name of ['Apply filter', 'Dismiss', 'Copy reply', 'Retry']) {
      expect(screen.getAllByRole('button', { name }).length).toBeGreaterThan(0);
    }
    expect(screen.queryByRole('button', { name: 'Replay' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Thumbs up' })).toBeNull();
  });
});
