// @vitest-environment jsdom
import React, { forwardRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock('../utils/api.js', () => ({ default: api, resolvePdfUrl: (url) => url }));
vi.mock('../utils/DemoContext.jsx', () => ({ useDemo: () => ({ isDemo: false }) }));
vi.mock('../components/latex/LatexEditor.jsx', () => ({
  default: forwardRef(({ value, label, onChange }, ref) => (
    <textarea
      ref={ref}
      aria-label={label}
      value={value}
      onChange={(event) => onChange?.(event.target.value)}
    />
  )),
}));
vi.mock('../components/KatexRenderer.jsx', () => ({
  default: ({ latex }) => <span>{latex}</span>,
}));

import ExamEditor, { parsePageSelection } from '../v2/pages/ExamEditor.jsx';

const SOURCE = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\problem{WP12-MISSING}',
  '\\end{document}',
].join('\n');

const EXAM = {
  id: 'exam-1',
  name: 'Compile guard',
  sections: [{ name: 'Main Round', slotCount: 1 }],
  packetConfig: { masterLatex: SOURCE },
  examProblemAssignments: [
    {
      id: 'a1',
      sectionIndex: 0,
      slotIndex: 0,
      problemId: 'p1',
      problem: {
        id: 'p1',
        displayId: 'WP12-A',
        latex: 'Compute $2+2$.',
        topics: ['Algebra'],
        difficulty: '3',
      },
    },
  ],
};

const show = () =>
  render(
    <MemoryRouter initialEntries={['/exams/exam-1']}>
      <Routes>
        <Route path="/exams/:id" element={<ExamEditor />} />
      </Routes>
    </MemoryRouter>
  );

afterEach(cleanup);

beforeEach(() => {
  vi.clearAllMocks();
  api.put.mockResolvedValue({ data: { revision: 8 } });
  api.get.mockImplementation((url) => {
    if (url === '/exams/exam-1') return Promise.resolve({ data: EXAM });
    if (url === '/problems') return Promise.resolve({ data: [] });
    if (url === '/problems/WP12-MISSING') {
      return Promise.reject(
        Object.assign(new Error('missing'), {
          response: { data: { error: { message: 'Problem not found' } } },
        })
      );
    }
    return Promise.resolve({ data: [] });
  });
});

describe('exam compile guard', () => {
  it('blocks the compile request and reports an unresolved \\problem ID', async () => {
    show();
    const button = await screen.findByRole('button', { name: 'Recompile exam' });
    fireEvent.click(button);

    await waitFor(() => {
      const alerts = screen.getAllByRole('alert').map((el) => el.textContent).join(' ');
      expect(alerts).toContain('WP12-MISSING');
    });
    expect(api.post).not.toHaveBeenCalled();
  });
});

describe('exam download options', () => {
  it('keeps typed page order and expands a reversed range', () => {
    expect(parsePageSelection('2, 1', 4)).toEqual([2, 1]);
    expect(parsePageSelection('4-2', 4)).toEqual([4, 3, 2]);
    expect(parsePageSelection('1-2, 4', 4)).toEqual([1, 2, 4]);
    expect(() => parsePageSelection('5', 4)).toThrow('Pages must be between 1 and 4.');
  });

  it('offers all pages, a page range, and source downloads', async () => {
    show();
    await screen.findByLabelText('Exam LaTeX');

    fireEvent.click(screen.getByRole('button', { name: 'Download options' }));

    expect(screen.getByRole('menuitem', { name: 'All pages' })).not.toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Choose pages…' })).not.toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Source (.zip)' })).not.toBeNull();
  });
});

describe('exam layout switch', () => {
  it('offers a Switch to PDF control when only the editor is visible', async () => {
    show();
    await screen.findByLabelText('Exam LaTeX');

    fireEvent.click(screen.getByRole('button', { name: 'Layout options' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Editor only/ }));

    const workspace = document.querySelector('.v2-exam-workspace');
    expect(workspace.classList.contains('v2-exam-workspace--editor')).toBe(true);
    const switchToPdf = screen.getByRole('button', { name: 'Switch to PDF' });
    fireEvent.click(switchToPdf);

    expect(workspace.classList.contains('v2-exam-workspace--pdf')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Switch to PDF' })).toBeNull();
  });
});

describe('exam compile failure', () => {
  beforeEach(() => {
    api.get.mockImplementation((url) => {
      if (url === '/exams/exam-1') {
        return Promise.resolve({
          data: {
            id: 'exam-1',
            name: 'Broken compile',
            sections: [{ name: 'Main Round', slotCount: 1 }],
            packetConfig: { masterLatex: SOURCE.replace('WP12-MISSING', 'WP12-A') },
            examProblemAssignments: [
              {
                id: 'a1',
                sectionIndex: 0,
                slotIndex: 0,
                problemId: 'p1',
                problem: {
                  id: 'p1',
                  displayId: 'WP12-A',
                  latex: 'Compute $2+2$.',
                  topics: ['Algebra'],
                  difficulty: '3',
                },
              },
            ],
          },
        });
      }
      if (url === '/problems') return Promise.resolve({ data: [] });
      if (url === '/problems/WP12-A') {
        return Promise.resolve({ data: { displayId: 'WP12-A', latex: 'Compute $2+2$.', answer: '4' } });
      }
      return Promise.resolve({ data: [] });
    });
    api.post.mockRejectedValue(
      Object.assign(new Error('compile failed'), {
        response: {
          data: {
            error: {
              message: 'error: Undefined control sequence.\nl.3 \\problem{WP12-A}',
            },
          },
        },
      })
    );
  });

  it('replaces the PDF pane with the compiler report', async () => {
    show();
    await screen.findByLabelText('Exam LaTeX');
    fireEvent.click(screen.getByRole('button', { name: 'Recompile exam' }));

    await waitFor(() => expect(screen.getByText('No PDF')).not.toBeNull());
    expect(screen.getByText('Line 3')).not.toBeNull();
    expect(screen.getByText('Raw logs')).not.toBeNull();
    expect(screen.getAllByText(/Undefined control sequence/).length).toBeGreaterThan(0);
    expect(document.querySelector('.v2-exam-compile-pane__mark.is-error')).not.toBeNull();
  });

  it('keeps the paper and lists the warnings when the compile produced a PDF', async () => {
    api.post.mockResolvedValue({
      data: {
        url: '/api/pdf/demo-warnings',
        pages: 1,
        diagnostics: [{ line: 2, message: 'Reference undefined', severity: 'warning' }],
      },
    });
    show();
    await screen.findByLabelText('Exam LaTeX');
    fireEvent.click(screen.getByRole('button', { name: 'Recompile exam' }));

    await waitFor(() => expect(screen.getByText('1 warning in the source')).not.toBeNull());
    expect(screen.queryByText('No PDF')).toBeNull();
  });
});

describe('exam source persistence', () => {
  const PLAIN_SOURCE = [
    '\\documentclass{article}',
    '\\begin{document}',
    'Hello',
    '\\end{document}',
  ].join('\n');

  const plainExam = () => ({
    id: 'exam-1',
    name: 'Source save',
    revision: 7,
    sections: [{ name: 'Main Round', slotCount: 1 }],
    packetConfig: { masterLatex: PLAIN_SOURCE },
    examProblemAssignments: [],
  });

  beforeEach(() => {
    api.get.mockImplementation((url) => {
      if (url === '/exams/exam-1') return Promise.resolve({ data: plainExam() });
      if (url === '/problems') return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    });
    api.post.mockResolvedValue({ data: { url: '/api/pdf/demo', pages: 1 } });
    api.put.mockResolvedValue({ data: { revision: 8 } });
  });

  it('autosaves a settled edit with the last seen revision', async () => {
    show();
    const editor = await screen.findByLabelText('Exam LaTeX');
    fireEvent.change(editor, {
      target: { value: `${PLAIN_SOURCE}\n% autosave this edit` },
    });

    await waitFor(() => expect(api.put).toHaveBeenCalled(), { timeout: 2000 });
    const [url, payload] = api.put.mock.calls[0];
    expect(url).toBe('/exams/exam-1');
    expect(payload.baseRevision).toBe(7);
    expect(payload.packetConfig.masterLatex).toContain('% autosave this edit');
    expect(api.post).not.toHaveBeenCalled();
    expect(screen.queryByTitle('Unsaved edits')).toBeNull();
  });

  it('removes Packet & print controls and preserves existing print settings', async () => {
    const print = {
      layout: 'compact',
      headerNote: 'Keep this note',
      logoPlacement: 'right',
      fontSize: '12pt',
      showSectionTitles: false,
      pageMetadata: false,
    };
    api.get.mockImplementation((url) => {
      if (url === '/exams/exam-1') {
        return Promise.resolve({
          data: { ...plainExam(), packetConfig: { masterLatex: PLAIN_SOURCE, print } },
        });
      }
      return Promise.resolve({ data: [] });
    });

    show();
    await screen.findByLabelText('Exam LaTeX');
    fireEvent.click(screen.getByRole('button', { name: 'More builder actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Document settings & uploads' }));

    const dialog = await screen.findByRole('dialog', { name: 'Document & exam settings' });
    expect(within(dialog).queryByText('Packet & print')).toBeNull();
    expect(within(dialog).queryByText('Header note')).toBeNull();
    expect(within(dialog).queryByText('Page metadata')).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(api.put).toHaveBeenCalled());
    const payload = api.put.mock.calls.at(-1)[1];
    expect(payload.packetConfig.print).toEqual(print);
  });

  it('lists image uploads in the file tree and compiles them with the source', async () => {
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lYQ5QwAAAABJRU5ErkJggg==';
    api.get.mockImplementation((url) => {
      if (url === '/exams/exam-1') {
        return Promise.resolve({
          data: {
            ...plainExam(),
            packetConfig: {
              masterLatex: PLAIN_SOURCE,
              mediaFiles: [
                { name: 'logo.png', type: 'image/png', size: 68, dataUrl: `data:image/png;base64,${png}` },
              ],
            },
          },
        });
      }
      return Promise.resolve({ data: [] });
    });

    show();
    await screen.findByLabelText('Exam LaTeX');
    const tree = screen.getByRole('complementary', { name: 'File tree' });
    expect(within(tree).getByRole('tab', { name: 'Exam Paper (exam.tex)' })).not.toBeNull();
    expect(within(tree).getByLabelText('Upload image or PDF')).not.toBeNull();

    fireEvent.click(within(tree).getByRole('tab', { name: 'logo.png' }));
    expect(screen.getByRole('img', { name: 'logo.png' })).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Insert into document' })).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Recompile exam' }));
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    const payload = api.post.mock.calls.at(-1)[1];
    expect(payload.files['logo.png']).toEqual({ content: png, encoding: 'base64' });
  });

  it('hydrates a saved source-file removal without recreating the file', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/exams/exam-1') {
        return Promise.resolve({
          data: {
            ...plainExam(),
            packetConfig: {
              masterLatex: PLAIN_SOURCE,
              removedStandardTabs: ['cover'],
            },
          },
        });
      }
      return Promise.resolve({ data: [] });
    });

    show();
    await screen.findByLabelText('Exam LaTeX');
    const tree = screen.getByRole('complementary', { name: 'File tree' });

    expect(within(tree).queryByRole('tab', { name: 'Cover & Rules (cover.tex)' })).toBeNull();
    expect(within(tree).getByRole('tab', { name: 'Exam Paper (exam.tex)' })).not.toBeNull();
  });

  it('deletes a non-master source file and saves the removal', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    show();
    await screen.findByLabelText('Exam LaTeX');
    const tree = screen.getByRole('complementary', { name: 'File tree' });

    fireEvent.click(within(tree).getByRole('button', { name: 'Delete cover.tex' }));

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Delete cover.tex?'));
    expect(confirm.mock.calls[0][0]).toContain('Earlier versions stay in History');
    expect(within(tree).queryByRole('tab', { name: 'Cover & Rules (cover.tex)' })).toBeNull();
    await waitFor(() => expect(api.put).toHaveBeenCalled());
    expect(api.put.mock.calls.at(-1)[1].packetConfig.removedStandardTabs).toContain('cover');
  });

  it('adds a new image from the file tree upload control', async () => {
    show();
    await screen.findByLabelText('Exam LaTeX');
    const tree = screen.getByRole('complementary', { name: 'File tree' });
    const pngBytes = Uint8Array.from(
      atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lYQ5QwAAAABJRU5ErkJggg=='),
      (char) => char.charCodeAt(0)
    );
    const file = new File([pngBytes], 'diagram.png', { type: 'image/png' });

    fireEvent.change(within(tree).getByLabelText('Upload image or PDF'), {
      target: { files: [file] },
    });

    await waitFor(() =>
      expect(within(tree).getByRole('tab', { name: 'diagram.png' })).not.toBeNull()
    );
    expect(screen.getByRole('img', { name: 'diagram.png' })).not.toBeNull();
  });

  it('stops a stale autosave and offers the two conflict choices', async () => {
    api.put.mockRejectedValueOnce({
      response: {
        status: 409,
        data: { error: { code: 'STALE_REVISION', message: 'This exam was edited by someone else.' } },
      },
    });
    show();
    const editor = await screen.findByLabelText('Exam LaTeX');
    fireEvent.change(editor, {
      target: { value: `${PLAIN_SOURCE}\n% do not overwrite the other editor` },
    });

    await waitFor(
      () => expect(screen.getByText(/Someone else saved this exam/)).not.toBeNull(),
      { timeout: 2000 }
    );
    expect(screen.getByRole('button', { name: 'Reload latest' })).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Keep mine' })).not.toBeNull();
  });

  it('adds and renames tabs inside the app instead of a native prompt', async () => {
    show();
    await screen.findByLabelText('Exam LaTeX');

    fireEvent.click(screen.getByRole('button', { name: 'Add a document tab' }));
    let dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Tab title'), {
      target: { value: 'Scratch notes' },
    });
    fireEvent.change(within(dialog).getByLabelText('File name'), {
      target: { value: 'scratch.tex' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add tab' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('tab', { name: /Scratch notes/ })).not.toBeNull();

    const paperTab = screen.getByRole('tab', { name: /Exam Paper/ });
    fireEvent.doubleClick(paperTab);
    dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Tab title'), {
      target: { value: 'Contest paper' },
    });
    fireEvent.change(within(dialog).getByLabelText('File name'), {
      target: { value: 'paper.tex' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save tab' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('tab', { name: /Contest paper/ })).not.toBeNull();
    expect(screen.getAllByText('paper.tex').length).toBeGreaterThan(0);
  });

  it('drags the source/preview divider continuously in both directions', async () => {
    window.localStorage.clear();
    show();
    await screen.findByLabelText('Exam LaTeX');
    const workspace = document.querySelector('.v2-exam-workspace');
    vi.spyOn(workspace, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 1000,
      height: 600,
      right: 1000,
      bottom: 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const divider = screen.getByRole('separator', { name: 'Resize source and preview' });
    fireEvent.pointerDown(divider, { button: 0, pointerId: 7, clientX: 540 });
    fireEvent.pointerMove(window, { pointerId: 7, clientX: 565 });
    await waitFor(() =>
      expect(workspace.style.getPropertyValue('--exam-source-width')).toBe('56.5%')
    );

    fireEvent.pointerMove(window, { pointerId: 7, clientX: 600 });
    await waitFor(() =>
      expect(workspace.style.getPropertyValue('--exam-source-width')).toBe('60%')
    );
    expect(document.body.classList.contains('is-resizing-exam-split')).toBe(true);

    fireEvent.pointerUp(window, { pointerId: 7 });
    expect(document.body.classList.contains('is-resizing-exam-split')).toBe(false);
    expect(window.localStorage.getItem('prose-exam-source-split')).toBe('60');
    window.localStorage.clear();
  });

  it('saves the edited source when a compile succeeds', async () => {
    show();
    const editor = await screen.findByLabelText('Exam LaTeX');
    fireEvent.change(editor, {
      target: { value: `${PLAIN_SOURCE}\n% saved with the compile` },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Recompile exam' }));

    await waitFor(() => expect(api.put).toHaveBeenCalled());
    const [url, payload] = api.put.mock.calls[0];
    expect(url).toBe('/exams/exam-1');
    expect(payload.packetConfig.masterLatex).toContain('% saved with the compile');
  });

  it('does not write a version when the source did not change', async () => {
    show();
    await screen.findByLabelText('Exam LaTeX');
    fireEvent.click(screen.getByRole('button', { name: 'Recompile exam' }));

    await waitFor(() => expect(api.post).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.put).not.toHaveBeenCalled();
  });

  it('never auto compiles after an edit, even with the old preference set', async () => {
    window.localStorage.setItem('prose.exam.auto-compile', 'true');
    show();
    const editor = await screen.findByLabelText('Exam LaTeX');
    vi.useFakeTimers();
    try {
      fireEvent.change(editor, {
        target: { value: `${PLAIN_SOURCE}\n% an edit must not compile by itself` },
      });
      await vi.advanceTimersByTimeAsync(3000);
      expect(api.post).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      window.localStorage.clear();
    }
  });

  it('coalesces repeated compile shortcuts into one request', async () => {
    let finish;
    api.post.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    show();
    await screen.findByLabelText('Exam LaTeX');

    fireEvent.keyDown(window, { key: 'Enter', metaKey: true });
    fireEvent.keyDown(window, { key: 'Enter', metaKey: true });

    expect(api.post).toHaveBeenCalledTimes(1);
    const compileButton = screen.getByRole('button', { name: 'Recompile exam' });
    expect(compileButton.querySelector('.v2-spin')).not.toBeNull();
    expect(
      document.querySelector('.v2-exam-preview__compiling')?.classList.contains('is-visible')
    ).toBe(true);
    finish({ data: { url: '/api/pdf/demo', pages: 1 } });
    await waitFor(() => expect(screen.queryByText('Compiling…')).toBeNull());
    await waitFor(() =>
      expect(
        document.querySelector('.v2-exam-preview__compiling')?.classList.contains('is-visible')
      ).toBe(false)
    );
  });
});
