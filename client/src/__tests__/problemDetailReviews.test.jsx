// @vitest-environment jsdom
//
// The problem page lists every review on the record — open, resolved and
// endorsements — and says so when blind review withholds the thread.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn() }));
vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { id: 'u1', name: 'Reader One', initials: 'RO' } }),
}));
vi.mock('../components/KatexRenderer.jsx', () => ({
  default: ({ latex }) => <span>{latex}</span>,
}));

import ProblemDetail from '../v2/pages/ProblemDetail.jsx';
import { clearMyFeedbackCache } from '../components/RevealAnswerSolution.jsx';
import { personName } from '../utils/personName.js';

const PROBLEM = {
  id: 'p1',
  displayId: 'RV-0001',
  latex: 'What is $2 + 2$?',
  stage: 'Endorsed',
  authorId: 'author-9',
  author: { id: 'author-9', firstName: 'Ada', lastName: 'Author' },
  createdAt: '2026-10-01T10:00:00Z',
  _canSeeSolution: true,
  feedbacks: [
    {
      id: 'fb-open',
      problemId: 'p1',
      userId: 'r1',
      user: { id: 'r1', firstName: 'Omar', lastName: 'Open' },
      feedback: 'The second sentence needs a period.',
      ratings: { creativity: 4, quality: 5, difficulty: 6 },
      isEndorsement: false,
      resolved: false,
      createdAt: '2026-10-05T10:00:00Z',
    },
    {
      id: 'fb-resolved',
      problemId: 'p1',
      userId: 'r2',
      user: { id: 'r2', firstName: 'Rae', lastName: 'Resolved' },
      feedback: 'Solved as 4. The key checks out.',
      isEndorsement: false,
      resolved: true,
      createdAt: '2026-10-04T10:00:00Z',
    },
    {
      id: 'fb-endorsed',
      problemId: 'p1',
      userId: 'r3',
      user: { id: 'r3', firstName: 'Eli', lastName: 'Endorsed' },
      feedback: 'Clean warm-up, ready for a paper.',
      isEndorsement: true,
      resolved: false,
      createdAt: '2026-10-03T10:00:00Z',
    },
  ],
};

const renderDetail = () =>
  render(
    <MemoryRouter initialEntries={['/problem/p1']}>
      <Routes>
        <Route path="/problem/:id" element={<ProblemDetail />} />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  vi.clearAllMocks();
  clearMyFeedbackCache();
  api.get.mockImplementation((url) => {
    if (url === '/problems/p1') return Promise.resolve({ data: PROBLEM });
    return Promise.resolve({ data: [] });
  });
});

afterEach(cleanup);

describe('problem detail reviews', () => {
  it('lists resolved and endorsed reviews, not only the open ones', async () => {
    renderDetail();

    await screen.findAllByText('The second sentence needs a period.');
    const list = document.querySelector('.v2-pd-reviews');
    const reviews = within(list);
    expect(reviews.getByText('Solved as 4. The key checks out.')).toBeTruthy();
    expect(reviews.getByText('Clean warm-up, ready for a paper.')).toBeTruthy();
    expect(reviews.getByText('Open')).toBeTruthy();
    expect(reviews.getByText('Resolved')).toBeTruthy();
    expect(reviews.getByText('Endorsed')).toBeTruthy();
    expect(reviews.getByText(/Creativity/)).toBeTruthy();
  });

  it('shows every review in Activity with its real reviewer name, date and ratings', async () => {
    renderDetail();

    await screen.findAllByText('The second sentence needs a period.');
    const activity = within(screen.getByRole('region', { name: 'Activity' }));
    expect(activity.getByText('Ada Author')).toBeTruthy();
    expect(activity.getByText('Omar Open')).toBeTruthy();
    expect(activity.getByText('Rae Resolved')).toBeTruthy();
    expect(activity.getByText('Eli Endorsed')).toBeTruthy();
    expect(activity.getAllByText('requested changes')).toHaveLength(2);
    expect(activity.getByText('endorsed this problem')).toBeTruthy();
    expect(activity.getByText('The second sentence needs a period.')).toBeTruthy();
    expect(activity.getByText('Solved as 4. The key checks out.')).toBeTruthy();
    expect(activity.getByText('Clean warm-up, ready for a paper.')).toBeTruthy();
    expect(activity.getAllByText('Resolved').length).toBeGreaterThan(0);
    expect(activity.getByText(/Creativity/)).toBeTruthy();
    expect(screen.queryByText(/Anonymous reviewer/i)).toBeNull();
  });

  it('keeps a review in Activity when its date is missing and never prints an anonymous name', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/problems/p1')
        return Promise.resolve({
          data: {
            ...PROBLEM,
            feedbacks: [
              {
                ...PROBLEM.feedbacks[0],
                createdAt: undefined,
                user: { id: 'r1', name: 'Anonymous reviewer' },
                reviewerAnonymous: true,
              },
            ],
          },
        });
      return Promise.resolve({ data: [] });
    });
    renderDetail();

    await screen.findAllByText('The second sentence needs a period.');
    const activity = within(screen.getByRole('region', { name: 'Activity' }));
    expect(activity.getByText('requested changes')).toBeTruthy();
    expect(activity.getByText('The second sentence needs a period.')).toBeTruthy();
    expect(screen.queryByText(/Anonymous reviewer/i)).toBeNull();
  });

  it('never returns an anonymous placeholder from personName', () => {
    expect(personName({ name: 'Anonymous reviewer' })).toBe('Unknown');
    expect(personName({ firstName: 'Anonymous', lastName: 'Reviewer', email: 'real@example.com' })).toBe(
      'real@example.com'
    );
  });

  it('explains that blind review hides the thread instead of showing nothing', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/problems/p1')
        return Promise.resolve({ data: { ...PROBLEM, _canSeeSolution: false, feedbacks: [] } });
      return Promise.resolve({ data: [] });
    });
    renderDetail();

    expect(
      await screen.findByText(/Reviews stay hidden until you review this problem/i)
    ).toBeTruthy();
    const hidden = within(document.querySelector('.v2-pd-reviews--hidden'));
    expect(hidden.getByRole('button', { name: /Review this problem/ })).toBeTruthy();
  });
});
