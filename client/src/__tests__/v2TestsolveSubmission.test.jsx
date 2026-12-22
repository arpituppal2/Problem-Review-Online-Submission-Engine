// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
const auth = vi.hoisted(() => ({ user: { id: 'solver-1', name: 'Test Solver' } }));
const demo = vi.hoisted(() => ({ isDemo: false }));
vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({ useAuth: () => auth }));
vi.mock('../utils/DemoContext.jsx', () => ({ useDemo: () => ({ isDemo: demo.isDemo }) }));
vi.mock('../components/latex/LatexEditor.jsx', () => ({ default: ({ value, onChange, label }) => <textarea aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} /> }));
vi.mock('../components/KatexRenderer.jsx', () => ({ default: ({ latex }) => <span>{latex}</span> }));
vi.mock('../v2/pages/ExamEditor.jsx', () => ({ default: () => null }));

import Testsolve from '../v2/pages/Testsolve.jsx';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); sessionStorage.clear(); });
beforeEach(() => {
  vi.clearAllMocks();
  auth.user = { id: 'solver-1', name: 'Test Solver' };
  demo.isDemo = false;
  const session = { sessionId: 'session-1', examId: 'exam-1', startedAt: new Date(Date.now() - 120_000).toISOString(), testName: 'Test exam', timeLimit: 60, problems: [{ problemId: 'problem-1', slotIndex: 0, sectionIndex: 0, latex: 'Question' }] };
  api.get.mockImplementation((url) => Promise.resolve({ data: url === '/testsolve/session/session-1' ? session : { id: 'exam-1', name: 'Test exam', sections: [{ slotCount: 1 }], examProblemAssignments: [] } }));
  api.post.mockImplementation((url) => {
    if (url === '/testsolve/start') return Promise.resolve({ data: session });
    return Promise.reject(new Error('server failed'));
  });
});

function renderTestsolve(path = '/exams/exam-1/testsolve') {
  return render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/exams/:id/testsolve" element={<Testsolve />} /><Route path="/exams/:id/testsolve/results" element={<Testsolve />} /></Routes></MemoryRouter>);
}

async function enterWork() {
  fireEvent.change(await screen.findByLabelText('Exam password'), { target: { value: 'test-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Start test-solve' }));
  await screen.findByText('Question');
  fireEvent.change(screen.getByLabelText('Work for problem 1'), { target: { value: 'My reasoning' } });
  fireEvent.change(screen.getByLabelText('Answer'), { target: { value: '42' } });
  fireEvent.click(screen.getByRole('button', { name: 'Typo' }));
  fireEvent.click(screen.getByRole('button', { name: 'Submit test-solve' }));
  fireEvent.change(screen.getByLabelText('General comments'), { target: { value: 'Overall note' } });
}

describe('test-solve submissions', () => {
  it('opens a sample problem immediately in demo mode without using a session', async () => {
    demo.isDemo = true;
    renderTestsolve();

    expect(await screen.findByText('Problem 1 of 1')).toBeTruthy();
    expect(screen.queryByLabelText('Exam password')).toBeNull();
    expect(screen.getByText(/Two weights/)).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Submit test-solve' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Submit test-solve' }));

    expect(await screen.findByText('Test-solve submitted')).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('sends actual work and retains it after a failed submission', async () => {
    renderTestsolve();
    await enterWork();
    fireEvent.click(screen.getByRole('button', { name: 'Submit test-solve' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/couldn.t submit/i));
    expect(api.post).toHaveBeenLastCalledWith('/testsolve/session/session-1/submit', expect.objectContaining({
      responses: [expect.objectContaining({ slotIndex: 0, problemId: 'problem-1', answer: '42', workArea: 'My reasoning', issueTags: ['Typo'], flagged: true, timeMinutes: expect.any(Number) })],
      overall: expect.objectContaining({ generalComments: 'Overall note' }),
    }));
    expect(screen.getByLabelText('General comments').value).toBe('Overall note');
    expect(screen.queryByText('Test-solve submitted')).toBeNull();
  });

  it('restores the session, answers and overall notes after a page reload', async () => {
    const mounted = renderTestsolve();
    await enterWork();
    mounted.unmount();
    renderTestsolve('/exams/exam-1/testsolve?view=overall');
    expect((await screen.findByLabelText('General comments')).value).toBe('Overall note');
    expect(api.get).toHaveBeenCalledWith('/testsolve/session/session-1');
    fireEvent.click(screen.getByRole('button', { name: 'Submit test-solve' }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(api.post).toHaveBeenLastCalledWith('/testsolve/session/session-1/submit', expect.objectContaining({
      responses: [expect.objectContaining({ answer: '42', workArea: 'My reasoning' })],
    }));
  });

  it('does not show cached statements when access revalidation fails', async () => {
    const mounted = renderTestsolve();
    await enterWork();
    expect(sessionStorage.getItem('prose:testsolve:solver-1:exam-1')).not.toContain('Question');
    mounted.unmount();
    api.get.mockImplementation((url) => url.startsWith('/testsolve/session/') ? Promise.reject(new Error('revoked')) : Promise.resolve({ data: { id: 'exam-1' } }));
    renderTestsolve();
    expect((await screen.findByRole('alert')).textContent).toMatch(/couldn.t resume/i);
    expect(screen.queryByText('Question')).toBeNull();
    expect(sessionStorage.getItem('prose:testsolve:solver-1:exam-1')).toContain('My reasoning');
  });

  it('does not restore another user’s draft', async () => {
    const mounted = renderTestsolve();
    await enterWork();
    mounted.unmount();
    auth.user = { id: 'solver-2', name: 'Other solver' };
    renderTestsolve();
    expect(screen.getByLabelText('Exam password')).toBeTruthy();
    expect(screen.queryByText('Question')).toBeNull();
  });

  it('warns when browser storage cannot save the draft', async () => {
    vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => { throw new Error('storage denied'); }, removeItem: () => {} });
    renderTestsolve();
    fireEvent.change(await screen.findByLabelText('Exam password'), { target: { value: 'test-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start test-solve' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/cannot save your draft/i);
    expect(screen.getByText('Question')).toBeTruthy();
  });

  it('uses the server start time rather than resetting the timer', async () => {
    renderTestsolve();
    fireEvent.change(await screen.findByLabelText('Exam password'), { target: { value: 'test-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start test-solve' }));
    const timer = await screen.findByLabelText(/minutes .* seconds remaining/);
    // The timer renders 00:00 until the deadline effect flushes, so wait for the
    // value rather than reading whatever the first paint happened to show.
    await waitFor(() => {
      expect(timer.textContent.trim()).toMatch(/^5[6-8]:[0-5]\d/);
    });
    expect(timer.textContent.trim()).not.toMatch(/^(59|60):/);
  });

  it('automatically submits when the server start time has already expired and retains work on failure', async () => {
    api.post.mockImplementation((url) => url === '/testsolve/start'
      ? Promise.resolve({ data: { sessionId: 'session-1', examId: 'exam-1', startedAt: new Date(Date.now() - 61 * 60_000).toISOString(), timeLimit: 60, problems: [{ problemId: 'problem-1', sectionIndex: 0, slotIndex: 0, latex: 'Question' }] } })
      : Promise.reject(new Error('offline')));
    renderTestsolve();
    fireEvent.change(await screen.findByLabelText('Exam password'), { target: { value: 'test-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start test-solve' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/couldn.t submit/i);
    expect(api.post).toHaveBeenCalledWith('/testsolve/session/session-1/submit', expect.any(Object));
    expect(screen.getByText('Question')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry submission' })).toBeTruthy();
  });

  it('does not show sample results when the real results request fails', async () => {
    api.get.mockImplementation((url) => url.startsWith('/testsolve/results/') ? Promise.reject(new Error('offline')) : Promise.resolve({ data: { id: 'exam-1', name: 'Test exam' } }));
    render(<MemoryRouter initialEntries={['/exams/exam-1/testsolve/results']}><Routes><Route path="/exams/:id/testsolve/results" element={<Testsolve />} /></Routes></MemoryRouter>);
    expect((await screen.findByRole('alert')).textContent).toMatch(/couldn.t load/i);
    expect(screen.queryByText('Chloe Park')).toBeNull();
  });

  it('loads invite candidates from the non-admin roster endpoint', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/workspace/roster') return Promise.resolve({ data: [{ userId: 'u1', name: 'Roster Solver', initials: 'RS' }] });
      if (url === '/exams/exam-1/testsolve/config') return Promise.resolve({ data: { password: 'pw', timeLimit: 60 } });
      return Promise.resolve({ data: { id: 'exam-1', name: 'Test exam', sections: [{ slotCount: 1 }], examProblemAssignments: [] } });
    });
    renderTestsolve('/exams/exam-1/testsolve?invite=1');
    expect(await screen.findByText('Roster Solver')).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith('/workspace/roster');
    expect(api.get).not.toHaveBeenCalledWith('/workspace/members');
  });

  it('shows submission confirmation only after the server accepts it', async () => {
    api.post.mockImplementation((url) => url === '/testsolve/start'
      ? Promise.resolve({ data: { sessionId: 'session-1', examId: 'exam-1', startedAt: new Date().toISOString(), testName: 'Test exam', problems: [{ problemId: 'problem-1', slotIndex: 0, sectionIndex: 0, latex: 'Question' }] } })
      : Promise.resolve({ data: { ok: true } }));
    renderTestsolve();
    await enterWork();
    fireEvent.click(screen.getByRole('button', { name: 'Submit test-solve' }));
    expect(await screen.findByText('Test-solve submitted')).toBeTruthy();
  });
});
