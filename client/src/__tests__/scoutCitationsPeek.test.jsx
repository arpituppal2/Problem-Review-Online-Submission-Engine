// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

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
import { ProseHtml } from '../v2/scout/ScoutCitations.jsx';
import { linkifyProblemPaths } from '../v2/scout/ScoutTranscript.jsx';
import { formatDiscussionMarkdown } from '../lib/discussionMarkdown.js';

const problem = {
  id: 'p-cp-4',
  displayId: 'CP-0004',
  latex: 'Find the number of ordered pairs.',
  stage: 'Ready',
  eloRating: 1520,
  tags: ['Combinatorics'],
  author: { id: 'u2', firstName: 'Jordan', lastName: 'Lee' },
};

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockImplementation((url) => {
    if (url === '/problems/p-cp-4') return Promise.resolve({ data: problem });
    return Promise.resolve({ data: [] });
  });
});

afterEach(cleanup);

describe('Scout inline problem citations', () => {
  it('opens the shared problem preview when an inline citation pill is clicked', async () => {
    const sources = [{ label: 'CP-0004', title: 'Duplicate problem', path: '/problem/p-cp-4' }];
    const html = formatDiscussionMarkdown('See CP-0004 [CP-0004](/problem/p-cp-4).');
    render(
      <MemoryRouter initialEntries={['/scout']}>
        <ProblemPeekProvider>
          <ProseHtml html={html} sources={sources} />
        </ProblemPeekProvider>
      </MemoryRouter>
    );

    expect(screen.queryByText('CP-0004', { selector: 'code' })).toBeNull();
    const prose = document.querySelector('.scout-prose');
    expect((prose.textContent.match(/CP-0004/g) || []).length).toBe(1);
    const trigger = screen.getByRole('button', { name: /Source 1: CP-0004/ });
    fireEvent.click(trigger);

    const dialog = await screen.findByRole('dialog');
    expect(api.get).toHaveBeenCalledWith('/problems/p-cp-4');
    await waitFor(() => expect(dialog.textContent).toContain('Find the number of ordered pairs.'));
    expect(dialog.textContent).toContain('CP-0004');
  });

  it('renders a raw fix path as a link to Fix CODE', () => {
    const sources = [{ label: 'JL-0004', title: 'Needs Review', path: '/problem/I-0036/fix' }];
    expect(linkifyProblemPaths('Fix JL-0004 here: /problem/I-0036/fix.', sources))
      .toBe('[Fix JL-0004](/problem/I-0036/fix).');
    expect(linkifyProblemPaths('Open /problem/I-0036/fix.', sources))
      .toBe('Open [Fix JL-0004](/problem/I-0036/fix).');
    const html = formatDiscussionMarkdown(linkifyProblemPaths('Fix JL-0004 here: /problem/I-0036/fix.', sources));
    expect(html).toContain('href="/problem/I-0036/fix"');
    expect(html).toContain('>Fix JL-0004</a>');
    expect(html).not.toContain('here:');
  });
});
