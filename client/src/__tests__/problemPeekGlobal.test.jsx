// @vitest-environment jsdom
//
// Problem links anywhere in the app open the shared preview sheet instead of
// navigating; "Go to problem" is the way through, and modified clicks still
// navigate normally.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn() }));
vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { id: 'u1', name: 'Peek Manager', initials: 'PM' } }),
}));
vi.mock('../utils/DemoContext.jsx', () => ({
  useDemo: () => ({ isDemo: false }),
  useOptionalDemo: () => ({ isDemo: false }),
}));
vi.mock('../components/KatexRenderer.jsx', () => ({
  default: ({ latex }) => <span>{latex}</span>,
}));
vi.mock('../v2/components/UserLink.jsx', () => ({
  default: ({ name }) => <span>{name}</span>,
}));

import { ProblemPeekProvider } from '../v2/components/ProblemPeek.jsx';
import { InlineCitationSource } from '../components/ai-elements/inline-citation.jsx';
import { formatDiscussionMarkdown } from '../lib/discussionMarkdown.js';

const problem = {
  id: 'p11',
  displayId: 'JL-0003',
  latex: 'A geometric sequence has first term 3 and common ratio 2.',
  stage: 'Draft',
  eloRating: 1500,
  tags: ['Number Theory'],
  author: { id: 'u2', firstName: 'Jordan', lastName: 'Lee' },
};

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockImplementation((url) => {
    if (url === '/problems/JL-0003') return Promise.resolve({ data: problem });
    return Promise.resolve({ data: [] });
  });
});

afterEach(cleanup);

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location">{location.pathname}</span>;
}

const renderAt = () =>
  render(
    <MemoryRouter initialEntries={['/profile']}>
      <ProblemPeekProvider>
        <LocationProbe />
        <Routes>
          <Route
            path="/profile"
            element={<Link to="/problem/JL-0003">JL-0003</Link>}
          />
          <Route path="/problem/:id" element={<div>Problem record</div>} />
        </Routes>
      </ProblemPeekProvider>
    </MemoryRouter>
  );

describe('global problem preview', () => {
  it('opens the peek from a plan problem link without navigating', async () => {
    renderAt();

    fireEvent.click(screen.getByText('JL-0003'));

    const dialog = await screen.findByRole('dialog');
    expect(api.get).toHaveBeenCalledWith('/problems/JL-0003');
    expect(dialog.textContent).toContain('A geometric sequence has first term 3');
    expect(within(dialog).getByRole('button', { name: /Go to problem/ })).toBeTruthy();
    expect(screen.queryByText('Problem record')).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: /Go to problem/ }));
    expect(await screen.findByText('Problem record')).toBeTruthy();
    expect(screen.getByTestId('location').textContent).toBe('/problem/JL-0003');
  });

  it('opens the sheet before the problem request resolves', async () => {
    let settle;
    api.get.mockImplementation((url) => {
      if (url === '/problems/JL-0003') {
        return new Promise((resolve) => {
          settle = () => resolve({ data: problem });
        });
      }
      return Promise.resolve({ data: [] });
    });
    renderAt();

    fireEvent.click(screen.getByText('JL-0003'));

    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Loading problem');
    expect(dialog.textContent).not.toContain('A geometric sequence');

    settle();
    await waitFor(() =>
      expect(dialog.textContent).toContain('A geometric sequence has first term 3')
    );
  });
  it('opens the problem preview from an internal Markdown problem link without a new tab', async () => {
    render(
      <MemoryRouter initialEntries={['/profile']}>
        <ProblemPeekProvider>
          <LocationProbe />
          <div dangerouslySetInnerHTML={{ __html: formatDiscussionMarkdown('See [JL-0003](/problem/JL-0003).') }} />
        </ProblemPeekProvider>
      </MemoryRouter>
    );
    const link = screen.getByRole('link', { name: 'JL-0003' });
    expect(link.getAttribute('target')).toBeNull();
    fireEvent.click(link, { metaKey: true });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.get).not.toHaveBeenCalled();
    fireEvent.click(link);
    const dialog = await screen.findByRole('dialog');
    expect(api.get).toHaveBeenCalledWith('/problems/JL-0003');
    expect(dialog.textContent).toContain('A geometric sequence has first term 3');
    expect(screen.getByTestId('location').textContent).toBe('/profile');
  });

  it('opens the problem preview from an internal citation source link', async () => {
    render(
      <MemoryRouter initialEntries={['/profile']}>
        <ProblemPeekProvider>
          <LocationProbe />
          <InlineCitationSource title="Geometric sequence" url="/problem/JL-0003" label="JL-0003" />
        </ProblemPeekProvider>
      </MemoryRouter>
    );
    const link = screen.getByRole('link', { name: /JL-0003/ });
    expect(link.getAttribute('target')).toBeNull();
    fireEvent.click(link);
    const dialog = await screen.findByRole('dialog');
    expect(api.get).toHaveBeenCalledWith('/problems/JL-0003');
    expect(dialog.textContent).toContain('A geometric sequence has first term 3');
    expect(screen.getByTestId('location').textContent).toBe('/profile');
  });

  it('leaves modified clicks alone', async () => {
    renderAt();

    fireEvent.click(screen.getByText('JL-0003'), { metaKey: true });
    await new Promise((resolve) => setTimeout(resolve, 50));

    // The provider does not intercept ⌘-clicks; the browser opens a new tab.
    expect(api.get).not.toHaveBeenCalledWith('/problems/JL-0003');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
