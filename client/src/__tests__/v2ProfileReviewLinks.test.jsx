// @vitest-environment jsdom
// The code beside a review is the way back to the problem it is about. The
// row rendered it as a plain span, so AT-0003 and friends looked clickable and
// were not. This renders the reviews tab and follows the link.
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
  useAuth: () => ({ user: { id: 'me', name: 'Me' }, applyUserPatch: vi.fn(), logout: vi.fn() }),
}));
vi.mock('../utils/DemoContext.jsx', () => ({
  useDemo: () => ({ isDemo: false }),
  useOptionalDemo: () => ({ isDemo: false }),
}));
vi.mock('../components/KatexRenderer.jsx', () => ({
  default: ({ latex }) => <span>{latex}</span>,
}));

import Profile from '../v2/pages/Profile.jsx';

const review = {
  id: 'f1',
  problemId: 'p1',
  problem: { id: 'p1', displayId: 'AT-0003', latex: 'In a cryptarithm, each letter stands for a digit.' },
  comment: 'yippee',
  issueTags: [],
  severity: 'needs_edit',
  resolved: false,
  isEndorsement: true,
  createdAt: '2026-04-17T00:00:00Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockImplementation((url) => {
    if (url === '/user/profile') {
      return Promise.resolve({ data: { id: 'me', firstName: 'Arpit', lastName: 'Uppal', problems: [] } });
    }
    if (url === '/feedback/my-feedback') return Promise.resolve({ data: [review] });
    if (url.startsWith('/stats/user/')) return Promise.resolve({ data: {} });
    return Promise.resolve({ data: [] });
  });
});

afterEach(cleanup);

describe('profile review rows', () => {
  it("links each review's problem code back to the problem", async () => {
    render(
      <MemoryRouter initialEntries={['/profile']}>
        <Routes>
          <Route path="/profile" element={<Profile />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: /^Reviews/ }));

    const link = await screen.findByRole('link', { name: 'AT-0003' });
    expect(link.getAttribute('href')).toBe('/problem/AT-0003');
  });
});
