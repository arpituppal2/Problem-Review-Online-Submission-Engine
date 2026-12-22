// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { id: 'me', name: 'Reviewer One', combinedElo: 1500 } }),
}));
vi.mock('../components/KatexRenderer.jsx', () => ({ default: ({ latex }) => <span>{latex}</span> }));

import Profile from '../v2/pages/Profile.jsx';

function ReviewEditStub() {
  const { id } = useParams();
  return <div>Review editor for {id}</div>;
}

const openReview = {
  id: 'f1',
  problemId: 'p1',
  problem: { id: 'p1', displayId: 'AU-0007', latex: 'Sum of the first $n$ odd numbers' },
  comment: 'Part (b) is ambiguous.',
  ratings: { creativity: 5, quality: 6, difficulty: 7 },
  issueTags: ['unclear-wording'],
  severity: 'needs_edit',
  isEndorsement: false,
  resolved: false,
  authorReply: null,
  createdAt: '2026-11-01T10:00:00Z',
  editedAt: null,
};

const finalReview = {
  ...openReview,
  id: 'f2',
  problemId: 'p2',
  problem: { id: 'p2', displayId: 'AU-0009', latex: 'Lattice paths' },
  comment: 'Missing the edge case $n = 0$.',
  resolved: true,
};

let reviews;

beforeEach(() => {
  vi.clearAllMocks();
  reviews = [openReview, finalReview];
  api.get.mockImplementation((url) => {
    if (url === '/feedback/my-feedback') return Promise.resolve({ data: reviews });
    if (url === '/user/profile') return Promise.resolve({ data: {} });
    if (url.startsWith('/stats/user/')) return Promise.resolve({ data: {} });
    return Promise.resolve({ data: [] });
  });
  api.patch.mockResolvedValue({
    data: {
      comment: 'Part (b) has two valid readings.',
      ratings: { creativity: 5, quality: 6, difficulty: 9 },
      editedAt: '2026-11-05T09:00:00Z',
    },
  });
});

afterEach(cleanup);

async function openReviewsTab(entry = '/profile') {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/profile" element={<Profile />} />
        <Route path="/review/:id/edit" element={<ReviewEditStub />} />
      </Routes>
    </MemoryRouter>
  );
  fireEvent.click(await screen.findByRole('tab', { name: /^Reviews/ }));
}

describe('profile reviews', () => {
  it('lists the reviews you actually wrote, not sample rows', async () => {
    await openReviewsTab();
    expect(await screen.findByText('Part (b) is ambiguous.')).toBeTruthy();
    expect(screen.getByText('Missing the edge case $n = 0$.')).toBeTruthy();
    expect(screen.getByText('Review open')).toBeTruthy();
    expect(screen.getAllByTitle('Review status — use Edit to amend.')).toHaveLength(2);
    expect(screen.getByText('AU-0007')).toBeTruthy();
    expect(screen.queryByText('CP-0031')).toBeNull();
  });

  it('opens Edit in the focused review editor for that problem', async () => {
    await openReviewsTab();
    await screen.findByText('Part (b) is ambiguous.');
    fireEvent.click(
      within(document.querySelector('.v2-prof-reviewlist')).getAllByRole('button', { name: 'Edit' })[0]
    );

    expect(await screen.findByText('Review editor for p1')).toBeTruthy();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it('opens directly on the reviews tab when the profile URL asks for it', async () => {
    await openReviewsTab('/profile?tab=reviews');
    expect(await screen.findByText('Reviews given')).toBeTruthy();
  });

  it('hides the stored item marker from the note', async () => {
    reviews = [
      {
        ...openReview,
        id: 'f3',
        problem: { id: 'p3', displayId: 'AU-0010', latex: 'Marked review' },
        comment: '[To do] Tighten the wording.',
      },
    ];
    await openReviewsTab();
    expect(await screen.findByText('Tighten the wording.')).toBeTruthy();
    expect(screen.queryByText(/\[To do\]/)).toBeNull();
  });

  it('offers Edit on a resolved review', async () => {
    await openReviewsTab();
    const note = await screen.findByText('Missing the edge case $n = 0$.');
    const row = note.closest('.v2-prof-review');
    expect(within(row).getByText('Resolved')).toBeTruthy();
    expect(screen.queryByText('Final')).toBeNull();

    fireEvent.click(within(row).getByRole('button', { name: 'Edit' }));
    expect(await screen.findByText('Review editor for p2')).toBeTruthy();
  });

  it('says so when you have not reviewed anything yet', async () => {
    reviews = [];
    await openReviewsTab();
    expect(await screen.findByText(/No reviews yet/)).toBeTruthy();
  });
});
