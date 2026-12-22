// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

expect.extend(jestDomMatchers);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const api = vi.hoisted(() => ({ post: vi.fn(() => Promise.resolve({ data: { image: 'data:image/png;base64,AAAA' } })) }));
vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../components/latex/LatexEditor.jsx', () => ({
  default: ({ value, onChange, label }) => (
    <textarea aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}));

import TikzEditor from '../components/TikzEditor.jsx';

const PICTURE = '\\begin{tikzpicture}\\draw (0,0) -- (1,1);\\end{tikzpicture}';

describe('TikzEditor delete controls', () => {
  it('offers Delete diagram when editing and calls onDelete', () => {
    const onDelete = vi.fn();
    render(<TikzEditor open initialCode={PICTURE} draftKey="diagram:d1" onInsert={vi.fn()} onDelete={onDelete} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete diagram' }));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem('prose:tikz-draft:diagram:d1')).toBeNull();
  });

  it('removes the card when saving an empty source in edit mode', () => {
    const onDelete = vi.fn();
    const onInsert = vi.fn();
    render(<TikzEditor open initialCode={PICTURE} draftKey="diagram:d2" onInsert={onInsert} onDelete={onDelete} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('TikZ code'), { target: { value: '   ' } });
    const save = screen.getByRole('button', { name: 'Save diagram' });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onInsert).not.toHaveBeenCalled();
  });

  it('removes the card when saving a comment-only source in edit mode', () => {
    const onDelete = vi.fn();
    const onInsert = vi.fn();
    render(<TikzEditor open initialCode={PICTURE} draftKey="diagram:d3" onInsert={onInsert} onDelete={onDelete} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('TikZ code'), { target: { value: '% only a comment\n\\usepackage{tikz}' } });
    const save = screen.getByRole('button', { name: 'Save diagram' });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onInsert).not.toHaveBeenCalled();
  });

  it('disables Insert/Save immediately after an edit until the new source compiles', async () => {
    vi.useFakeTimers();
    api.post.mockClear();
    render(
      <TikzEditor
        open
        initialCode={PICTURE}
        draftKey="diagram:d4"
        onInsert={vi.fn()}
        onClose={vi.fn()}
      />
    );
    await act(async () => {
      vi.advanceTimersByTime(900);
      await Promise.resolve();
    });
    const save = screen.getByRole('button', { name: 'Save diagram' });
    fireEvent.change(screen.getByLabelText('TikZ code'), {
      target: { value: '\\begin{tikzpicture}\\draw (0,0) -- (2,2);\\end{tikzpicture}' },
    });
    expect(screen.getByRole('button', { name: 'Save diagram' })).toBeDisabled();
    await act(async () => {
      vi.advanceTimersByTime(900);
      await Promise.resolve();
    });
    expect(save).toBeEnabled();
  });

  it('does not show Delete diagram for a new diagram', () => {
    render(<TikzEditor open initialCode="" draftKey="new:problem" onInsert={vi.fn()} onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Delete diagram' })).toBeNull();
    fireEvent.change(screen.getByLabelText('TikZ code'), { target: { value: '' } });
    expect(screen.getByRole('button', { name: 'Insert diagram' })).toBeDisabled();
  });
});
