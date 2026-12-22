// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { id: 'reviewer', combinedElo: 1500 } }),
}));
vi.mock('../utils/DemoContext.jsx', () => ({ useDemo: () => ({ isDemo: true }) }));
vi.mock('../components/latex/LatexEditor.jsx', () => ({
  default: ({ value, onChange, label }) => (
    <textarea aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}));
vi.mock('../components/KatexRenderer.jsx', () => ({
  default: ({ latex }) => <span>{latex}</span>,
}));

import Review from '../v2/pages/Review.jsx';

const REAL_PROBLEM = {
  id: 'real-problem-1',
  displayId: 'R-0001',
  latex: 'Real queue problem',
  authorId: 'author-1',
  rating: 1500,
  difficulty: 5,
  topics: ['Algebra'],
};

afterEach(cleanup);

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockImplementation((url) => {
    if (String(url).startsWith('/problems/')) return Promise.reject(new Error('stale review id'));
    return Promise.resolve({ data: [REAL_PROBLEM] });
  });
  api.post.mockResolvedValue({ data: {} });
  api.patch.mockResolvedValue({ data: {} });
  api.delete.mockResolvedValue({ data: {} });
});

function openReview(path = '/review') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/review" element={<Review />} />
        <Route path="/review/:id" element={<Review />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('Review demo queue boot', () => {
  it('waits for the live queue before auto-opening a problem', async () => {
    openReview('/review');

    expect(await screen.findByText('Real queue problem')).toBeTruthy();
    expect(screen.queryByText(/not available to review/i)).toBeNull();
    expect(screen.queryByText(/solve x\^3\+y\^3\+z\^3/i)).toBeNull();
    expect(screen.queryByText('CP-0028')).toBeNull();
  });

  it('opens a problem directly with Browse, Filters and Skip', async () => {
    openReview('/review');

    expect(await screen.findByText('Real queue problem')).toBeTruthy();
    expect(screen.queryByText('Review Queue')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open first in queue' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Random' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Skip' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Browse' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Filters' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /preferences/i })).toBeNull();
    expect(screen.queryByLabelText('Sort review problems')).toBeNull();
    expect(screen.queryByLabelText('Choose a review problem')).toBeNull();
  });

  it('walks back to the previous problem in the same scope and stops at the first', async () => {
    const first = {
      id: 'real-problem-1',
      displayId: 'R-0001',
      latex: 'First queue problem',
      authorId: 'author-1',
      rating: 1500,
      difficulty: 5,
      topics: ['Algebra'],
      submittedAt: '2026-10-01',
    };
    const second = {
      id: 'real-problem-2',
      displayId: 'R-0002',
      latex: 'Second queue problem',
      authorId: 'author-2',
      rating: 1500,
      difficulty: 5,
      topics: ['Algebra'],
      submittedAt: '2026-10-02',
    };
    api.get.mockImplementation((url) => {
      if (String(url).startsWith('/problems/')) return Promise.reject(new Error('stale review id'));
      return Promise.resolve({ data: [first, second] });
    });

    openReview('/review/R-0001');
    const onFirst = await screen.findByRole('button', { name: 'Previous' });
    expect(onFirst.disabled).toBe(true);
    cleanup();

    openReview('/review/R-0002');
    const previous = await screen.findByRole('button', { name: 'Previous' });
    expect(previous.disabled).toBe(false);
    fireEvent.click(previous);
    expect(await screen.findByText('First queue problem')).toBeTruthy();
    expect(screen.queryByText('Second queue problem')).toBeNull();
  });

  it('does not turn an old browse link into a separate queue page', async () => {
    openReview('/review?mode=browse');

    expect(await screen.findByText('Real queue problem')).toBeTruthy();
    expect(screen.queryByText('Review Queue')).toBeNull();
    expect(screen.queryByText('Open first in queue')).toBeNull();
  });
});
