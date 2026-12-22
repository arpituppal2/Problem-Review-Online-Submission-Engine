// @vitest-environment jsdom
//
// Fix is the same desk as Write at a later moment: a draggable split, auto-sized
// Problem and Solution boxes, a flat preview, and a review rail that tags each
// note instead of crossing it out. Commit asks which of those notes it closes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

expect.extend(jestDomMatchers);
afterEach(cleanup);

// jsdom has no media-query engine; the page only needs to know it is on a
// desktop, so the listener API can be inert here.
if (typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/scoutPrefs.js', () => ({
  scoutUiEnabled: () => false,
  scoutEnabledForUser: () => false,
}));
vi.mock('../components/latex/LatexEditor.jsx', () => ({
  default: ({ value, onChange, label, placeholder }) => (
    <textarea
      aria-label={label}
      placeholder={placeholder}
      value={value || ''}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));
vi.mock('../components/KatexRenderer.jsx', () => ({
  default: ({ latex }) => <span>{latex}</span>,
}));
vi.mock('../v2/components/PropertyBar.jsx', () => ({
  TagInput: ({ value = [], onChange }) => (
    <input
      aria-label="Tags"
      value={value.join(', ')}
      onChange={(event) =>
        onChange(
          event.target.value
            .split(',')
            .map((tag) => tag.trim())
            .filter(Boolean)
        )
      }
    />
  ),
}));

import Fix from '../v2/pages/Fix.jsx';

const problem = {
  id: 'p1',
  displayId: 'FD-0001',
  latex: 'For a positive integer $n$, find $x_{2026}$.',
  answer: '1',
  solution: 'The orbit reaches 1.',
  difficulty: '7',
  topics: ['Algebra', 'Number Theory'],
  stage: 'Needs Review',
  usageCount: 0,
  updatedAt: '2026-11-10T08:00:00Z',
  feedbacks: [
    {
      id: 'fb-open',
      userId: 'u2',
      user: { id: 'u2', firstName: 'Ben', lastName: 'Okafor' },
      feedback: 'The key checks out, but the statement needs a domain.',
      resolved: false,
      createdAt: '2026-11-09T10:00:00Z',
    },
    {
      id: 'fb-resolved',
      userId: 'u3',
      user: { id: 'u3', firstName: 'Chloe', lastName: 'Park' },
      feedback: 'Solved as 1.',
      resolved: true,
      createdAt: '2026-11-08T10:00:00Z',
    },
    {
      id: 'fb-endorsed',
      userId: 'u1',
      user: { id: 'u1', firstName: 'Alice', lastName: 'Chen' },
      feedback: 'Clean statement and a complete key.',
      isEndorsement: true,
      resolved: false,
      createdAt: '2026-11-07T10:00:00Z',
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockImplementation((url) => {
    if (url === '/problems/p1') return Promise.resolve({ data: problem });
    if (url === '/problems/p1/transitions') {
      return Promise.resolve({ data: { stage: 'Needs Review', requirement: '', allowed: [], transitions: [] } });
    }
    if (url === '/feedback/problem/p1/attempt-stats') {
      return Promise.resolve({ data: { attempts: 0, solved: 0, wrongAnswers: [] } });
    }
    return Promise.resolve({ data: [] });
  });
  api.put.mockResolvedValue({ data: { success: true } });
});

const renderFix = () =>
  render(
    <MemoryRouter initialEntries={['/problem/p1/fix']}>
      <Routes>
        <Route path="/problem/:id/fix" element={<Fix />} />
        <Route path="/problem/:id" element={<div>Problem record</div>} />
      </Routes>
    </MemoryRouter>
  );

describe('Fix desk', () => {
  it('puts Expand Feedback next to the stage in the top status row', async () => {
    const { container } = renderFix();
    const feedback = await screen.findByRole('button', { name: 'Expand Feedback' });
    const statebar = screen.getByRole('group', { name: 'Problem state' });
    const stage = within(statebar).getByText('Needs Review');

    expect(statebar).toContainElement(feedback);
    expect(stage.nextElementSibling).toContainElement(feedback);
    expect(container.querySelector('.v2-write__actions')).not.toContainElement(feedback);
  });

  it('uses the same split and resizable boxes as Write', async () => {
    const { container } = renderFix();

    expect(
      await screen.findByRole('separator', { name: 'Resize editor and preview' })
    ).toHaveClass('v2-write__split');

    const problemGrip = screen.getByRole('separator', { name: 'Resize Problem editor' });
    const solutionGrip = screen.getByRole('separator', { name: 'Resize Solution editor' });
    expect(problemGrip).toHaveAttribute('aria-valuenow', '140');
    expect(solutionGrip).toHaveAttribute('aria-valuenow', '140');

    fireEvent.keyDown(problemGrip, { key: 'ArrowDown' });
    expect(problemGrip).toHaveAttribute('aria-valuenow', '156');

    const frames = container.querySelectorAll('.v2-write__editor-frame');
    expect(frames[0].style.getPropertyValue('--write-box-height')).toBe('156px');
    expect(frames[1].style.getPropertyValue('--write-box-height')).toBe('140px');

    const cards = container.querySelectorAll('.v2-write__preview-card');
    expect(cards[0].style.getPropertyValue('--write-box-height')).toBe('156px');
    expect(cards[2].style.getPropertyValue('--write-box-height')).toBe('140px');

    const metaRow = container.querySelector('.v2-fix__meta-row');
    const sheet = container.querySelector('.v2-write__sheet');
    expect(sheet.contains(metaRow)).toBe(false);
    expect(metaRow.parentElement).toHaveClass('v2-fix-page');
    expect(metaRow.previousElementSibling).toBe(sheet);
  });

  it('tags every review and folds resolved notes away', async () => {
    renderFix();
    fireEvent.click(await screen.findByRole('button', { name: 'Expand Feedback' }));
    const rail = await screen.findByRole('region', { name: 'Feedback' });

    expect(within(rail).getByText('Open')).toBeInTheDocument();
    expect(within(rail).getByText('Resolved')).toBeInTheDocument();
    expect(within(rail).getByText('Endorsed')).toBeInTheDocument();
    expect(rail.querySelector('input[type="checkbox"]')).toBeNull();
    expect(rail.textContent).not.toMatch(/use these as notes/i);

    // The open note is the working set; resolved and endorsed arrive folded.
    expect(within(rail).getByText(/needs a domain/i)).toBeInTheDocument();
    expect(within(rail).queryByText('Solved as 1.')).toBeNull();

    fireEvent.click(within(rail).getByText('Resolved').closest('button'));
    expect(within(rail).getByText('Solved as 1.')).toBeInTheDocument();
  });

  it('asks which reviews the commit fixes in a centered dialog', async () => {
    renderFix();
    await screen.findByRole('separator', { name: 'Resize editor and preview' });

    fireEvent.click(await screen.findByRole('button', { name: 'Expand Feedback' }));
    const feedback = await screen.findByRole('dialog', { name: 'Feedback' });
    fireEvent.click(within(feedback).getByRole('button', { name: 'Commit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Commit changes' });

    expect(dialog.closest('.v2-scrim')).not.toBeNull();
    expect(within(dialog).getByText('Did you fix any of these?')).toBeInTheDocument();
    expect(within(dialog).getAllByRole('checkbox')).toHaveLength(1);

    fireEvent.click(within(dialog).getByRole('checkbox'));
    expect(
      within(dialog).getByRole('button', { name: 'Commit & resolve 1' })
    ).toBeInTheDocument();
  });

  it('shows and posts comments in the expanded feedback popup', async () => {
    const existing = {
      id: 'c1',
      body: 'Can we assume positive integers?',
      user: { id: 'u4', firstName: 'Dana', lastName: 'Lee' },
      createdAt: '2026-11-10T10:00:00Z',
      replies: [],
    };
    const created = {
      id: 'c2',
      body: 'Yes, positive integers.',
      user: { id: 'u1', firstName: 'Alice', lastName: 'Chen' },
      createdAt: '2026-11-11T10:00:00Z',
      replies: [],
    };
    api.get.mockImplementation((url) => {
      if (url === '/problems/p1') return Promise.resolve({ data: problem });
      if (url === '/problems/p1/comments') return Promise.resolve({ data: [existing] });
      if (url === '/feedback/problem/p1/attempt-stats') {
        return Promise.resolve({ data: { attempts: 0, solved: 0, wrongAnswers: [] } });
      }
      return Promise.resolve({ data: [] });
    });
    api.post.mockResolvedValue({ data: created });

    renderFix();
    fireEvent.click(await screen.findByRole('button', { name: 'Expand Feedback' }));
    const dialog = await screen.findByRole('dialog', { name: 'Feedback' });
    fireEvent.click(within(dialog).getByRole('tab', { name: /Comments/ }));

    expect(
      await within(dialog).findByText('Can we assume positive integers?')
    ).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText('New comment'), {
      target: { value: 'Yes, positive integers.' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Post comment' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/problems/p1/comments', {
        body: 'Yes, positive integers.',
      })
    );
    expect(await within(dialog).findByText('Yes, positive integers.')).toBeInTheDocument();
  });

  it('applies a Scout edit carried in router state after the problem loads', async () => {
    render(
      <MemoryRouter
        initialEntries={[{
          pathname: '/problem/p1/fix',
          state: {
            scoutApplyProposal: {
              type: 'problem-edit',
              proposalId: 'm-2:0',
              fields: {
                statement: 'Scout statement about $n$.',
                solution: 'Scout solution.',
                answer: '9',
                difficulty: 4,
                tags: ['Geometry'],
              },
            },
          },
        }]}
      >
        <Routes>
          <Route path="/problem/:id/fix" element={<Fix />} />
        </Routes>
      </MemoryRouter>
    );

    const statementEditor = await screen.findByLabelText('Problem');
    await waitFor(() => expect(statementEditor).toHaveValue('Scout statement about $n$.'));
    expect(screen.getByLabelText('Solution')).toHaveValue('Scout solution.');
    expect(screen.getByLabelText('Answer')).toHaveValue('9');
    expect(screen.getByLabelText('Difficulty')).toHaveValue('4');
    expect(screen.getByLabelText('Tags')).toHaveValue('Geometry');
  });

  it('keeps an applied Scout edit when Resolve reports is clicked on Fix', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/problems/p1') return Promise.resolve({ data: problem });
      if (url === '/problems/p1/transitions') {
        return Promise.resolve({
          data: {
            stage: 'Needs Review',
            requirement: '',
            allowed: ['feedback.resolve'],
            transitions: [{ id: 'feedback.resolve', label: 'Resolve reports' }],
          },
        });
      }
      if (url === '/feedback/problem/p1/attempt-stats') {
        return Promise.resolve({ data: { attempts: 0, solved: 0, wrongAnswers: [] } });
      }
      return Promise.resolve({ data: [] });
    });

    render(
      <MemoryRouter
        initialEntries={[{
          pathname: '/problem/p1/fix',
          state: {
            scoutApplyProposal: {
              type: 'problem-edit',
              proposalId: 'm-3:0',
              fields: {
                statement: 'Scout statement about $n$.',
                solution: 'Scout solution with the double factorial defined.',
                answer: '9',
                difficulty: 4,
                tags: ['Geometry'],
              },
            },
          },
        }]}
      >
        <Routes>
          <Route path="/problem/:id/fix" element={<Fix />} />
          <Route path="/problem/:id" element={<div>Problem record</div>} />
        </Routes>
      </MemoryRouter>
    );

    const statementEditor = await screen.findByLabelText('Problem');
    await waitFor(() => expect(statementEditor).toHaveValue('Scout statement about $n$.'));

    fireEvent.click(await screen.findByRole('button', { name: 'Resolve reports' }));

    const dialog = await screen.findByRole('dialog', { name: 'Commit changes' });
    expect(within(dialog).getByText(/needs a domain/i)).toBeInTheDocument();
    expect(statementEditor).toHaveValue('Scout statement about $n$.');
    expect(screen.getByLabelText('Solution')).toHaveValue(
      'Scout solution with the double factorial defined.'
    );
    expect(screen.getByLabelText('Answer')).toHaveValue('9');
    expect(screen.getByLabelText('Difficulty')).toHaveValue('4');
    expect(screen.getByLabelText('Tags')).toHaveValue('Geometry');
    expect(api.get.mock.calls.filter(([url]) => url === '/problems/p1')).toHaveLength(1);

    fireEvent.click(within(dialog).getByRole('checkbox'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Commit & resolve 1' }));
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith(
        '/problems/p1',
        expect.objectContaining({
          latex: 'Scout statement about $n$.',
          solution: 'Scout solution with the double factorial defined.',
          answer: '9',
          difficulty: '4',
          quality: '4',
          topics: ['Geometry'],
          scoutAssisted: true,
        })
      )
    );
    expect(api.put).toHaveBeenCalledWith('/feedback/fb-open/resolve', {
      comment: 'Addressed in editor',
    });
  });

});
