// @vitest-environment jsdom
// Vitest compiles this test with the classic JSX runtime.
// eslint-disable-next-line no-unused-vars, unused-imports/no-unused-imports
import React from "react";
//
// Answer and Solution warn once before opening on a problem the reader has not
// solved or reviewed. Authors and reviewers who already worked the problem open
// them directly.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn() }));
vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { id: 'u1', name: 'Reveal Tester', initials: 'RT' } }),
}));
vi.mock('../components/KatexRenderer.jsx', () => ({
  default: ({ latex }) => <span>{latex}</span>,
}));

import ProblemDetail from '../v2/pages/ProblemDetail.jsx';
import { clearMyFeedbackCache } from '../components/RevealAnswerSolution.jsx';

const PROBLEM = {
  id: 'p1',
  displayId: 'RE-0001',
  latex: 'What is $6 \\times 7$?',
  answer: '42',
  solution: 'Multiply the two factors.',
  stage: 'Published',
  authorId: 'author-9',
  author: { id: 'author-9', firstName: 'Ada', lastName: 'Author' },
  examType: 'Exact Expression',
  createdAt: '2026-10-01T10:00:00Z',
  _canSeeSolution: true,
};

const UNSOLVED_WITH_REVIEWS = {
  ...PROBLEM,
  _canSeeSolution: false,
  feedbacks: [
    {
      id: 'fb-secret',
      problemId: 'p1',
      userId: 'reviewer-2',
      user: { id: 'reviewer-2', firstName: 'Other', lastName: 'Reviewer', initials: 'OR' },
      feedback: 'Solved as SECRET-ANSWER. The key checks out.',
      isEndorsement: false,
      resolved: true,
      createdAt: '2026-10-03T10:00:00Z',
    },
  ],
};

const REVISION = {
  id: 'rev-p1-1',
  version: 1,
  changes: { latex: { old: '', new: PROBLEM.latex } },
  createdAt: '2026-10-01T10:00:00Z',
  user: { id: 'author-9', firstName: 'Ada', lastName: 'Author', initials: 'AA' },
};

const REVIEWED_PROBLEM = {
  ...PROBLEM,
  feedbacks: [
    {
      id: 'fb1',
      problemId: 'p1',
      userId: 'u1',
      feedback: 'Clear and correct.',
      isEndorsement: false,
      resolved: false,
      createdAt: '2026-10-02T10:00:00Z',
    },
  ],
};

const AUTHOR_WITH_FOUR_REVIEWS = {
  ...PROBLEM,
  authorId: 'u1',
  author: { id: 'u1', firstName: 'Reveal', lastName: 'Tester', initials: 'RT' },
  feedbacks: [
    {
      id: 'fb-a',
      problemId: 'p1',
      userId: 'reviewer-a',
      feedback: 'Solved as 289. The key checks out.',
      resolved: true,
      ratings: { creativity: 7, quality: 6, difficulty: 8 },
      attempt: {
        answer: '289',
        work: 'Checked the congruences and squared 17.',
        score: 1,
        status: 'graded',
      },
      createdAt: '2026-10-03T10:00:00Z',
    },
    {
      id: 'fb-b',
      problemId: 'p1',
      userId: 'reviewer-b',
      feedback: 'The statement is fine, but my arithmetic slipped.',
      resolved: false,
      ratings: { creativity: 5, quality: 8, difficulty: 6 },
      attempt: {
        answer: '41',
        work: 'Tested the first two residues and stopped early.',
        score: 0.2,
        status: 'graded',
      },
      createdAt: '2026-10-04T10:00:00Z',
    },
    {
      id: 'fb-c',
      problemId: 'p1',
      userId: 'reviewer-c',
      feedback: 'Clean solve.',
      resolved: true,
      ratings: { creativity: 9, quality: 7, difficulty: 5 },
      attempt: { answer: '289', work: 'CRT then a square check.', score: 1, status: 'graded' },
      createdAt: '2026-10-05T10:00:00Z',
    },
    {
      id: 'fb-d',
      problemId: 'p1',
      userId: 'reviewer-d',
      feedback: 'Could not finish.',
      resolved: false,
      ratings: { creativity: 7, quality: 7, difficulty: 9 },
      attempt: { answer: '79', work: 'Found one residue class only.', score: 0, status: 'graded' },
      createdAt: '2026-10-06T10:00:00Z',
    },
  ],
};

const mockProblemAndFeedback = (feedback) => {
  api.get.mockImplementation((url) => {
    if (url === '/problems/p1') return Promise.resolve({ data: PROBLEM });
    if (url === '/feedback/my-feedback') return Promise.resolve({ data: feedback });
    return Promise.resolve({ data: [] });
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  clearMyFeedbackCache();
  mockProblemAndFeedback([]);
});

afterEach(cleanup);

function ReviewDestination() {
  const location = useLocation();
  return <div>Review desk {location.pathname}</div>;
}

const renderDetail = () =>
  render(
    <MemoryRouter initialEntries={['/problem/p1']}>
      <Routes>
        <Route path="/problem/:id" element={<ProblemDetail />} />
        <Route path="/review/:id" element={<ReviewDestination />} />
      </Routes>
    </MemoryRouter>
  );

describe('problem detail reveal guard', () => {
  it('warns before showing the answer to a problem the reader has not solved', async () => {
    renderDetail();

    fireEvent.click(await screen.findByRole('button', { name: /^Answer/ }));
    expect(await screen.findByText(/haven't solved this problem yet/i)).toBeTruthy();
    expect(screen.queryByText('42')).toBeNull();

    const reveal = screen.getByRole('button', { name: 'Reveal anyway' });
    const keepHidden = screen.getByRole('button', { name: 'Keep it hidden' });
    expect(reveal.classList.contains('v2-btn')).toBe(true);
    expect(reveal.classList.contains('v2-btn--primary')).toBe(true);
    expect(keepHidden.classList.contains('v2-btn')).toBe(true);
    expect(keepHidden.classList.contains('v2-btn--quiet')).toBe(true);
    expect(reveal.classList.contains('btn')).toBe(false);

    fireEvent.click(reveal);
    expect(await screen.findByText('42')).toBeTruthy();
    expect(screen.queryByText(/haven't solved this problem yet/i)).toBeNull();
  });

  it('warns once for the solution too, and can be kept hidden', async () => {
    renderDetail();

    fireEvent.click(await screen.findByRole('button', { name: /^Solution/ }));
    expect(await screen.findByText(/haven't solved this problem yet/i)).toBeTruthy();
    expect(screen.queryByText('Multiply the two factors.')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Keep it hidden' }));
    expect(screen.queryByText(/haven't solved this problem yet/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^Solution/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Reveal anyway' }));
    expect(await screen.findByText('Multiply the two factors.')).toBeTruthy();
  });

  it('opens without a warning when the reader has already reviewed the problem', async () => {
    mockProblemAndFeedback([{ problemId: 'p1', id: 'fb1' }]);
    renderDetail();

    fireEvent.click(await screen.findByRole('button', { name: /^Answer/ }));
    expect(await screen.findByText('42')).toBeTruthy();
    expect(screen.queryByText(/haven't solved this problem yet/i)).toBeNull();
  });

  it('hides review notes from a reader who has not solved the problem', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/problems/p1') return Promise.resolve({ data: UNSOLVED_WITH_REVIEWS });
      if (url === '/feedback/my-feedback') return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    });
    renderDetail();

    expect(await screen.findByRole('button', { name: /^Answer/ })).toBeTruthy();
    expect(screen.queryByText('Open reviews')).toBeNull();
    expect(screen.queryByText(/SECRET-ANSWER/)).toBeNull();
  });

  it('opens version history without crashing when a diff response is malformed', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/problems/p1') return Promise.resolve({ data: PROBLEM });
      if (url === '/feedback/my-feedback') return Promise.resolve({ data: [] });
      if (url === '/problems/p1/revisions') return Promise.resolve({ data: [REVISION] });
      if (url === '/problems/p1/revisions/1/diff') return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    });
    renderDetail();

    fireEvent.click(await screen.findByRole('button', { name: 'More problem actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Version history/ }));

    expect(await screen.findByRole('dialog', { name: 'Version history' })).toBeTruthy();
    expect(await screen.findByText('Could not compare these revisions.')).toBeTruthy();
  });

  it('does not show the retired Mode property', async () => {
    renderDetail();

    expect(await screen.findByRole('heading', { name: 'Properties' })).toBeTruthy();
    expect(screen.queryByText('Mode')).toBeNull();
    expect(screen.queryByText('Exact Expression')).toBeNull();
  });

  it('offers View review when the reader has already reviewed this problem', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/problems/p1') return Promise.resolve({ data: REVIEWED_PROBLEM });
      if (url === '/feedback/my-feedback') return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    });
    renderDetail();

    const view = await screen.findByRole('button', {
      name: /View your review — open it to make changes/,
    });
    expect(within(view).getByText('View review')).toBeTruthy();
    fireEvent.click(view);
    expect(await screen.findByText('Review desk /review/p1')).toBeTruthy();
  });

  it('shows the author each reviewer’s answer, work, verdict and averaged scores', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/problems/p1') return Promise.resolve({ data: AUTHOR_WITH_FOUR_REVIEWS });
      if (url === '/feedback/my-feedback') return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    });
    const { container } = renderDetail();

    expect(await screen.findByRole('heading', { name: 'Review scores' })).toBeTruthy();
    expect(screen.getByText('4 ratings')).toBeTruthy();
    expect(Array.from(container.querySelectorAll('.v2-pd-rubric-val')).map((node) => node.textContent)).toEqual([
      '7/10',
      '7/10',
      '7/10',
    ]);

    expect(screen.getAllByText('Correct')).toHaveLength(2);
    expect(screen.getAllByText('Incorrect')).toHaveLength(2);
    expect(screen.getAllByText('289')).toHaveLength(2);
    expect(screen.getByText('Checked the congruences and squared 17.')).toBeTruthy();
    expect(screen.getByText('Tested the first two residues and stopped early.')).toBeTruthy();
    expect(screen.getAllByText("Reviewer's work").length).toBeGreaterThan(0);
  });

  it('shows no Testsolve or review action on the author’s own problem', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/problems/p1') {
        return Promise.resolve({
          data: {
            ...PROBLEM,
            authorId: 'u1',
            author: { id: 'u1', firstName: 'Reveal', lastName: 'Tester' },
          },
        });
      }
      if (url === '/feedback/my-feedback') return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    });
    renderDetail();

    expect(await screen.findByRole('button', { name: 'Edit problem' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Testsolve/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Review this problem|View your review/i })).toBeNull();
  });

  it('warns and then fetches the key for a problem the reader has not reviewed', async () => {
    const redacted = { ...PROBLEM, answer: undefined, solution: undefined, _canSeeSolution: false };
    api.get.mockImplementation((url, config) => {
      if (url === '/problems/p1') {
        return Promise.resolve({
          data: config?.params?.reveal
            ? config.params.field === 'solution'
              ? { solution: 'Multiply the two factors.' }
              : { answer: '42' }
            : redacted,
        });
      }
      if (url === '/feedback/my-feedback') return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    });
    renderDetail();

    fireEvent.click(await screen.findByRole('button', { name: /^Answer/ }));
    expect(await screen.findByText(/won't affect your review/i)).toBeTruthy();
    expect(screen.queryByText('42')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Reveal anyway' }));
    expect(await screen.findByText('42')).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith('/problems/p1', { params: { reveal: 1, field: 'answer' } });
  });

  it('offers no review entry point on an archived problem', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/problems/p1') {
        return Promise.resolve({
          data: { ...PROBLEM, stage: 'Archived', _displayStatus: 'Archived', reason: 'Retired' },
        });
      }
      return Promise.resolve({ data: [] });
    });
    renderDetail();

    expect(await screen.findByRole('heading', { name: 'Properties' })).toBeTruthy();
    // Archived problems are out of circulation; only Restore/History remain.
    expect(
      screen.queryByRole('button', { name: /Review this problem|View your review|Testsolve/i }),
    ).toBeNull();
  });

  it('hides an empty approval card and leaves one review entry point', async () => {
    const emptyApproval = {
      revisionId: null,
      version: null,
      isCurrent: false,
      actor: null,
      decidedAt: null,
      decision: null,
      rationale: null,
      amendedAt: null,
      legacy: false,
    };
    api.get.mockImplementation((url) => {
      if (url === '/problems/p1') {
        return Promise.resolve({
          data: { ...PROBLEM, stage: 'Endorsed', _displayStatus: 'Endorsed', approval: emptyApproval },
        });
      }
      if (url === '/problems/p1/transitions') {
        return Promise.resolve({
          data: {
            stage: 'Endorsed',
            requirement: 'Endorsed — ready for exam selection.',
            allowed: ['feedback.leave', 'problem.placement'],
            transitions: [
              { id: 'feedback.leave', label: 'Review this problem' },
              { id: 'problem.placement', label: 'Record official placement' },
            ],
          },
        });
      }
      if (url === '/feedback/my-feedback') return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    });
    renderDetail();

    expect(await screen.findByRole('heading', { name: 'Properties' })).toBeTruthy();
    expect(screen.queryByText('Approval')).toBeNull();
    expect(screen.queryByText('No revision-bound approval yet.')).toBeNull();
    expect(screen.queryByText('Endorsed — ready for exam selection.')).toBeNull();
    // The rail's state strip is gone; the top bar is the only review entry point.
    expect(screen.queryByRole('group', { name: 'Problem state' })).toBeNull();
    expect(await screen.findAllByRole('button', { name: 'Review this problem' })).toHaveLength(1);
    expect(screen.queryByText('Record official placement')).toBeNull();
  });

  it('keeps the approval card when a revision is approved', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/problems/p1') {
        return Promise.resolve({
          data: {
            ...PROBLEM,
            approval: {
              revisionId: 'rev-p1-1',
              version: 1,
              isCurrent: true,
              actor: { id: 'reviewer-1', name: 'Ada Reviewer' },
              decidedAt: '2026-10-04T10:00:00Z',
              decision: 'endorsed',
              rationale: '',
              amendedAt: null,
              legacy: false,
            },
          },
        });
      }
      if (url === '/feedback/my-feedback') return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    });
    renderDetail();

    expect(await screen.findByText('Approval')).toBeTruthy();
    expect(screen.getByText('current')).toBeTruthy();
    expect(screen.getByText(/v1/)).toBeTruthy();
  });
});
