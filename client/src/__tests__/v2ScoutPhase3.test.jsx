// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));
vi.mock('../utils/api.js', () => ({ default: api }));

const ActionBar = (await import('../v2/scout/ActionBar.jsx')).default;
const SourcesFold = (await import('../v2/scout/SourcesFold.jsx')).default;
const { default: ScoutPage } = await import('../v2/pages/Scout.jsx');
const { V2_ROUTES } = await import('../v2/routes.js');
const { NAV_ITEMS } = await import('../v2/shell/sidebarNav.js');

afterEach(cleanup);

beforeEach(() => {
  api.get.mockReset();
  api.post.mockReset();
  api.put.mockReset();
  api.patch.mockReset();
  api.delete.mockReset();
});

describe('Proposal action bar', () => {
  const proposal = { type: 'memory', kind: 'about', key: 'present-tense', value: 'I write in present tense.' };

  it('decides once and disables both actions', () => {
    const onDecide = vi.fn();
    const { rerender } = render(
      <ActionBar messageId="m-1" proposal={proposal} decisions={{}} onDecide={onDecide} />
    );
    fireEvent.click(screen.getByRole('button', { name: /Remember/ }));
    expect(onDecide).toHaveBeenCalledWith({
      proposalId: 'm-1:0',
      decision: 'accept',
      proposal,
    });

    rerender(
      <ActionBar
        messageId="m-1"
        proposal={proposal}
        decisions={{ 'm-1:0': { decision: 'accept' } }}
        onDecide={onDecide}
      />
    );
    expect(screen.getByRole('button', { name: /Done/ }).disabled).toBe(true);
    expect(screen.getByRole('button', { name: /Dismiss/ }).disabled).toBe(true);
  });

  it('renders nothing without a proposal or navigation action', () => {
    const { container } = render(<ActionBar messageId="m-2" proposal={null} />);
    expect(container.innerHTML).toBe('');
    expect(screen.queryByRole('button', { name: /Replay/i })).toBeNull();
  });

  it('keeps the refusal target live and refuses an off-site path', () => {
    const onNavigate = vi.fn();
    const { rerender } = render(
      <ActionBar
        messageId="m-3"
        proposal={null}
        action={{ type: 'navigate', path: '/write', label: 'Open Write Problem' }}
        onNavigate={onNavigate}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Open Write Problem/ }));
    expect(onNavigate).toHaveBeenCalledWith({
      type: 'navigate',
      path: '/write',
      label: 'Open Write Problem',
    });

    rerender(
      <ActionBar
        messageId="m-3"
        proposal={null}
        action={{ type: 'navigate', path: '//evil.test', label: 'Open elsewhere' }}
        onNavigate={onNavigate}
      />
    );
    expect(screen.queryByRole('button', { name: /Open elsewhere/ })).toBeNull();
  });
});

describe('Sources fold', () => {
  const sources = [
    { label: 'NW-0001', title: 'Draft · Combinatorics', snippet: 'by A. Author', path: '/problem/p-1' },
    { label: 'NW-0002', title: 'Ready · Algebra', snippet: '', path: '/problem/p-2' },
  ];

  it('folds sources until asked and shows title and hostname rows', () => {
    const rows = [
      ...sources,
      { label: 'docs.astro.build', title: 'Install Astro', path: 'https://docs.astro.build/install' },
    ];
    render(<SourcesFold sources={rows} />);
    expect(screen.queryByText('Draft · Combinatorics')).toBeNull();
    const trigger = screen.getByRole('button', { name: 'Used 3 sources' });
    expect(trigger.querySelector('[data-slot="badge"]')).toBeNull();
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Draft · Combinatorics')).toBeTruthy();
    expect(screen.getByText('NW-0001')).toBeTruthy();
    expect(screen.queryByText('by A. Author')).toBeNull();
    const internalLink = screen.getByRole('link', { name: /Draft · Combinatorics/ });
    expect(internalLink.getAttribute('href')).toBe('/problem/p-1');
    expect(internalLink.getAttribute('target')).toBeNull();
    const externalLink = screen.getByRole('link', { name: /Install Astro/ });
    expect(externalLink.getAttribute('href')).toBe('https://docs.astro.build/install');
    expect(externalLink.getAttribute('target')).toBe('_blank');
    expect(externalLink.getAttribute('rel')).toContain('noopener');
    expect(externalLink.textContent).toContain('docs.astro.build');
    expect(externalLink.textContent).toContain('(opens in a new tab)');
  });

  it('renders nothing without sources', () => {
    const { container } = render(<SourcesFold sources={[]} />);
    expect(container.innerHTML).toBe('');
  });

  it('keeps stored titles and counts every row beyond five', () => {
    const rows = [
      {
        label: 'HMMT 2001',
        title: 'HMMT 2001 February 2001 — Guts #15',
        path: 'https://hmmt-archive.s3.amazonaws.com/problems.pdf',
      },
      ...Array.from({ length: 6 }, (_, index) => ({
        label: `NW-000${index + 1}`,
        title: `Draft ${index + 1}`,
        path: `/problem/p-${index + 1}`,
      })),
    ];
    render(<SourcesFold sources={rows} />);
    const trigger = screen.getByRole('button', { name: 'Used 7 sources' });
    fireEvent.click(trigger);
    expect(screen.getAllByRole('link')).toHaveLength(7);
    expect(screen.getByText('HMMT 2001 February 2001 — Guts #15')).toBeTruthy();
    const hmmt = screen.getByRole('link', { name: /HMMT 2001 February 2001/ });
    expect(hmmt.textContent).toContain('hmmt-archive.s3.amazonaws.com');
    expect(hmmt.getAttribute('target')).toBe('_blank');
  });
});

describe('Scout is /scout and /inbox/scout still lands', () => {
  it('registers /scout and keeps the rail entry on it', () => {
    expect(V2_ROUTES.some((route) => route.path === '/scout')).toBe(true);
    const scout = NAV_ITEMS.find((item) => item.id === 'scout');
    expect(scout.to).toBe('/scout');
  });
});

describe('Accepting a memory card', () => {
  it('creates the note, records the decision and disables the card', async () => {
    const proposal = { type: 'memory', kind: 'about', key: 'present-tense', value: 'I write in present tense.' };
    api.get.mockImplementation(async (url) => {
      if (url === '/ai/scout/threads') {
        return { data: { threads: [{ id: 't-1', title: 'Notes', summaryThroughTurn: 0 }], cap: 20 } };
      }
      if (url === '/ai/scout/memories') return { data: { memories: [], settings: {} } };
      if (url.startsWith('/ai/scout/threads/')) {
        return {
          data: {
            thread: {
              id: 't-1',
              title: 'Notes',
              summaryThroughTurn: 0,
              messages: [
                { id: 'm-1', role: 'user', content: 'remember this', trace: {}, actions: {} },
                {
                  id: 'm-2',
                  role: 'assistant',
                  content: 'I can remember that note.',
                  trace: { skill: 'chat', proposal: 'memory', payload: proposal },
                  actions: {},
                },
              ],
            },
          },
        };
      }
      if (url === '/ai/scout/health') return { data: { waiting: 0 } };
      throw new Error(`unexpected GET ${url}`);
    });
    api.post.mockResolvedValue({ data: { success: true, memory: { id: 'mem-1' } } });
    api.patch.mockResolvedValue({ data: { success: true, actions: { 'm-2:0': { decision: 'accept' } } } });

    render(
      <MemoryRouter initialEntries={['/scout?thread=t-1']}>
        <ScoutPage />
      </MemoryRouter>
    );

    const accept = await screen.findByRole('button', { name: /^Remember$/ });
    fireEvent.click(accept);

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/ai/scout/memories', {
        kind: 'about',
        key: 'present-tense',
        value: 'I write in present tense.',
      })
    );
    expect(api.patch).toHaveBeenCalledWith('/ai/scout/messages/m-2/actions', {
      proposalId: 'm-2:0',
      decision: 'accept',
    });
    await waitFor(() => expect(screen.getByRole('button', { name: /^Done$/ }).disabled).toBe(true));
  });
});
