// @vitest-environment jsdom
import React, { forwardRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));
const demo = vi.hoisted(() => ({ isDemo: false }));
vi.mock('../utils/api.js', () => ({ default: api, resolvePdfUrl: (url) => url }));
vi.mock('../utils/DemoContext.jsx', () => ({ useDemo: () => demo }));
vi.mock('../utils/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('../components/latex/LatexEditor.jsx', () => ({
  default: forwardRef(({ value, label, onChange, onProblemTokenEdit }, ref) => (
    <div>
      <textarea
        ref={ref}
        aria-label={label}
        value={value}
        onChange={(event) => onChange?.(event.target.value)}
      />
      <button
        type="button"
        onClick={() =>
          onProblemTokenEdit?.({
            id: 'P-1',
            from: String(value).indexOf('\\problem{}'),
            to: String(value).indexOf('\\problem{}') + '\\problem{}'.length,
          })
        }
      >
        Edit problem token
      </button>
    </div>
  )),
}));
vi.mock('../components/KatexRenderer.jsx', () => ({
  default: ({ latex }) => <span>{latex}</span>,
}));

import ExamEditor from '../v2/pages/ExamEditor.jsx';
import ExamDetail from '../v2/pages/ExamDetail.jsx';

const SOURCE = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\problem{P-1}',
  '% keep this custom tail',
  '\\end{document}',
].join('\n');

const exam = (overrides = {}) => ({
  id: 'exam-1',
  name: 'Audit exam',
  revision: 4,
  lifecycle: 'Draft',
  sections: [{ name: 'Main Round', slotCount: 2 }],
  packetConfig: { masterLatex: SOURCE },
  examProblemAssignments: [
    {
      id: 'a1',
      sectionIndex: 0,
      slotIndex: 0,
      problemId: 'p1',
      problem: { id: 'p1', displayId: 'P-1', latex: 'Find x', topics: ['Algebra'], difficulty: '4' },
    },
  ],
  viewerAccess: { canView: true, canEdit: true, canComment: true, canManageAccess: true },
  ...overrides,
});

function showEditor() {
  return render(
    <MemoryRouter initialEntries={['/exams/exam-1/edit']}>
      <Routes>
        <Route path="/exams/:id/edit" element={<ExamEditor />} />
      </Routes>
    </MemoryRouter>
  );
}

afterEach(cleanup);

beforeEach(() => {
  vi.clearAllMocks();
  demo.isDemo = false;
  api.put.mockResolvedValue({ data: { revision: 5 } });
  api.post.mockResolvedValue({ data: { url: '/api/pdf/demo', pages: 1 } });
  api.get.mockImplementation((url) => {
    if (url === '/exams/exam-1') return Promise.resolve({ data: exam() });
    if (String(url).startsWith('/problems')) return Promise.resolve({ data: [] });
    return Promise.resolve({ data: [] });
  });
});

describe('exam export authorization', () => {
  it('loads full answer keys through the exam-scoped export endpoint', async () => {
    api.post.mockImplementation((url) => {
      if (url === '/exams/exam-1/export-problems') {
        return Promise.resolve({
          data: {
            problems: [
              {
                id: 'p1',
                displayId: 'P-1',
                latex: 'Find x',
                answer: '42',
                solution: 'Because $x=42$.',
                topics: ['Algebra'],
                difficulty: '4',
              },
            ],
          },
        });
      }
      if (url === '/compile') {
        return Promise.resolve({ data: { url: '/api/pdf/demo', pages: 1 } });
      }
      return Promise.resolve({ data: {} });
    });

    showEditor();
    await screen.findByLabelText('Exam LaTeX');
    fireEvent.click(screen.getByRole('button', { name: 'More builder actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Download answer key' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        '/exams/exam-1/export-problems',
        expect.objectContaining({ codes: ['P-1'] })
      )
    );
    await waitFor(() => {
      const compileCall = api.post.mock.calls.find(([url]) => url === '/compile');
      expect(compileCall).toBeTruthy();
      expect(compileCall[1].latex).toContain('42');
      expect(compileCall[1].latex).not.toContain('No answer provided');
    });
  });
});

describe('exam builder safety', () => {
  it('fails closed without packetConfig instead of generating and saving a default source', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/exams/exam-1') {
        return Promise.resolve({
          data: exam({ packetConfig: undefined, viewerAccess: { canView: true, canEdit: true } }),
        });
      }
      return Promise.resolve({ data: [] });
    });

    showEditor();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/no saved document source/i);
    expect(screen.queryByLabelText('Exam LaTeX')).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(api.put).not.toHaveBeenCalled();
  });

  it('does not autosave a phantom source just because the builder opened', async () => {
    const syncable = exam({
      packetConfig: {
        masterLatex: SOURCE,
        files: {
          'exam.tex': SOURCE,
          'rubric.tex': '\\begin{document}\\problem{}\\end{document}',
          'solutions.tex': '\\begin{document}\\problem{}\\end{document}',
        },
      },
    });
    api.get.mockImplementation((url) => {
      if (url === '/exams/exam-1') return Promise.resolve({ data: syncable });
      if (String(url).startsWith('/problems')) return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    });

    showEditor();
    await screen.findByLabelText('Exam LaTeX');
    await new Promise((resolve) => setTimeout(resolve, 850));
    expect(api.put).not.toHaveBeenCalled();
  });

  it('creates an exam slot when a problem is added from the live picker', async () => {
    const pickerProblem = {
      id: 'p1',
      displayId: 'P-1',
      latex: 'Find x',
      topics: ['Algebra'],
      difficulty: '4',
      stage: 'Endorsed',
      latestVersion: 3,
      approval: { version: 3, revisionId: 'r3' },
    };
    const editable = exam({
      packetConfig: {
        masterLatex: [
          '\\documentclass{article}',
          '\\begin{document}',
          '\\problem{}',
          '% keep this custom tail',
          '\\end{document}',
        ].join('\n'),
      },
      examProblemAssignments: [],
    });
    api.get.mockImplementation((url) => {
      if (url === '/exams/exam-1') return Promise.resolve({ data: editable });
      if (url === '/problems') {
        return Promise.resolve({
          data: [
            {
              id: 'p1',
              displayId: 'P-1',
              latex: 'Find x',
              stage: 'Endorsed',
              topics: ['Algebra'],
              difficulty: '4',
            },
          ],
        });
      }
      if (url === '/problems/P-1') return Promise.resolve({ data: pickerProblem });
      return Promise.resolve({ data: [] });
    });
    api.post.mockImplementation((url) => {
      if (url === '/exams/exam-1/problems') {
        return Promise.resolve({
          data: {
            ...editable,
            revision: 5,
            packetConfig: { ...editable.packetConfig },
            examProblemAssignments: [
              {
                id: 'a-new',
                sectionIndex: 0,
                slotIndex: 0,
                problemId: 'p1',
                pinnedVersion: 3,
                pinnedContent: { displayId: 'P-1', latex: 'Find x', topics: ['Algebra'], difficulty: '4' },
                problem: { id: 'p1', displayId: 'P-1', latex: 'Find x', topics: ['Algebra'], difficulty: '4' },
              },
            ],
          },
        });
      }
      if (url === '/compile') return Promise.resolve({ data: { url: '/api/pdf/demo', pages: 1 } });
      return Promise.resolve({ data: {} });
    });

    showEditor();
    await screen.findByLabelText('Exam LaTeX');
    fireEvent.click(screen.getByRole('button', { name: 'Edit problem token' }));
    fireEvent.click(await screen.findByText('P-1'));
    fireEvent.click(await screen.findByRole('button', { name: 'Add to Exam' }));
    const pinButton = await screen.findByRole('button', { name: /Pin v3/ });
    fireEvent.click(pinButton);

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        '/exams/exam-1/problems',
        expect.objectContaining({ problemId: 'p1', revisionId: 'r3' })
      )
    );
    await waitFor(() => {
      const save = api.put.mock.calls.find(([url]) => url === '/exams/exam-1');
      expect(save).toBeTruthy();
      expect(save[1].packetConfig.masterLatex).toContain('\\problem{P-1}');
      expect(save[1].packetConfig.masterLatex).toContain('% keep this custom tail');
      expect(save[1].packetConfig.masterLatex).not.toContain('\\problem{}');
    });
  });
});

describe('exam detail view-only access', () => {
  it('hides Open builder when viewerAccess.canEdit is false', async () => {
    api.get.mockImplementation((url) => {
      if (url.endsWith('/comments') || url.endsWith('/revisions') || url.endsWith('/workspace/roster')) {
        return Promise.resolve({ data: [] });
      }
      return Promise.resolve({
        data: exam({
          packetConfig: undefined,
          viewerAccess: { canView: true, canEdit: false, canComment: true, canManageAccess: false },
        }),
      });
    });
    render(
      <MemoryRouter initialEntries={['/exams/exam-1']}>
        <Routes>
          <Route path="/exams/:id" element={<ExamDetail />} />
        </Routes>
      </MemoryRouter>
    );
    await screen.findByRole('heading', { name: 'Audit exam' });
    expect(screen.queryByRole('button', { name: /Open builder/ })).toBeNull();
  });
});
