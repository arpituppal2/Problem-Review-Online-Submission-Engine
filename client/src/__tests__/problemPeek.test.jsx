// @vitest-environment jsdom
//
// Clicking a problem in Inventory or Archive opens its preview sheet again:
// statement and metadata, Go to problem / Review problem, and never the
// solution. Library rows are exams and still open their own page.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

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

import Inventory from '../v2/pages/Inventory.jsx';
import Archive from '../v2/pages/Archive.jsx';
import ProblemPeek from '../v2/components/ProblemPeek.jsx';

const liveProblem = {
  id: 'p1',
  displayId: 'PE-0001',
  latex: 'Find the last two digits of $7^{2026}$.',
  stage: 'Ready',
  eloRating: 1420,
  tags: ['Number Theory'],
  author: { id: 'u2', firstName: 'Peek', lastName: 'Author' },
  createdAt: '2026-11-01T10:00:00Z',
};

const archivedProblem = {
  ...liveProblem,
  id: 'p2',
  displayId: 'PE-0002',
  latex: 'A retired problem about $x^2 + y^2 = 25$.',
  stage: 'Archived',
  archiveReason: 'Retired',
  archivedAt: '2026-10-01T10:00:00Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockImplementation((url) => {
    if (url === '/problems') return Promise.resolve({ data: [liveProblem] });
    if (url === '/problems?stage=Archived') {
      return Promise.resolve({ data: [archivedProblem] });
    }
    return Promise.resolve({ data: [] });
  });
});

afterEach(cleanup);

const renderAt = (path, element, routePath = path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={routePath} element={element} />
        <Route path="/problem/:id" element={<div>Problem record</div>} />
        <Route path="/review/:id" element={<div>Review desk</div>} />
        <Route path="/review/:id/edit" element={<div>Review editor</div>} />
        <Route path="/exams/:id" element={<div>Exam page</div>} />
      </Routes>
    </MemoryRouter>
  );

describe('problem preview sheet', () => {
  it('never paints source images or TikZ in the row or the preview sheet', async () => {
    const mediaProblem = {
      ...liveProblem,
      id: 'p3',
      displayId: 'PE-0003',
      latex:
        'Find the shaded area.\\n![hexagon](data:image/png;base64,iVBORw0KGgo=)' +
        '\\n\\includegraphics[width=3in]{hexagon.png}' +
        '\\n\\begin{tikzpicture}\\draw (0,0)--(1,1);\\end{tikzpicture}' +
        '\\nGive the answer in square centimetres.',
    };
    api.get.mockImplementation((url) => {
      if (url === '/problems') return Promise.resolve({ data: [mediaProblem] });
      return Promise.resolve({ data: [] });
    });

    renderAt('/inventory', <Inventory />);

    const code = await screen.findByText('PE-0003');
    const row = code.closest('.v2-invx-row');
    expect(row.textContent).toContain('Find the shaded area.');
    expect(row.textContent).toContain('Give the answer in square centimetres.');
    expect(row.textContent).not.toMatch(/data:image|includegraphics|tikzpicture/);

    fireEvent.click(row);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Find the shaded area.');
    expect(dialog.textContent).not.toMatch(/data:image|includegraphics|tikzpicture/);
  });

  it('prefers the derived display status over the stored problem stage', async () => {
    renderAt(
      '/picker',
      <ProblemPeek
        problem={{ ...liveProblem, stage: 'Needs Review', _displayStatus: 'Endorsed' }}
        onClose={() => {}}
      />
    );

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Endorsed')).toBeTruthy();
    expect(within(dialog).queryByText('Needs Review')).toBeNull();
  });

  it('replaces the review action with a caller-provided exam action', async () => {
    const onAdd = vi.fn();
    renderAt(
      '/picker',
      <ProblemPeek
        problem={liveProblem}
        onClose={() => {}}
        action={{ label: 'Add to Exam', onClick: onAdd }}
      />
    );

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: /Review problem/ })).toBeNull();
    const add = within(dialog).getByRole('button', { name: 'Add to Exam' });
    expect(add).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: /Version history/ })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: /Go to problem/ })).toBeTruthy();
    fireEvent.click(add);
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it('opens from an inventory row with both actions and no solution', async () => {
    renderAt('/inventory', <Inventory />);

    const code = await screen.findByText('PE-0001');
    fireEvent.click(code.closest('.v2-invx-row'));

    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByRole('button', { name: /Close problem preview/ })
    ).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: /^Close$/ })).toBeNull();
    expect(dialog.textContent).not.toMatch(/edit diagram/i);
    expect(within(dialog).getByRole('button', { name: /Go to problem/ })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: /Review problem/ })).toBeTruthy();
    expect(dialog.textContent).toContain('Find the last two digits of $7^{2026}$.');
    expect(dialog.textContent).toContain('Number Theory');
    expect(dialog.textContent).toContain('1,420 Elo');
    expect(
      within(dialog).getByRole('link', { name: 'Peek Author' }).getAttribute('href')
    ).toBe('/users/u2');
    expect(dialog.textContent).not.toMatch(/solution/i);
    expect(dialog.textContent).not.toMatch(/answer/i);

    fireEvent.click(within(dialog).getByRole('button', { name: /Go to problem/ }));
    expect(await screen.findByText('Problem record')).toBeTruthy();
  });

  it('dismisses from the top-right close icon', async () => {
    renderAt('/inventory', <Inventory />);

    const code = await screen.findByText('PE-0001');
    fireEvent.click(code.closest('.v2-invx-row'));

    const dialog = await screen.findByRole('dialog');
    fireEvent.click(
      within(dialog).getByRole('button', { name: /Close problem preview/ })
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('recognizes a review that only carries the reviewer object', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/problems') return Promise.resolve({ data: [liveProblem] });
      if (url === '/feedback/problem/p1') {
        return Promise.resolve({
          data: [{ id: 'fb1', reviewer: { id: 'u1', firstName: 'Peek', lastName: 'Reviewer' } }],
        });
      }
      return Promise.resolve({ data: [] });
    });

    renderAt('/inventory', <Inventory />);

    const code = await screen.findByText('PE-0001');
    fireEvent.click(code.closest('.v2-invx-row'));

    const dialog = await screen.findByRole('dialog');
    const view = await within(dialog).findByRole('button', { name: /View your review/ });
    expect(view).toBeTruthy();
    fireEvent.click(view);
    expect(await screen.findByText('Review desk')).toBeTruthy();
  });

  it('offers no review action on a problem the viewer wrote', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/problems') {
        return Promise.resolve({
          data: [
            {
              ...liveProblem,
              author: { id: 'u1', firstName: 'Peek', lastName: 'Manager' },
            },
          ],
        });
      }
      return Promise.resolve({ data: [] });
    });

    renderAt('/inventory', <Inventory />);

    const code = await screen.findByText('PE-0001');
    fireEvent.click(code.closest('.v2-invx-row'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: /Review problem/ })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /View review/ })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /Testsolve/ })).toBeNull();
    expect(within(dialog).getByRole('button', { name: /Go to problem/ })).toBeTruthy();
  });

  it('shows recent versions, comments and review notes without answer fields', async () => {
    const detailedProblem = {
      ...liveProblem,
      _canSeeSolution: true,
      feedbacks: [
        {
          id: 'fb1',
          userId: 'u3',
          user: { id: 'u3', firstName: 'Rae', lastName: 'Reviewer' },
          feedback: 'Could the modular reduction be explained more clearly?',
          ratings: { creativity: 7, quality: 8, difficulty: 6 },
          resolved: false,
          resolutionStatus: 'fixed',
          authorReply: 'Added a line explaining the reduction.',
          answer: 'TOP-SECRET-ANSWER',
          work: 'TOP-SECRET-WORK',
        },
        {
          id: 'fb2',
          userId: 'u4',
          user: { id: 'u4', firstName: 'Sam' },
          feedback: 'Worth keeping after a second pass.',
          ratings: { difficulty: 4 },
          isEndorsement: true,
          answer: 'ANOTHER-SECRET',
          work: 'ANOTHER-WORK',
        },
      ],
    };
    api.get.mockImplementation((url) => {
      if (url === '/problems') return Promise.resolve({ data: [detailedProblem] });
      if (url === '/feedback/problem/p1') {
        return Promise.resolve({ data: detailedProblem.feedbacks });
      }
      if (url === '/problems/p1/revisions') {
        return Promise.resolve({
          data: [
            {
              id: 'r2',
              version: 2,
              createdAt: '2026-11-02T10:00:00Z',
              user: { id: 'u2', firstName: 'Peek', lastName: 'Author' },
            },
            {
              id: 'r1',
              version: 1,
              createdAt: '2026-11-01T10:00:00Z',
              user: { id: 'u2', firstName: 'Peek', lastName: 'Author' },
            },
          ],
        });
      }
      if (url === '/problems/p1/comments') {
        return Promise.resolve({
          data: [
            {
              id: 'c1',
              createdAt: '2026-11-03T10:00:00Z',
              user: { id: 'u5', firstName: 'Casey', lastName: 'Commenter' },
              body: 'I checked the edge case as well.',
              replies: [
                {
                  id: 'c2',
                  createdAt: '2026-11-03T11:00:00Z',
                  user: { id: 'u2', firstName: 'Peek', lastName: 'Author' },
                  body: 'Good catch, I will tighten that sentence.',
                  replies: [],
                },
              ],
            },
          ],
        });
      }
      return Promise.resolve({ data: [] });
    });

    renderAt('/inventory', <Inventory />);
    const code = await screen.findByText('PE-0001');
    fireEvent.click(code.closest('.v2-invx-row'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'History' })).toBeTruthy();
    expect(await within(dialog).findByText('v2')).toBeTruthy();
    expect(within(dialog).getByText('Casey Commenter')).toBeTruthy();
    expect(within(dialog).getByText('I checked the edge case as well.')).toBeTruthy();
    expect(within(dialog).getByText('Good catch, I will tighten that sentence.')).toBeTruthy();
    expect(within(dialog).getByText('Could the modular reduction be explained more clearly?')).toBeTruthy();
    expect(within(dialog).getByText('Added a line explaining the reduction.')).toBeTruthy();
    expect(within(dialog).getByText('7/10')).toBeTruthy();
    expect(within(dialog).getByText('8/10')).toBeTruthy();
    expect(within(dialog).getByText('6/10')).toBeTruthy();
    expect(within(dialog).getByText('4/10')).toBeTruthy();
    expect(within(dialog).getByText('Resolved')).toBeTruthy();
    expect(within(dialog).getByText('Endorsed')).toBeTruthy();
    expect(within(dialog).getByText('Worth keeping after a second pass.')).toBeTruthy();
    expect(dialog.textContent).not.toMatch(/TOP-SECRET|ANOTHER-SECRET|ANOTHER-WORK/);
  });

  it('opens from an archived row and keeps the archive reason', async () => {
    renderAt('/archive', <Archive />);

    expect(screen.queryByLabelText(/Search archive/i)).toBeNull();
    const code = await screen.findByText('PE-0002');
    const row = code.closest('.v2-archive-row');
    const rowTitle = row.querySelector('.v2-archive-title');
    expect(rowTitle.textContent).toContain('$x^2 + y^2 = 25$');
    expect(rowTitle.textContent).not.toContain('…');
    fireEvent.click(row);

    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('A retired problem about $x^2 + y^2 = 25$.');
    expect(dialog.textContent).toContain('Archived: Retired');
    // An archived problem is out of circulation: no review or testsolve action.
    expect(within(dialog).queryByRole('button', { name: /Review problem/ })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /View review/ })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /Testsolve/ })).toBeNull();
    expect(within(dialog).getByRole('button', { name: /Go to problem/ })).toBeTruthy();
  });

  it('still opens a library exam row as an exam, not a problem preview', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/problems') return Promise.resolve({ data: [liveProblem] });
      if (url === '/problems?stage=Archived') {
        return Promise.resolve({ data: [archivedProblem] });
      }
      if (url === '/exams') {
        return Promise.resolve({
          data: [
            {
              id: 'e1',
              shortCode: 'EX-1',
              name: 'Peek Invitational',
              lifecycle: 'Published',
              publishedAt: '2026-09-01T10:00:00Z',
            },
          ],
        });
      }
      return Promise.resolve({ data: [] });
    });

    renderAt('/archive?tab=library', <Archive />, '/archive');

    const title = await screen.findByText('Peek Invitational');
    fireEvent.click(title.closest('.v2-archive-row'));
    expect(await screen.findByText('Exam page')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
