// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'reviewer', combinedElo: 1500 } }) }));
vi.mock('../utils/DemoContext.jsx', () => ({ useDemo: () => ({ isDemo: false }) }));
vi.mock('../components/latex/LatexEditor.jsx', () => ({
  default: ({ value, onChange, label }) => <textarea aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />,
}));
vi.mock('../components/KatexRenderer.jsx', () => ({ default: ({ latex }) => <span>{latex}</span> }));

import Review, { reviewLapSeed, shuffleReviewQueue } from '../v2/pages/Review.jsx';

const problem = {
  id: 'problem-1', displayId: 'P-1', latex: 'Question', authorId: 'author',
  rating: 1500, solution: 'Official solution text', answer: '42',
};
const draftKey = 'prose:review:reviewer:problem-1';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
});

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  api.patch.mockResolvedValue({ data: {} });
  api.get.mockImplementation((url) => {
    if (url.startsWith('/feedback/attempts/mine/')) return Promise.resolve({ data: null });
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

function openQueue() {
  return render(
    <MemoryRouter initialEntries={['/review']}>
      <Routes>
        <Route path="/review" element={<Review />} />
        <Route path="/review/:id" element={<Review />} />
      </Routes>
    </MemoryRouter>
  );
}

function fillWork() {
  fireEvent.change(screen.getByLabelText('Your work'), { target: { value: 'Draft reasoning' } });
  fireEvent.change(document.querySelector('.v2-review-ansrow input'), { target: { value: '123' } });
}

describe('review draft persistence', () => {
  it('restores work and answer after a reload in the same tab', async () => {
    const first = openReview();
    await screen.findByText('Question');
    fillWork();
    await waitFor(() => {
      const saved = JSON.parse(sessionStorage.getItem(draftKey) || 'null');
      expect(saved).toMatchObject({ work: 'Draft reasoning', answer: '123' });
    });
    first.unmount();

    openReview();
    expect((await screen.findByLabelText('Your work')).value).toBe('Draft reasoning');
    expect(document.querySelector('.v2-review-ansrow input').value).toBe('123');
  });

  it('drops the draft instead of carrying it into the next problem after Skip', async () => {
    const second = { id: 'problem-2', displayId: 'P-2', latex: 'Second question', authorId: 'author', rating: 1500 };
    api.get.mockImplementation((url) => {
      if (url.startsWith('/feedback/attempts/mine/')) return Promise.resolve({ data: null });
      return Promise.resolve({ data: [problem, second] });
    });
    openReview();
    await screen.findByText('Question');
    fillWork();
    await waitFor(() => {
      expect(JSON.parse(sessionStorage.getItem(draftKey) || 'null')).toMatchObject({ work: 'Draft reasoning' });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await screen.findByText('Second question');
    expect(sessionStorage.getItem(draftKey)).toBeNull();
    expect(screen.getByLabelText('Your work').value).toBe('');
  });

  it('surfaces a failed attempt lookup instead of silently showing a blank form', async () => {
    api.get.mockImplementation((url) => {
      if (url.startsWith('/feedback/attempts/mine/')) return Promise.reject(new Error('offline'));
      return Promise.resolve({ data: [problem] });
    });
    openReview();
    await screen.findByText('Question');
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toMatch(/saved attempt|couldn.t check/i)
    );
    expect(screen.getByLabelText('Your work')).toBeTruthy();
  });

  it('warns when this tab cannot save a draft instead of pretending autosave worked', async () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => null,
      setItem: () => { throw new Error('storage denied'); },
      removeItem: () => {},
    });
    openReview();
    await screen.findByText('Question');
    fillWork();
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toMatch(/cannot save your draft/i)
    );
  });

  it('reopens the problem the reviewer left instead of the oldest one', async () => {
    const second = { id: 'problem-2', displayId: 'P-2', latex: 'Second question', authorId: 'author', rating: 1500 };
    api.get.mockImplementation((url) => {
      if (url.startsWith('/feedback/attempts/mine/')) return Promise.resolve({ data: null });
      return Promise.resolve({ data: [problem, second] });
    });

    const first = openQueue();
    await screen.findByText('Question');
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await screen.findByText('Second question');

    first.unmount();
    openQueue();
    expect(await screen.findByText('Second question')).toBeTruthy();
    expect(screen.queryByText('Question')).toBeNull();
  });

  it('gives every pass through the queue a new order', () => {
    const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id }));
    const first = shuffleReviewQueue(rows, 0).map((row) => row.id);
    const second = shuffleReviewQueue(rows, reviewLapSeed('reviewer', 1)).map((row) => row.id);
    const third = shuffleReviewQueue(rows, reviewLapSeed('reviewer', 2)).map((row) => row.id);

    expect(first).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(second).not.toEqual(first);
    expect(third).not.toEqual(second);
  });
});
