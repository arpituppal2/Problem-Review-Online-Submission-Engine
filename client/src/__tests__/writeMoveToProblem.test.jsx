// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

expect.extend(jestDomMatchers);
afterEach(cleanup);

const { get, post, put, patch } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
}));

vi.mock('../utils/api.js', () => ({
  default: { get, post, put, patch },
}));

vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({
    user: { id: 'u1', name: 'Author Alice', organization: { name: 'Math Olympiad' } },
  }),
}));

vi.mock('../utils/DemoContext.jsx', () => ({
  useDemo: () => ({ isDemo: false }),
  useOptionalDemo: () => ({ isDemo: false }),
}));

vi.mock('../components/latex/LatexEditor.jsx', () => ({
  default: ({ value, onChange, label, placeholder }) => (
    <textarea
      aria-label={label}
      placeholder={placeholder}
      value={value || ''}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}));

import Write from '../v2/pages/Write.jsx';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

function renderWrite(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/drafts/:draftId" element={<><Write /><LocationProbe /></>} />
        <Route path="/write" element={<><Write /><LocationProbe /></>} />
        <Route path="/problem/:problemId" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

const incompleteDraft = {
  id: 'd-incomplete',
  name: 'Incomplete draft',
  content: 'Incomplete draft statement',
  tags: [],
  updatedAt: '2026-12-18T10:00:00.000Z',
  problem: {
    solution: '',
    answer: '',
    notes: 'Keep the note',
    difficulty: 4,
  },
};

describe('Move to Problem', () => {
  let pad;

  beforeEach(() => {
    pad = { files: [incompleteDraft], activeFileId: '', content: '' };
    get.mockReset();
    post.mockReset();
    put.mockReset();
    patch.mockReset();
    get.mockImplementation((url) => {
      if (url === '/user/scratchpad') return Promise.resolve({ data: JSON.parse(JSON.stringify(pad)) });
      return Promise.resolve({ data: {} });
    });
    put.mockImplementation((url, body) => {
      if (url === '/user/scratchpad') pad = JSON.parse(JSON.stringify(body));
      return Promise.resolve({ data: { success: true } });
    });
    post.mockResolvedValue({ data: { id: 'CP-0100', displayId: 'CP-0100' } });
  });

  it('saves pending edits and opens an incomplete draft in Write Problem instead of Problem Inventory', async () => {
    renderWrite('/drafts/d-incomplete');

    expect(await screen.findByDisplayValue('Incomplete draft statement')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Problem'), {
      target: { value: 'Edited incomplete draft statement' },
    });
    const move = screen.getByRole('button', { name: 'Move to Problem' });
    expect(move).toBeEnabled();
    expect(screen.getByTestId('location')).toHaveTextContent('/drafts/d-incomplete');

    fireEvent.click(move);

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/write'));
    expect(post).not.toHaveBeenCalledWith('/problems', expect.anything());
    expect(pad.files.find((file) => file.id === 'd-incomplete').content).toContain(
      'Edited incomplete draft statement',
    );
    expect(await screen.findByDisplayValue('Edited incomplete draft statement')).toBeInTheDocument();
    expect(screen.getByLabelText('Solution')).toHaveValue('');
    expect(screen.getByLabelText('Answer')).toHaveValue('');
    expect(screen.getByLabelText('Notes')).toHaveValue('Keep the note');
    const difficulty = screen.getByRole('group', { name: 'Difficulty' });
    expect(difficulty.querySelector('.v2-difficulty__value b').textContent).toBe('4');
    expect(within(difficulty).getByText('Medium')).toBeInTheDocument();

    const submit = screen.getByRole('button', { name: 'Submit for review' });
    expect(submit).toBeDisabled();
    expect(screen.getAllByRole('tooltip')[0]).toHaveTextContent('Missing: Answer, Solution, Tags');
  });

  it('hydrates /write from the latest scratchpad entry when opened with a draft transfer id', async () => {
    pad.files = [
      {
        ...incompleteDraft,
        content: 'Latest saved statement',
        problem: { ...incompleteDraft.problem, answer: '9' },
      },
    ];
    render(
      <MemoryRouter initialEntries={[{ pathname: '/write', state: { draftTransferId: 'd-incomplete' } }]}>
        <Routes>
          <Route path="/write" element={<><Write /><LocationProbe /></>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByDisplayValue('Latest saved statement')).toBeInTheDocument();
    expect(screen.getByLabelText('Answer')).toHaveValue('9');
    expect(screen.getByTestId('location')).toHaveTextContent('/write');
    expect(screen.getAllByRole('tooltip')[0]).toHaveTextContent('Missing: Solution, Tags');
  });

  it('submits the moved draft and removes it from Drafts after review submission', async () => {
    pad.files = [
      {
        ...incompleteDraft,
        tags: ['Algebra'],
        problem: {
          solution: 'Use AM-GM.',
          answer: '4',
          notes: 'Keep the note',
          difficulty: 6,
        },
      },
    ];
    renderWrite('/drafts/d-incomplete');

    expect(await screen.findByDisplayValue('Incomplete draft statement')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Move to Problem' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/write'));

    const submit = await screen.findByRole('button', { name: 'Submit for review' });
    await waitFor(() => expect(submit).toBeEnabled());
    const published = vi.fn();
    window.addEventListener('prose:scout-problem-published', published);
    fireEvent.click(submit);

    await waitFor(() => expect(post).toHaveBeenCalledWith('/problems', expect.any(Object)));
    const payload = post.mock.calls.find(([url]) => url === '/problems')[1];
    expect(payload.sourceDraftKeys).toContain('d-incomplete');
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/problem/CP-0100'));
    expect(published).toHaveBeenCalledTimes(1);
    expect(published.mock.calls[0][0].detail).toMatchObject({
      problemId: 'CP-0100',
      displayId: 'CP-0100',
    });
    expect(published.mock.calls[0][0].detail.draftKeys).toContain('d-incomplete');
    window.removeEventListener('prose:scout-problem-published', published);
    const scratchpadPuts = put.mock.calls.filter(([url]) => url === '/user/scratchpad');
    expect(scratchpadPuts.some(([, body]) => body.files.length === 0)).toBe(true);
  });
});
