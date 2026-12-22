// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

expect.extend(jestDomMatchers);
afterEach(cleanup);

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));
const editorSpies = vi.hoisted(() => ({ undo: vi.fn(), redo: vi.fn() }));

vi.mock('../utils/api.js', () => ({ default: api }));

vi.mock('../components/KatexRenderer.jsx', () => ({
  default: ({ latex }) => <div data-testid="katex-preview">{latex}</div>,
}));

vi.mock('../components/latex/LatexEditor.jsx', async () => {
  const ReactModule = await import('react');
  const MockLatexEditor = ReactModule.forwardRef(function MockLatexEditor(
    { value = '', onChange, label, placeholder, onFocus, onHistoryChange },
    ref,
  ) {
    ReactModule.useImperativeHandle(ref, () => ({
      undo: () => {
        editorSpies.undo(label);
        onChange?.('');
      },
      redo: () => {
        editorSpies.redo(label);
      },
      focus: () => {},
      getView: () => null,
    }));
    return (
      <div>
        <textarea
          aria-label={label}
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange?.(event.target.value)}
          onFocus={() => onFocus?.()}
        />
        <button
          type="button"
          data-testid={`mock-history-${label}`}
          onClick={() => onHistoryChange?.({ canUndo: true, canRedo: true })}
        >
          mock-history-{label}
        </button>
      </div>
    );
  });
  return { default: MockLatexEditor };
});

vi.mock('../components/TikzEditor.jsx', () => ({
  default: ({ open, onInsert, onDelete, onClose }) => (open ? (
    <div role="dialog" aria-label="Mock TikZ editor">
      <button
        type="button"
        onClick={() => onInsert(
          '\\documentclass{standalone}\n\\usepackage{tikz}\n\\usetikzlibrary{calc}\n\\tikzset{every node/.style={circle}}\n\\begin{tikzpicture}\\draw (0,0) -- (1,1);\\end{tikzpicture}',
          'Graph A',
        )}
      >
        Insert mock diagram
      </button>
      <button type="button" onClick={() => onDelete?.()}>Delete diagram</button>
      <button type="button" onClick={() => onClose?.()}>Cancel</button>
    </div>
  ) : null),
}));

import Write from '../v2/pages/Write.jsx';
import { getScoutLiveDraft } from '../v2/scout/liveDraft.js';

function renderWrite(path = '/write') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Write />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  api.get.mockResolvedValue({ data: { files: [] } });
  api.put.mockResolvedValue({ data: { success: true } });
  api.post.mockResolvedValue({ data: { image: 'data:image/png;base64,AAAA' } });
});

describe('Write editor tools', () => {
  it('puts Undo, Redo and History in the header beside Drafts and wires editor refs', async () => {
    renderWrite();
    await screen.findByLabelText('Problem');
    const header = document.querySelector('.v2-hdr');
    const undo = within(header).getByRole('button', { name: 'Undo' });
    const redo = within(header).getByRole('button', { name: 'Redo' });
    const history = within(header).getByRole('button', { name: 'History' });
    const drafts = within(header).getByRole('button', { name: 'Drafts' });
    expect(undo).toBeDisabled();
    expect(redo).toBeDisabled();
    expect(history.closest('.v2-write__head-tools').contains(drafts)).toBe(true);

    fireEvent.click(screen.getByTestId('mock-history-Problem'));
    expect(undo).toBeEnabled();
    expect(redo).toBeEnabled();
    fireEvent.click(undo);
    fireEvent.click(redo);
    expect(editorSpies.undo).toHaveBeenCalledWith('Problem');
    expect(editorSpies.redo).toHaveBeenCalledWith('Problem');

    fireEvent.focusIn(screen.getByLabelText('Solution'));
    fireEvent.click(screen.getByTestId('mock-history-Solution'));
    expect(undo).toBeEnabled();
    fireEvent.click(undo);
    expect(editorSpies.undo).toHaveBeenLastCalledWith('Solution');
  });

  it('publishes attached TikZ diagrams to Scout and lets the card be deleted', async () => {
    const { container } = renderWrite();
    const problem = await screen.findByLabelText('Problem');

    fireEvent.click(screen.getByRole('button', { name: 'Insert into problem' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /TikZ diagram/i }));
    fireEvent.click(await screen.findByRole('button', { name: 'Insert mock diagram' }));

    const card = container.querySelector('.v2-write__asset--diagram');
    expect(card).not.toBeNull();
    expect(card.textContent).toContain('Graph A');
    expect(problem.value).toBe('');

    await waitFor(() => {
      const live = getScoutLiveDraft();
      expect(live?.tikz).toEqual([{
        title: 'Graph A',
        destination: 'problem',
        code: '\\tikzset{every node/.style={circle}}\n\\begin{tikzpicture}\\draw (0,0) -- (1,1);\\end{tikzpicture}',
      }]);
      expect(live?.draftId).toBeTruthy();
      expect(live?.draftSaved).toBe(false);
    }, { timeout: 2500 });

    fireEvent.click(within(card).getByRole('button', { name: /Delete diagram/i }));
    await waitFor(() => expect(container.querySelector('.v2-write__asset--diagram')).toBeNull());
    await waitFor(() => expect(getScoutLiveDraft()?.tikz).toEqual([]), { timeout: 2500 });
  });

  it('saves a draft version and shows it in the Draft history dialog', async () => {
    renderWrite();
    fireEvent.change(await screen.findByLabelText('Problem'), {
      target: { value: 'Find the radius of the circle.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add to Drafts' }));

    await waitFor(() => expect(api.put).toHaveBeenCalled());
    const payload = api.put.mock.calls.at(-1)[1];
    expect(payload.files[0].content).toBe('Find the radius of the circle.');
    expect(Array.isArray(payload.files[0].history)).toBe(true);
    expect(payload.files[0].history.length).toBeGreaterThanOrEqual(1);
    expect(payload.files[0].history[0].content).toBe('Find the radius of the circle.');

    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    const dialog = await screen.findByRole('dialog', { name: 'Draft history' });
    expect(dialog.textContent).toContain('Find the radius of the circle.');
    expect(within(dialog).getByRole('button', { name: /Version 1/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close draft history' }));
    expect(screen.queryByRole('dialog', { name: 'Draft history' })).toBeNull();
  });
});
