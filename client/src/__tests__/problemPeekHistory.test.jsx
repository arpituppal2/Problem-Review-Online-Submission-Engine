// @vitest-environment jsdom
//
// The preview sheet can show a problem's version history without turning the
// glance into a blind-review bypass: only statement and metadata fields may
// be printed, even when the diff payload carries answer or solution content.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('../utils/api.js', () => ({ default: { get: api.get } }));
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { id: 'u1', name: 'Peek Manager' } }),
}));
vi.mock('../utils/DemoContext.jsx', () => ({
  useDemo: () => ({ isDemo: false }),
  useOptionalDemo: () => ({ isDemo: false }),
}));
vi.mock('../components/KatexRenderer.jsx', () => ({
  default: ({ latex }) => <span>{latex}</span>,
}));
vi.mock('../v2/components/UserLink.jsx', () => ({
  default: ({ name }) => <span>{name}</span>,
}));

import { ProblemPeekProvider } from '../v2/components/ProblemPeek.jsx';

const problem = {
  id: 'p11',
  displayId: 'JL-0003',
  latex: 'A geometric sequence has first term 3 and common ratio 2.',
  stage: 'Draft',
  eloRating: 1500,
  author: { id: 'u2', firstName: 'Jordan', lastName: 'Lee' },
};

const REVISIONS = [
  {
    id: 'r2',
    version: 2,
    createdAt: '2026-11-10T10:00:00.000Z',
    user: { id: 'u2', firstName: 'Jordan', lastName: 'Lee' },
    changes: { latex: { old: 'old', new: 'new' } },
  },
  {
    id: 'r1',
    version: 1,
    createdAt: '2026-11-09T10:00:00.000Z',
    user: { firstName: 'Jordan' },
    changes: {},
  },
];

const DIFF = {
  version: 2,
  baseVersion: 1,
  fields: [
    {
      field: 'latex',
      old: 'A geometric sequence',
      new: 'A different geometric sequence',
    },
    { field: 'answer', old: 'SECRET-ANSWER', new: 'SECRET-ANSWER-2' },
    { field: 'solution', old: 'SECRET-SOLUTION', new: 'SECRET-SOLUTION-2' },
  ],
  redacted: ['answer', 'solution'],
};

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockImplementation((url) => {
    if (url === '/problems/JL-0003') return Promise.resolve({ data: problem });
    if (url === '/problems/p11/revisions') return Promise.resolve({ data: REVISIONS });
    if (url === '/problems/p11/revisions/2/diff') return Promise.resolve({ data: DIFF });
    return Promise.resolve({ data: [] });
  });
});

afterEach(cleanup);

const renderAt = () =>
  render(
    <MemoryRouter initialEntries={['/profile']}>
      <ProblemPeekProvider>
        <Routes>
          <Route path="/profile" element={<Link to="/problem/JL-0003">JL-0003</Link>} />
          <Route path="/problem/:id" element={<div>Problem record</div>} />
        </Routes>
      </ProblemPeekProvider>
    </MemoryRouter>
  );

describe('preview version history', () => {
  it('shows statement changes and never answer or solution content', async () => {
    renderAt();
    fireEvent.click(screen.getByText('JL-0003'));

    const dialog = await screen.findByRole('dialog');
    fireEvent.click(await screen.findByRole('button', { name: 'Version history' }));

    expect(await screen.findByRole('button', { name: 'Version 2' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Version 1' })).toBeTruthy();

    expect(await screen.findByText(/A different geometric sequence/)).toBeTruthy();
    expect(screen.getByText(/Answer and solution changes are hidden/)).toBeTruthy();

    expect(dialog.textContent).not.toContain('SECRET-ANSWER');
    expect(dialog.textContent).not.toContain('SECRET-SOLUTION');
  });

  it('returns to the statement without leaving the sheet', async () => {
    renderAt();
    fireEvent.click(screen.getByText('JL-0003'));

    await screen.findByRole('dialog');
    fireEvent.click(await screen.findByRole('button', { name: 'Version history' }));
    await screen.findByRole('button', { name: 'Version 2' });

    fireEvent.click(screen.getByRole('button', { name: 'Back to problem' }));
    expect(
      await screen.findByText('A geometric sequence has first term 3 and common ratio 2.')
    ).toBeTruthy();
  });
});
