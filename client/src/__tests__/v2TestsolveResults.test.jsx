// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
const demo = vi.hoisted(() => ({ isDemo: true }));
vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'solver-1', name: 'Test Solver' } }) }));
vi.mock('../utils/DemoContext.jsx', () => ({ useDemo: () => ({ isDemo: demo.isDemo }) }));
vi.mock('../components/latex/LatexEditor.jsx', () => ({ default: ({ value, onChange, label }) => <textarea aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} /> }));
vi.mock('../components/KatexRenderer.jsx', () => ({ default: ({ latex }) => <span>{latex}</span> }));
vi.mock('../v2/pages/ExamEditor.jsx', () => ({ default: () => null }));

import Testsolve from '../v2/pages/Testsolve.jsx';

function renderTestsolve(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/exams/:id/testsolve" element={<Testsolve />} />
        <Route path="/exams/:id/testsolve/results" element={<Testsolve />} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  demo.isDemo = true;
  api.get.mockImplementation((url) => {
    if (url.startsWith('/exams/e1')) return Promise.reject(new Error('use demo fixture'));
    return Promise.resolve({ data: {} });
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('test-solve results', () => {
  it('shows score totals that match the four solver scores and removes the old average grade', async () => {
    renderTestsolve('/exams/e1/testsolve/results');

    expect(await screen.findByText('3.75')).toBeTruthy();
    expect(screen.getAllByText('3/4').length).toBeGreaterThan(0);
    expect(screen.getByText('65%')).toBeTruthy();
    expect(screen.getByText('across 5 problems')).toBeTruthy();
    expect(screen.getAllByText('Correct').length).toBeGreaterThanOrEqual(3);
    expect(screen.getAllByText('Partial').length).toBeGreaterThan(0);
    expect(screen.queryByText('Avg grade')).toBeNull();
    expect(screen.queryByText('0.96')).toBeNull();

    const detail = screen.getByRole('complementary', { name: 'Problem detail' });
    expect(within(detail).getByText('3.75 / 4')).toBeTruthy();
    expect(within(detail).getByText('Chloe Park')).toBeTruthy();
  });

  it('moves the inspector to the selected problem and expands its solver response', async () => {
    renderTestsolve('/exams/e1/testsolve/results');

    fireEvent.click(await screen.findByRole('button', { name: /Problem 4, CP-0055/ }));

    const detail = screen.getByRole('complementary', { name: 'Problem detail' });
    expect(within(detail).getByText((content, node) => node?.className === 'v2-exam-results__navpos' && node.textContent === 'Problem 4 of 10')).toBeTruthy();
    expect(within(detail).getByText('3.25 / 4')).toBeTruthy();

    fireEvent.click(within(detail).getByRole('button', { name: /Maya Lin/ }));
    expect(within(detail).getByText(/I included 1\. It has one divisor, not three\./)).toBeTruthy();
    expect(within(detail).getByText('Ambiguous')).toBeTruthy();
  });

  it('resizes the inspector with the keyboard and remembers the width', async () => {
    renderTestsolve('/exams/e1/testsolve/results');

    const separator = await screen.findByRole('separator', { name: 'Resize problem detail' });
    expect(separator.getAttribute('aria-valuenow')).toBe('390');

    fireEvent.keyDown(separator, { key: 'ArrowLeft' });
    expect(separator.getAttribute('aria-valuenow')).toBe('406');
    expect(localStorage.getItem('prose_testsolve_results_pane')).toBe('406');

    fireEvent.keyDown(separator, { key: 'Home' });
    expect(separator.getAttribute('aria-valuenow')).toBe('390');
  });

  it('opens a read-only paper preview and pages through the placed problems', async () => {
    renderTestsolve('/exams/e1/testsolve?view=preview');

    expect(await screen.findByText(/Preview only\. No attempt is started or saved\./)).toBeTruthy();
    expect(screen.getByText(/Problem 1 of 9/)).toBeTruthy();
    expect(screen.queryByLabelText('Exam password')).toBeNull();
    expect(api.post).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Next problem' }));
    expect(screen.getByText(/Problem 2 of 9/)).toBeTruthy();
    expect(screen.getByText(/triangle ABC/)).toBeTruthy();
  });

  it('reads real responses from problemResponses and omits the demo score column', async () => {
    demo.isDemo = false;
    api.get.mockImplementation((url) => {
      if (url === '/exams/real-exam') {
        return Promise.resolve({
          data: {
            id: 'real-exam',
            name: 'Real exam',
            sections: [{ slotCount: 1 }],
            examProblemAssignments: [],
          },
        });
      }
      if (url === '/testsolve/results/real-exam') {
        return Promise.resolve({
          data: {
            slots: [{ slotIndex: 0, label: 'Q1', latex: 'Find $x$.' }],
            sessions: [{
              id: 'session-1',
              solverName: 'Ada Lovelace',
              submittedAt: '2026-11-22T10:00:00.000Z',
              problemResponses: [{
                id: 'response-1',
                slotIndex: 0,
                sectionIndex: 0,
                answer: '42',
                workArea: 'Set $x=42$.',
                comment: 'Clear and unambiguous.',
                issueTags: ['Typo'],
                flagged: true,
                timeMinutes: 5,
              }],
              overall: null,
            }],
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    renderTestsolve('/exams/real-exam/testsolve/results');

    expect(await screen.findByText('Ada Lovelace')).toBeTruthy();
    expect(screen.getByText('42')).toBeTruthy();
    expect(screen.getByText('Set $x=42$.')).toBeTruthy();
    expect(screen.getByText('Clear and unambiguous.')).toBeTruthy();
    expect(screen.getAllByText('Typo').length).toBeGreaterThan(0);
    expect(screen.queryByText('Score')).toBeNull();
    expect(screen.queryByText('Avg grade')).toBeNull();
  });
});
