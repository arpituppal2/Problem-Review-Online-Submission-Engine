import { describe, it, expect, vi } from 'vitest';
import { EditorState, EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import {
  planDollarInsert,
  planFormatInsert,
  boldCommand,
  italicCommand,
  diffChange,
  conventionWarnings,
  problemTokenCompletionSource,
  remeasureEditor,
} from '../components/latex/LatexEditor';
import {
  LATEX_COMMANDS,
  latexCommandCategory,
  latexCommandLabel,
} from '../components/latex/latexCommands';

describe('remeasureEditor', () => {
  it('marks the height oracle for refresh and requests a measure', () => {
    const view = {
      viewState: { mustMeasureContent: false },
      requestMeasure: vi.fn(),
      setState: vi.fn(),
      state: {},
    };
    remeasureEditor(view);
    expect(view.viewState.mustMeasureContent).toBe('refresh');
    expect(view.requestMeasure).toHaveBeenCalledTimes(1);
    expect(view.setState).not.toHaveBeenCalled();
  });

  it('falls back to setState when viewState is not available', () => {
    const state = {};
    const view = { state, setState: vi.fn() };
    remeasureEditor(view);
    expect(view.setState).toHaveBeenCalledWith(state);
  });

  it('ignores a missing view', () => {
    expect(() => remeasureEditor(null)).not.toThrow();
  });
});

describe('planDollarInsert', () => {
  const at = (docText, from, to = from) => planDollarInsert({ docText, from, to });

  it('inserts a centred pair on a blank line', () => {
    const plan = at('', 0);
    expect(plan.kind).toBe('pair');
    expect(plan.changes).toEqual({ from: 0, insert: '$$' });
    expect(plan.selection).toEqual({ anchor: 1, head: 1 });
  });

  it('inserts a centred pair mid-sentence', () => {
    const doc = 'Let x be ';
    const plan = at(doc, doc.length);
    expect(plan.kind).toBe('pair');
    expect(plan.changes).toEqual({ from: doc.length, insert: '$$' });
    expect(plan.selection).toEqual({ anchor: doc.length + 1, head: doc.length + 1 });
  });

  it('steps over an existing closing dollar', () => {
    const plan = at('$x$', 2);
    expect(plan.kind).toBe('stepOver');
    expect(plan.selection).toEqual({ anchor: 3, head: 3 });
  });

  it('promotes a fresh empty pair to display math', () => {
    // caret sits between the two dollars produced by the previous keystroke;
    // a second `$` should open $$…$$ rather than jumping past the closer.
    const plan = at('$$', 1);
    expect(plan.kind).toBe('display');
    expect(plan.changes).toEqual({ from: 1, insert: '$$' });
    expect(plan.selection).toEqual({ anchor: 2, head: 2 });
  });

  it('closes an open inline-math span with a single dollar', () => {
    const plan = at('$x', 2);
    expect(plan.kind).toBe('close');
    expect(plan.changes).toEqual({ from: 2, insert: '$' });
    expect(plan.selection).toEqual({ anchor: 3, head: 3 });
  });

  it('never pairs an escaped dollar', () => {
    // the keystroke sees the backslash already in the document
    expect(at('\\', 1).kind).toBe('literal');
    expect(at('cost is \\', 9).kind).toBe('literal');
  });

  it('does not count escaped dollars when deciding parity', () => {
    // the only dollar is escaped, so the span is not open
    const plan = at('\\$x', 3);
    expect(plan.kind).toBe('pair');
  });

  it('counts parity per line, not across the document', () => {
    const plan = at('$opened above\ntext', 18);
    expect(plan.kind).toBe('pair');
  });

  it('wraps a selection instead of inserting a pair', () => {
    const plan = at('abc', 0, 3);
    expect(plan.kind).toBe('wrap');
    expect(plan.changes).toEqual([
      { from: 0, insert: '$' },
      { from: 3, insert: '$' },
    ]);
    // selection stays over "abc", now inside the delimiters
    expect(plan.selection).toEqual({ anchor: 1, head: 4 });
  });

  it('wraps a mid-word selection without eating the surrounding text', () => {
    const plan = at('qedabcqed', 3, 6);
    expect(plan.kind).toBe('wrap');
    expect(plan.changes).toEqual([
      { from: 3, insert: '$' },
      { from: 6, insert: '$' },
    ]);
  });
});

describe('planFormatInsert', () => {
  it('inserts blank \\textbf{} with cursor between braces when selection is empty', () => {
    const plan = planFormatInsert({ docText: '', from: 0, to: 0, command: 'textbf' });
    expect(plan.kind).toBe('empty');
    expect(plan.changes).toEqual({ from: 0, to: 0, insert: '\\textbf{}' });
    expect(plan.selection).toEqual({ anchor: 8, head: 8 });
  });

  it('inserts blank \\textit{} with cursor between braces mid-sentence', () => {
    const doc = 'Let x be ';
    const plan = planFormatInsert({ docText: doc, from: doc.length, to: doc.length, command: 'textit' });
    expect(plan.kind).toBe('empty');
    expect(plan.changes).toEqual({ from: doc.length, to: doc.length, insert: '\\textit{}' });
    expect(plan.selection).toEqual({ anchor: doc.length + 8, head: doc.length + 8 });
  });

  it('toggles off empty \\textbf{} when caret is inside', () => {
    const plan = planFormatInsert({ docText: 'a\\textbf{}b', from: 9, to: 9, command: 'textbf' });
    expect(plan.kind).toBe('unwrap');
    expect(plan.changes).toEqual({ from: 1, to: 10, insert: '' });
    expect(plan.selection).toEqual({ anchor: 1, head: 1 });
  });

  it('toggles off empty \\textit{} when caret is inside', () => {
    const plan = planFormatInsert({ docText: '\\textit{}', from: 8, to: 8, command: 'textit' });
    expect(plan.kind).toBe('unwrap');
    expect(plan.changes).toEqual({ from: 0, to: 9, insert: '' });
    expect(plan.selection).toEqual({ anchor: 0, head: 0 });
  });

  it('wraps highlighted text in \\textbf{...} and keeps inner text selected', () => {
    const plan = planFormatInsert({ docText: 'hello world', from: 0, to: 5, command: 'textbf' });
    expect(plan.kind).toBe('wrap');
    expect(plan.changes).toEqual({ from: 0, to: 5, insert: '\\textbf{hello}' });
    expect(plan.selection).toEqual({ anchor: 8, head: 13 });
  });

  it('wraps highlighted text in \\textit{...} and keeps inner text selected', () => {
    const plan = planFormatInsert({ docText: 'hello world', from: 6, to: 11, command: 'textit' });
    expect(plan.kind).toBe('wrap');
    expect(plan.changes).toEqual({ from: 6, to: 11, insert: '\\textit{world}' });
    expect(plan.selection).toEqual({ anchor: 14, head: 19 });
  });

  it('unwraps when highlighted selection is already enclosed in \\textbf{...}', () => {
    const plan = planFormatInsert({ docText: '\\textbf{hello} world', from: 0, to: 14, command: 'textbf' });
    expect(plan.kind).toBe('unwrap');
    expect(plan.changes).toEqual({ from: 0, to: 14, insert: 'hello' });
    expect(plan.selection).toEqual({ anchor: 0, head: 5 });
  });

  it('unwraps when inner text of \\textbf{...} is selected', () => {
    const plan = planFormatInsert({ docText: '\\textbf{hello} world', from: 8, to: 13, command: 'textbf' });
    expect(plan.kind).toBe('unwrap');
    expect(plan.changes).toEqual({ from: 0, to: 14, insert: 'hello' });
    expect(plan.selection).toEqual({ anchor: 0, head: 5 });
  });

  it('unwraps when inner text of \\textit{...} is selected', () => {
    const plan = planFormatInsert({ docText: 'Let \\textit{n} be prime', from: 12, to: 13, command: 'textit' });
    expect(plan.kind).toBe('unwrap');
    expect(plan.changes).toEqual({ from: 4, to: 14, insert: 'n' });
    expect(plan.selection).toEqual({ anchor: 4, head: 5 });
  });

  it('does not unwrap two separate commands if selection spans both', () => {
    const doc = '\\textbf{a} + \\textbf{b}';
    const plan = planFormatInsert({ docText: doc, from: 0, to: doc.length, command: 'textbf' });
    expect(plan.kind).toBe('wrap');
    expect(plan.changes).toEqual({ from: 0, to: doc.length, insert: `\\textbf{${doc}}` });
  });
});

describe('formatting commands (bold / italic)', () => {
  const createMockView = (initialState) => {
    let currentState = initialState;
    return {
      get state() {
        return currentState;
      },
      dispatch: (tr) => {
        currentState = currentState.update(tr).state;
      },
    };
  };

  it('boldCommand bolds and unbolds on view', () => {
    const state = EditorState.create({
      doc: 'hello world',
      selection: EditorSelection.range(0, 5),
    });
    const view = createMockView(state);

    const handledBold = boldCommand(view);
    expect(handledBold).toBe(true);
    expect(view.state.doc.toString()).toBe('\\textbf{hello} world');
    expect(view.state.selection.main.from).toBe(8);
    expect(view.state.selection.main.to).toBe(13);

    const handledUnbold = boldCommand(view);
    expect(handledUnbold).toBe(true);
    expect(view.state.doc.toString()).toBe('hello world');
    expect(view.state.selection.main.from).toBe(0);
    expect(view.state.selection.main.to).toBe(5);
  });

  it('italicCommand inserts blank \\textit{} at cursor', () => {
    const state = EditorState.create({
      doc: 'foo',
      selection: EditorSelection.cursor(3),
    });
    const view = createMockView(state);

    const handled = italicCommand(view);
    expect(handled).toBe(true);
    expect(view.state.doc.toString()).toBe('foo\\textit{}');
    expect(view.state.selection.main.from).toBe(11);
    expect(view.state.selection.main.to).toBe(11);
  });
});

describe('diffChange', () => {
  it('returns null when nothing changed', () => {
    expect(diffChange('abc', 'abc')).toBeNull();
  });

  it('reports an append as a zero-width insertion', () => {
    expect(diffChange('abc', 'abcd')).toEqual({ from: 3, to: 3, insert: 'd' });
  });

  it('reports a prepend as a zero-width insertion at the start', () => {
    expect(diffChange('bcd', 'abcd')).toEqual({ from: 0, to: 0, insert: 'a' });
  });

  it('reports a middle replacement instead of rewriting the whole document', () => {
    expect(diffChange('abcdef', 'abXYef')).toEqual({ from: 2, to: 4, insert: 'XY' });
  });

  it('reports a deletion as an empty insert', () => {
    expect(diffChange('abcdef', 'abef')).toEqual({ from: 2, to: 4, insert: '' });
  });

  it('handles a full replacement', () => {
    expect(diffChange('abc', 'xyz')).toEqual({ from: 0, to: 3, insert: 'xyz' });
  });

  it('handles empty inputs', () => {
    expect(diffChange('', 'abc')).toEqual({ from: 0, to: 0, insert: 'abc' });
    expect(diffChange('abc', '')).toEqual({ from: 0, to: 3, insert: '' });
  });
});

describe('convention warnings', () => {
  const percentWarnings = (source) =>
    conventionWarnings(source).filter((finding) => finding.message.startsWith('Unescaped %'));

  it('leaves full-line comments alone, including indented comments', () => {
    const source = [
      '% — PROSE Exam Assembly',
      '   % 50% complete',
      '\\begin{document}',
      '50% of x',
      '\\end{document}',
    ].join('\n');
    const warnings = percentWarnings(source);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].from).toBe(source.indexOf('50% of x') + 2);
  });

  it('still flags a bare percent after content', () => {
    expect(percentWarnings('A score of 50% is final.')).toHaveLength(1);
  });

  it('does not flag an escaped percent', () => {
    expect(percentWarnings('A score of 50\\% is final.')).toEqual([]);
  });
});

describe('problemTokenCompletionSource', () => {
  const problems = [
    { code: 'WP12-A', topic: 'Algebra' },
    { code: 'WP12-B', topic: 'Number theory' },
    { code: 'GEO-1', topic: 'Geometry' },
  ];
  const contextAt = (text) => ({
    matchBefore: (regex) => {
      const match = text.match(regex);
      return match
        ? { from: text.length - match[0].length, to: text.length, text: match[0] }
        : null;
    },
  });

  it('offers authorized workspace IDs after an opening brace', () => {
    const result = problemTokenCompletionSource(problems)(contextAt('\\problem{WP12'));
    expect(result).not.toBeNull();
    expect(result.options.map((option) => option.label)).toEqual(['WP12-A', 'WP12-B']);
    expect(result.from).toBe('\\problem{'.length);
    expect(result.options[0].apply).toBe('WP12-A');
  });

  it('does not fire for a bare command or a completed token', () => {
    const source = problemTokenCompletionSource(problems);
    expect(source(contextAt('\\problem'))).toBeNull();
    expect(source(contextAt('\\problem{WP12-A}'))).toBeNull();
  });
});


describe('latexCommandCategory', () => {
  it('labels the menu the way the reference does', () => {
    expect(latexCommandCategory('\\begin{cases}')).toBe('env');
    expect(latexCommandCategory('\\frac')).toBe('math');
    expect(latexCommandCategory('\\alpha')).toBe('greek');
    expect(latexCommandCategory('\\textbf')).toBe('text');
    expect(latexCommandCategory('\\eqref')).toBe('ref');
    expect(latexCommandCategory('\\vspace')).toBe('layout');
  });

  it('gives every catalogue command a category', () => {
    const categories = new Set(['env', 'math', 'greek', 'text', 'ref', 'layout']);
    for (const command of LATEX_COMMANDS) {
      expect(categories.has(latexCommandCategory(command.label)), command.label).toBe(true);
    }
  });
});

describe('latexCommandLabel', () => {
  it('shows the argument slots in the menu row', () => {
    const byLabel = (label) => LATEX_COMMANDS.find((command) => command.label === label);
    expect(latexCommandLabel(byLabel('\\frac'))).toBe('\\frac{}{}');
    expect(latexCommandLabel(byLabel('\\sqrt[n]'))).toBe('\\sqrt[]{}');
    expect(latexCommandLabel(byLabel('\\begin{cases}'))).toBe('\\begin{cases}');
  });
});

describe('LATEX_COMMANDS', () => {
  it('covers the commands authors type, including \\text', () => {
    const labels = LATEX_COMMANDS.map((command) => command.label);
    expect(labels).toContain('\\text');
    expect(labels).toContain('\\frac');
    expect(labels).toContain('\\binom');
    expect(labels).toContain('\\hline');
    expect(labels).toContain('\\item[]');
    expect(labels).toContain('\\verb');
    expect(labels.length).toBeGreaterThan(100);
  });

  it('ships argument snippets and explains each field', () => {
    const frac = LATEX_COMMANDS.find((command) => command.label === '\\frac');
    expect(frac.template).toBe('\\frac{${}}{${}}');
    expect(frac.description).toMatch(/numerator/i);
    expect(frac.signature).toBe('\\frac{numerator}{denominator}');

    const text = LATEX_COMMANDS.find((command) => command.label === '\\text');
    expect(text.template).toBe('\\text{${}}');
    expect(text.description).toMatch(/upright/i);
  });
});
