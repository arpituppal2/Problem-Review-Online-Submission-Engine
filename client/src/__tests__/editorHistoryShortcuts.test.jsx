// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { history, redoDepth, undoDepth } from '@codemirror/commands';
import { EDITOR_HISTORY_KEYS, editorHistoryKeymap } from '../components/latex/LatexEditor.jsx';

let view = null;

afterEach(() => {
  view?.destroy();
  view = null;
});

const mount = () => {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  view = new EditorView({
    state: EditorState.create({
      doc: '',
      extensions: [history(), editorHistoryKeymap()],
    }),
    parent,
  });
  view.focus();
  view.dispatch({ changes: { from: 0, insert: 'first' }, userEvent: 'input.type' });
  view.dispatch({ changes: { from: 5, insert: ' second' }, userEvent: 'input.type' });
  return view;
};

const press = (target, { key, ctrlKey = false, metaKey = false, shiftKey = false }) => {
  target.contentDOM.dispatchEvent(new KeyboardEvent('keydown', {
    key,
    code: `Key${key.toUpperCase()}`,
    keyCode: key.toUpperCase().charCodeAt(0),
    ctrlKey,
    metaKey,
    shiftKey,
    bubbles: true,
    cancelable: true,
  }));
};

describe('LatexEditor history shortcuts', () => {
  it('binds Ctrl+Y and Cmd/Ctrl+Shift+Z for redo', () => {
    const keys = EDITOR_HISTORY_KEYS.map((entry) => entry.key);
    expect(keys).toContain('Ctrl-z');
    expect(keys).toContain('Ctrl-y');
    expect(keys).toContain('Mod-Shift-z');
    expect(keys).toContain('Ctrl-Shift-z');
  });

  it('Ctrl+Z undoes and Ctrl+Y redoes', () => {
    const editor = mount();
    expect(editor.state.doc.toString()).toBe('first second');
    press(editor, { key: 'z', ctrlKey: true });
    expect(editor.state.doc.toString()).not.toBe('first second');
    expect(redoDepth(editor.state)).toBeGreaterThan(0);
    press(editor, { key: 'y', ctrlKey: true });
    expect(editor.state.doc.toString()).toBe('first second');
    expect(undoDepth(editor.state)).toBeGreaterThan(0);
  });

  it('Ctrl+Shift+Z also redoes after undo', () => {
    const editor = mount();
    press(editor, { key: 'z', ctrlKey: true });
    expect(editor.state.doc.toString()).not.toBe('first second');
    press(editor, { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(editor.state.doc.toString()).toBe('first second');
  });
});
