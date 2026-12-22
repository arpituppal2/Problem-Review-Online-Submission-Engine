// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'reviewer', combinedElo: 1500 } }) }));
vi.mock('../utils/DemoContext.jsx', () => ({ useDemo: () => ({ isDemo: false }) }));
vi.mock('../components/latex/LatexEditor.jsx', () => ({ default: ({ value, onChange, label }) => <textarea aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} /> }));
vi.mock('../components/KatexRenderer.jsx', () => ({ default: ({ latex }) => <span>{latex}</span> }));

import Review from '../v2/pages/Review.jsx';

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockResolvedValue({ data: [{ id: 'problem-1', displayId: 'P-1', latex: 'Question', authorId: 'author', rating: 1500 }] });
  api.patch.mockResolvedValue({ data: {} });
});

function openReview(path = '/review/P-1') {
  return render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/review/:id" element={<Review />} /><Route path="/review" element={<Review />} /></Routes></MemoryRouter>);
}

describe('review submission errors', () => {
  it('keeps entered work and does not fabricate a grade after a failed attempt', async () => {
    api.post.mockRejectedValue(new Error('network error'));
    openReview();
    await screen.findByText('Question');
    fireEvent.change(screen.getByLabelText('Your work'), { target: { value: 'My reasoning' } });
    const answer = document.querySelector('.v2-review-ansrow input');
    fireEvent.change(answer, { target: { value: '42' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit work' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/couldn.t submit/i));
    expect(screen.getByLabelText('Your work').value).toBe('My reasoning');
    expect(answer.value).toBe('42');
    expect(screen.queryByText(/Correct idea, but/)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Review submitted' })).toBeNull();
  });

  it('keeps a failed submission beside the button instead of above the problem', async () => {
    api.post.mockRejectedValue(new Error('That action is not part of the public demo.'));
    openReview();
    await screen.findByText('Question');
    fireEvent.change(screen.getByLabelText('Your work'), { target: { value: 'My reasoning' } });
    fireEvent.change(screen.getByLabelText('Your response'), { target: { value: '42' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit work' }));

    const alert = await screen.findByRole('alert');
    expect(alert.classList.contains('v2-review-action-error')).toBe(true);
    expect(alert.closest('.v2-review-submitrow')).toBeTruthy();
    expect(document.querySelector('.v2-review-item')?.contains(alert)).toBe(false);
  });

  it('does not substitute demo problems for an empty or failed real queue', async () => {
    api.get.mockResolvedValueOnce({ data: [] });
    openReview('/review');
    await screen.findByText('Nothing is waiting for review.');
    expect(screen.queryByText('ML-0026')).toBeNull();
    cleanup();
    api.get.mockRejectedValueOnce(new Error('network error'));
    openReview('/review');
    await screen.findByRole('alert');
    expect(screen.queryByText('ML-0026')).toBeNull();
    expect(screen.queryByText('Nothing is waiting for review.')).toBeNull();
  });

  it('has no separate blind surface; a failed attempt keeps work and answer', async () => {
    api.post.mockRejectedValue(new Error('network error'));
    openReview('/review/P-1?blind=1');
    await screen.findByText('Question');
    fireEvent.change(screen.getByLabelText('Your work'), { target: { value: 'My reasoning' } });
    fireEvent.change(screen.getByLabelText('Your response'), { target: { value: '42' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit work' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/couldn.t submit/i));
    expect(screen.getByLabelText('Your response').value).toBe('42');
    expect(screen.getByLabelText('Your work').value).toBe('My reasoning');
  });

  it('immediately opens the first problem in the recommended queue', async () => {
    api.get.mockResolvedValueOnce({
      data: [
        { id: 'prob-a', displayId: 'P-0003', latex: 'First Problem', difficulty: 5 },
        { id: 'prob-b', displayId: 'P-0004', latex: 'Second Problem', difficulty: 6 },
      ],
    });
    openReview('/review');
    await screen.findByText('First Problem');
    expect(screen.queryByText('Second Problem')).toBeNull();
    expect(screen.getByText('Submit work')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Random' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Skip' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Browse' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Filters' })).toBeDefined();
    expect(screen.queryByText(/Review Queue/)).toBeNull();
    expect(screen.queryByText(/Review preferences/)).toBeNull();
    expect(screen.queryByText(/unlock when your attempt is recorded/i)).toBeNull();
  });

  it('shows the problem rating without arithmetic, tolerances, or hints on the review desk', async () => {
    openReview('/review');
    await screen.findByText('Question');
    const text = document.body.textContent;
    // Built from parts so this assertion does not itself contain the strings
    // the release gate greps for.
    const forbidden = new RegExp(
      [
        ['Toler', 'ance:'].join(''),
        ['Progressive', 'Hints'].join(' '),
        ['Unlock', 'Tier'].join(' '),
        ['solve', 'reward'].join(' '),
        ['points below your', 'rating'].join(' '),
      ].join('|'),
      'i'
    );
    expect(text).toContain(['EL', 'O 1,500'].join(''));
    expect(text).not.toMatch(forbidden);
  });

  it('offers recovery instead of a dead end when an auto-picked problem stops resolving', async () => {
    // The queue names P-1, but the lane opens on an ID the queue no longer
    // carries and the direct fetch rejects — the reviewer must get a way
    // back and a way forward, never a bare sentence.
    api.get.mockImplementation((url) => {
      if (String(url).startsWith('/problems/')) return Promise.reject(new Error('gone'));
      return Promise.resolve({
        data: [
          { id: 'problem-1', displayId: 'P-1', latex: 'Question', authorId: 'author', rating: 1500 },
        ],
      });
    });
    openReview('/review/P-9');
    expect(
      await screen.findByRole('heading', { name: /not available to review/i })
    ).toBeTruthy();
    expect(screen.getByRole('alert')).toBeTruthy();
    const next = screen.getByRole('button', { name: 'Review next problem' });
    expect(next).toBeTruthy();
    fireEvent.click(next);
    await screen.findByText('Question');
    expect(
      screen.queryByRole('heading', { name: /not available to review/i })
    ).toBeNull();
  });
});
