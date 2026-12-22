import React from "react";
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'reviewer', combinedElo: 1500 } }) }));
vi.mock('../utils/DemoContext.jsx', () => ({ useDemo: () => ({ isDemo: false }) }));
vi.mock('../components/latex/LatexEditor.jsx', () => ({
  default: ({ value, onChange, label }) => (
    <textarea aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}));
vi.mock('../components/KatexRenderer.jsx', () => ({ default: ({ latex }) => <span>{latex}</span> }));

import Review from '../v2/pages/Review.jsx';

const problem = {
  id: 'problem-1',
  displayId: 'P-1',
  latex: 'Question',
  authorId: 'author',
  rating: 1500,
  solution: 'Official solution text',
  answer: '42',
};

const feedback = {
  id: 'f1',
  problemId: 'problem-1',
  // The profile feed carries the reviewer name/object but not always a flat
  // userId; the page must still recognize the signed-in reviewer's row.
  reviewer: { id: 'reviewer', firstName: 'Reviewer' },
  feedback: 'Part (b) has two readings.',
  ratings: { creativity: 4, difficulty: 7 },
  rubric: { correctness: 'pass', clarity: 'concern', difficulty_fit: 'pass', originality: 'pass' },
  editedAt: '2026-11-02T10:00:00.000Z',
  previousComment: 'Part b is bad.',
  resolved: false,
  isEndorsement: false,
};

afterEach(cleanup);

beforeEach(() => {
  vi.clearAllMocks();
  api.patch.mockImplementation((url, body) => Promise.resolve({
    data: {
      id: 'f1',
      feedback: body?.comment ?? 'Part (b) has two valid readings.',
      isEndorsement: body?.isEndorsement,
      ratings: body?.ratings,
    },
  }));
  api.delete.mockResolvedValue({ data: { ok: true } });
  api.get.mockImplementation((url) => {
    if (url.startsWith('/feedback/attempts/mine/')) {
      return Promise.resolve({
        data: { attemptId: 'attempt-1', score: 1, summary: 'Correct answer.', status: 'graded', appealedAt: null },
      });
    }
    if (url.includes('/attempt-stats')) {
      return Promise.resolve({ data: { attempts: 4, solved: 1, wrongAnswers: [{ answer: '41', count: 2 }] } });
    }
    if (url.startsWith('/feedback/problem/')) return Promise.resolve({ data: [feedback] });
    return Promise.resolve({ data: [problem] });
  });
});

function openReview() {
  return render(
    <MemoryRouter initialEntries={['/review/P-1']}>
      <Routes>
        <Route path="/review/:id" element={<Review />} />
        <Route path="/review" element={<Review />} />
      </Routes>
    </MemoryRouter>
  );
}

function openFocusedEdit() {
  return render(
    <MemoryRouter initialEntries={['/review/P-1/edit']}>
      <Routes>
        <Route path="/review/:id/edit" element={<Review />} />
        <Route path="/profile" element={<div>Profile destination</div>} />
      </Routes>
    </MemoryRouter>
  );
}

describe('focused review editing', () => {
  it('opens a filed review from View review without a recorded attempt', async () => {
    api.get.mockImplementation((url) => {
      if (url.startsWith('/feedback/attempts/mine/')) return Promise.resolve({ data: null });
      if (url.startsWith('/feedback/problem/')) return Promise.resolve({ data: [feedback] });
      return Promise.resolve({ data: [problem] });
    });

    openReview();

    expect(await screen.findByText('Part (b) has two readings.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Submit work' })).toBeNull();
  });

  it('opens the review editor for one problem and hides the queue controls', async () => {
    openFocusedEdit();

    expect(await screen.findByLabelText('Edit your review')).toBeTruthy();
    expect(screen.getByText('Editing your review')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back to profile' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Previous' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Browse' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Filters' })).toBeNull();
  });

  it('marks unsaved edits and asks before leaving them behind', async () => {
    openFocusedEdit();

    const box = await screen.findByLabelText('Edit your review');
    const banner = document.querySelector('.v2-review-editmode');
    expect(within(banner).getByText('Saved')).toBeTruthy();

    fireEvent.change(box, { target: { value: 'Part (b) has two valid readings.' } });
    expect(within(banner).getByText('Unsaved changes')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Back to profile' }));
    expect(await screen.findByRole('dialog', { name: 'Leave without saving?' })).toBeTruthy();
    expect(screen.getByText(/have not been submitted/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByRole('dialog', { name: 'Leave without saving?' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Back to profile' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Leave without saving' }));
    expect(await screen.findByText('Profile destination')).toBeTruthy();
  });

  it('still opens an edit after the author resolves the review', async () => {
    feedback.resolved = true;
    try {
      openFocusedEdit();
      expect(await screen.findByLabelText('Edit your review')).toBeTruthy();
      expect(
        screen.getByText(/resolved this problem.*still amend/i)
      ).toBeTruthy();
      expect(screen.queryByText('This review is final')).toBeNull();
    } finally {
      feedback.resolved = false;
    }
  });

  it('saves the focused edit and reports it saved', async () => {
    openFocusedEdit();

    const box = await screen.findByLabelText('Edit your review');
    fireEvent.change(box, { target: { value: 'Part (b) has two valid readings.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith(
        '/feedback/f1',
        expect.objectContaining({
          comment: 'Part (b) has two valid readings.',
        })
      )
    );
    expect(await screen.findByText(/amended wording/i)).toBeTruthy();
    expect(within(document.querySelector('.v2-review-editmode')).getByText('Saved')).toBeTruthy();
  });
});

describe('a verdict already filed', () => {
  it('shows the edited stamp and the wording it replaced', async () => {
    openReview();
    await screen.findByRole('region', { name: 'Your answer' });

    expect(await screen.findByText('(edited)')).toBeTruthy();
    expect(screen.queryByText('Part b is bad.')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /previous wording/i }));
    expect(screen.getByText('Part b is bad.')).toBeTruthy();
  });

  it('amends the comment in place and reports it saved', async () => {
    openReview();
    await screen.findByRole('region', { name: 'Your answer' });

    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const box = screen.getByLabelText('Edit your review');
    fireEvent.change(box, { target: { value: 'Part (b) has two valid readings.' } });
    expect(screen.getByLabelText('Perceived difficulty').value).toBe('7');
    fireEvent.change(screen.getByLabelText('Perceived difficulty'), { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith(
        '/feedback/f1',
        expect.objectContaining({
          comment: 'Part (b) has two valid readings.',
          ratings: { creativity: 4, difficulty: 9 },
        })
      )
    );
    expect(await screen.findByText(/amended wording/i)).toBeTruthy();
  });

  it('switches a review between Endorse and Needs work', async () => {
    feedback.isEndorsement = true;
    try {
      openReview();
      await screen.findByRole('region', { name: 'Your answer' });
      expect(await screen.findByText('Endorsed', { selector: '.v2-review-mine-tag' })).toBeTruthy();

      fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
      const endorse = screen.getByRole('button', { name: 'Endorse' });
      expect(endorse.getAttribute('aria-pressed')).toBe('true');

      fireEvent.click(screen.getByRole('button', { name: 'Needs work' }));
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() =>
        expect(api.patch).toHaveBeenLastCalledWith(
          '/feedback/f1',
          expect.objectContaining({ isEndorsement: false })
        )
      );
      expect(await screen.findByText('Needs work', { selector: '.v2-review-mine-tag' })).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
      fireEvent.click(screen.getByRole('button', { name: 'Endorse' }));
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() =>
        expect(api.patch).toHaveBeenLastCalledWith(
          '/feedback/f1',
          expect.objectContaining({ isEndorsement: true })
        )
      );
      expect(await screen.findByText('Endorsed', { selector: '.v2-review-mine-tag' })).toBeTruthy();
    } finally {
      feedback.isEndorsement = false;
    }
  });

  it('does not put the stored item marker into the review text or edit box', async () => {
    api.get.mockImplementation((url) => {
      if (url.startsWith('/feedback/attempts/mine/')) {
        return Promise.resolve({
          data: { attemptId: 'attempt-1', score: 1, summary: 'Correct answer.', status: 'graded', appealedAt: null },
        });
      }
      if (url.includes('/attempt-stats')) {
        return Promise.resolve({ data: { attempts: 4, solved: 1, wrongAnswers: [] } });
      }
      if (url.startsWith('/feedback/problem/')) {
        return Promise.resolve({
          data: [{ ...feedback, feedback: '[Endorse] Clean statement. Done.' }],
        });
      }
      return Promise.resolve({ data: [problem] });
    });
    openReview();
    await screen.findByRole('region', { name: 'Your answer' });

    expect(await screen.findByText('Clean statement. Done.')).toBeTruthy();
    expect(screen.queryByText(/\[Endorse\]/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Edit your review').value).toBe('Clean statement. Done.');
  });

  it('withdraws an open review after an explicit confirmation', async () => {
    openReview();
    await screen.findByRole('region', { name: 'Your answer' });

    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm withdraw' }));

    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/feedback/f1'));
    expect(await screen.findByText(/no longer on the author/i)).toBeTruthy();
  });

  it('lets the reviewer override the automatic grade', async () => {
    api.patch.mockResolvedValueOnce({
      data: { attemptId: 'attempt-1', score: 0, summary: 'Marked incorrect by reviewer.' },
    });
    openReview();
    await screen.findByRole('region', { name: 'Your answer' });

    expect(screen.getByRole('button', { name: 'Correct' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Incorrect' }));

    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith('/feedback/attempts/attempt-1/grade', { correct: false })
    );
    expect(screen.getByRole('button', { name: 'Incorrect' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Correct' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('shows the filed verdict without re-opening the rating form', async () => {
    openReview();
    await screen.findByRole('region', { name: 'Your answer' });

    expect(await screen.findByText('Part (b) has two readings.')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Polish' })).toBeNull();
    expect(screen.queryByText('Test-solves')).toBeNull();
  });
});
