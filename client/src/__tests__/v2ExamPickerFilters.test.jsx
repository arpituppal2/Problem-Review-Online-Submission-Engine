// @vitest-environment jsdom
import React, { forwardRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock('../utils/api.js', () => ({ default: api, resolvePdfUrl: (url) => url }));
vi.mock('../utils/DemoContext.jsx', () => ({ useDemo: () => ({ isDemo: false }) }));
vi.mock('../components/KatexRenderer.jsx', () => ({
  default: ({ latex }) => <span>{latex}</span>,
}));
/* The picker's real entry point is the Edit action on a \problem token. The
   editor is mocked down to a button that calls the same handler, so the test
   exercises the actual bank panel rather than a copy of its markup. */
vi.mock('../components/latex/LatexEditor.jsx', () => ({
  default: forwardRef(({ onProblemTokenEdit }, ref) => (
    <button
      type="button"
      ref={ref}
      aria-label="Edit token"
      onClick={() => onProblemTokenEdit?.({ id: 'JL-0001', from: 0, to: 24 })}
    >
      Edit token
    </button>
  )),
}));

import ExamEditor from '../v2/pages/ExamEditor.jsx';

const EXAM = {
  id: 'exam-1',
  name: 'Picker filters',
  sections: [{ name: 'Main Round', slotCount: 3 }],
  packetConfig: { masterLatex: '\\documentclass{article}\n\\problem{JL-0001}' },
  examProblemAssignments: [],
};

const BANK = [
  {
    id: 'p1',
    displayId: 'A-1',
    stage: 'Ready',
    topics: ['Algebra'],
    difficulty: 2,
    endorsements: 2,
    latex: 'Algebra easy',
  },
  {
    id: 'p2',
    displayId: 'G-1',
    stage: 'Ready',
    topics: ['Geometry'],
    difficulty: 8,
    endorsements: 0,
    latex: 'Geometry hard',
  },
  {
    id: 'p3',
    displayId: 'G-2',
    stage: 'Ready',
    topics: ['Geometry', 'Algebra'],
    difficulty: 5,
    endorsements: 1,
    latex: 'Geometry and algebra',
  },
];

const show = () =>
  render(
    <MemoryRouter initialEntries={['/exams/exam-1/edit']}>
      <Routes>
        <Route path="/exams/:id/edit" element={<ExamEditor />} />
      </Routes>
    </MemoryRouter>
  );

const openPicker = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Edit token' }));
  await screen.findByRole('button', { name: /^Tags/ });
};

const codes = () =>
  screen
    .queryAllByRole('row')
    .map((row) => row.textContent)
    .filter(Boolean);

beforeEach(() => {
  vi.clearAllMocks();
  api.put.mockResolvedValue({ data: { revision: 8 } });
  api.post.mockResolvedValue({ data: {} });
  api.get.mockImplementation((url) => {
    if (url === '/exams/exam-1') return Promise.resolve({ data: EXAM });
    if (url === '/problems') return Promise.resolve({ data: BANK });
    if (url === '/problems/JL-0001') return Promise.resolve({ data: BANK[0] });
    return Promise.resolve({ data: [] });
  });
});

afterEach(cleanup);

describe('exam picker filters', () => {
  it('replaces the problem count with tag, difficulty and endorsement filters', async () => {
    show();
    await openPicker();

    expect(screen.queryByText(/\d+ problems?/)).toBeNull();
    expect(screen.getByRole('button', { name: /^Tags/ })).toBeTruthy();
    expect(screen.getByLabelText('Filter by difficulty')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Endorsed' }).getAttribute('aria-pressed')).toBe(
      'false'
    );

    fireEvent.click(screen.getByRole('button', { name: /^Tags/ }));
    const dialog = screen.getByRole('dialog', { name: 'Filter problems by tag' });
    expect(dialog).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Geometry' }));

    expect(screen.queryByText('A-1')).toBeNull();
    expect(screen.getByText('G-1')).toBeTruthy();
    expect(screen.getByText('G-2')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Filter by difficulty'), {
      target: { value: 'hard' },
    });
    expect(screen.queryByText('G-2')).toBeNull();
    expect(screen.getByText('G-1')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByText('A-1')).toBeTruthy();
    expect(screen.getByText('G-1')).toBeTruthy();
    expect(screen.getByText('G-2')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Endorsed' }));
    expect(screen.queryByText('G-1')).toBeNull();
    expect(screen.getByText('A-1')).toBeTruthy();
    expect(screen.getByText('G-2')).toBeTruthy();
  });

  it('narrows multiple tags to all of them when All is chosen', async () => {
    show();
    await openPicker();
    fireEvent.click(screen.getByRole('button', { name: /^Tags/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Algebra' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Geometry' }));

    expect(codes().join(' ')).toContain('A-1');
    expect(codes().join(' ')).toContain('G-1');
    expect(codes().join(' ')).toContain('G-2');

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.queryByText('A-1')).toBeNull();
    expect(screen.queryByText('G-1')).toBeNull();
    expect(screen.getByText('G-2')).toBeTruthy();
  });

  it('shows the empty state when the filters exclude every row', async () => {
    show();
    await openPicker();
    fireEvent.click(screen.getByRole('button', { name: 'Endorsed' }));
    fireEvent.change(screen.getByLabelText('Filter by difficulty'), {
      target: { value: 'unrated' },
    });
    expect(screen.getByText('No problems match that search or filters.')).toBeTruthy();
  });
});
