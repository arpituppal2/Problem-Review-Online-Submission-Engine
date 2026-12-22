import React, { useEffect, useRef, useImperativeHandle, forwardRef } from 'react';
import { EditorState, Compartment, Annotation, EditorSelection, Prec } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  placeholder as cmPlaceholder,
  Decoration,
  ViewPlugin,
  WidgetType,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  redo,
  undo,
  undoDepth,
  redoDepth,
} from '@codemirror/commands';
import {
  bracketMatching,
  indentOnInput,
  syntaxHighlighting,
  HighlightStyle,
  StreamLanguage,
  foldGutter,
  foldKeymap,
} from '@codemirror/language';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import {
  closeBrackets,
  closeBracketsKeymap,
  autocompletion,
  acceptCompletion,
  closeCompletion,
  startCompletion,
  completionStatus,
  snippetCompletion,
  nextSnippetField,
  prevSnippetField,
} from '@codemirror/autocomplete';
import { LATEX_COMMANDS, latexCommandCategory, latexCommandLabel } from './latexCommands.js';
import { CODE_APPEARANCE_EVENT } from '../../utils/codeAppearanceEvent.js';
import { searchKeymap, search, highlightSelectionMatches } from '@codemirror/search';
import { linter, lintGutter, lintKeymap } from '@codemirror/lint';
import { tags } from '@lezer/highlight';
import './LatexEditor.css';

/*
  LatexEditor — the single LaTeX editing surface for PROSE.

  Replaces the hand-rolled <textarea> + lib/latexEditor.js key handler, which
  mutated the DOM of a controlled input and produced the "$ inserts four
  dollars / deletes my text" class of bugs. CodeMirror owns the document, so
  every keystroke is a transaction and React only ever reads the result.

  Dollar behaviour is owned by planDollarInsert below, not by closeBrackets:
    $            -> $|$
    $ inside $…$ -> steps over the closing delimiter
    selection + $ -> $selection$
    \ $          -> literal $ (never paired)
    Backspace    -> removes an empty pair atomically
*/

const ExternalUpdate = Annotation.define();

/* CodeMirror's historyKeymap binds Mod-y on Windows/Linux and replaces it with
   Mod-Shift-z on macOS, so Ctrl+Y did nothing in the editor on a Mac. Bind the
   shortcuts explicitly and at high precedence so every platform and the
   browser's own Ctrl+Y history menu both leave redo to the editor. */
export const EDITOR_HISTORY_KEYS = [
  { key: 'Ctrl-y', run: redo, preventDefault: true },
  { key: 'Mod-y', run: redo, preventDefault: true },
  { key: 'Mod-Shift-z', run: redo, preventDefault: true },
  { key: 'Ctrl-Shift-z', run: redo, preventDefault: true },
  { key: 'Ctrl-z', run: undo, preventDefault: true },
  { key: 'Mod-z', run: undo, preventDefault: true },
];

export const editorHistoryKeymap = () => Prec.high(keymap.of(EDITOR_HISTORY_KEYS));

/**
 * Minimal replace range between two strings. Used to apply an external value
 * (TikZ serialisation, draft restore, server refetch) without resetting the
 * cursor or the undo history to the whole document.
 * Exported for tests.
 */
/* Code appearance can change line height without changing the editor box.
   CodeMirror keys height measurement off the content box, which stays at
   min-height: 100% when the font shrinks, so mark its height oracle for a
   refresh before asking for a measure. */
export const remeasureEditor = (view) => {
  if (!view) return;
  if (view.viewState) {
    view.viewState.mustMeasureContent = 'refresh';
    view.requestMeasure();
  } else {
    view.setState(view.state);
  }
};

export const diffChange = (current, next) => {
  if (current === next) return null;
  const max = Math.min(current.length, next.length);
  let start = 0;
  while (start < max && current[start] === next[start]) start += 1;
  let endCur = current.length;
  let endNext = next.length;
  while (endCur > start && endNext > start && current[endCur - 1] === next[endNext - 1]) {
    endCur -= 1;
    endNext -= 1;
  }
  return { from: start, to: endCur, insert: next.slice(start, endNext) };
};

/**
 * Pure decision function for what typing `$` should do.
 *
 * This is deliberately not left to CodeMirror's closeBrackets heuristics: the
 * LaTeX stream parser reports `$…$` nodes, and closeBrackets guesses "am I in
 * a string?" from that tree, which made the behaviour depend on how the line
 * happened to parse. The rules below are total and order-dependent:
 *
 *   1. selection        -> wrap it:            $sel$
 *   2. after a backslash-> literal $           (escaped dollar)
 *   3. inside $|$       -> display math:       $$|$$
 *   4. before a $       -> step over:          $x$|      (close existing math)
 *   5. odd $ on the line-> insert one $        $x$       (close open math)
 *   6. otherwise        -> insert a centred pair  $|$
 *
 * Exported for tests.
 */
const countUnescapedDollars = (text) => {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '$' && text[i - 1] !== '\\') count += 1;
  }
  return count;
};

export const planDollarInsert = ({ docText = '', from = 0, to = from } = {}) => {
  const prev = docText[from - 1] || '';
  const next = docText[from] || '';

  if (from !== to) {
    return {
      kind: 'wrap',
      changes: [
        { from, insert: '$' },
        { from: to, insert: '$' },
      ],
      selection: { anchor: from + 1, head: to + 1 },
    };
  }

  if (prev === '\\') return { kind: 'literal' };

  // `$` immediately followed by the auto-inserted closer: promote the empty
  // inline pair to display math instead of stepping past it.
  if (prev === '$' && next === '$') {
    return {
      kind: 'display',
      changes: { from, insert: '$$' },
      selection: { anchor: from + 1, head: from + 1 },
    };
  }

  if (next === '$') {
    return { kind: 'stepOver', selection: { anchor: from + 1, head: from + 1 } };
  }

  const lineStart = docText.lastIndexOf('\n', from - 1) + 1;
  const dollarsOnLine = countUnescapedDollars(docText.slice(lineStart, from));

  if (dollarsOnLine % 2 === 1) {
    return {
      kind: 'close',
      changes: { from, insert: '$' },
      selection: { anchor: from + 1, head: from + 1 },
    };
  }

  return {
    kind: 'pair',
    changes: { from, insert: '$$' },
    selection: { anchor: from + 1, head: from + 1 },
  };
};

const dollarInput = Prec.highest(
  EditorView.inputHandler.of((view, from, to, text) => {
    if (text !== '$') return false;
    const plan = planDollarInsert({ docText: view.state.doc.toString(), from, to });
    if (plan.kind === 'literal') return false;
    view.dispatch({
      changes: plan.changes,
      selection: EditorSelection.range(plan.selection.anchor, plan.selection.head),
      userEvent: 'input.type',
      scrollIntoView: true,
    });
    return true;
  })
);

// Tab accepts the open completion first, then walks snippet fields. When no
// completion or snippet is active these return false and indentWithTab wins.
// The autocompletion keymap below owns ArrowUp/ArrowDown, PageUp/PageDown and
// Enter, matching the way Overleaf's command list is browsed.
const completionKeys = Prec.highest(
  keymap.of([
    { key: 'Tab', run: acceptCompletion },
    { key: 'Tab', run: nextSnippetField },
    { key: 'Tab', shift: true, run: prevSnippetField },
    { key: 'Escape', run: closeCompletion },
  ])
);

// Reopen the command list when the caret lands at the end of a command,
// whether that is after deleting a space, arrowing back, or returning later.
const reopenCompletion = EditorView.updateListener.of((update) => {
  if (update.transactions.some((transaction) => transaction.isUserEvent('input.complete'))) return;
  if (!update.docChanged && !update.selectionSet) return;
  const { state, view } = update;
  if (!state.selection.main.empty) return;
  const head = state.selection.main.head;
  const prefix = state.doc.sliceString(state.doc.lineAt(head).from, head);
  if (/(^|[^\\])%/.test(prefix)) return;
  if (!/\\[a-zA-Z]+$/.test(prefix)) return;
  if (completionStatus(state) !== null) return;
  window.setTimeout(() => {
    if (!view.hasFocus) return;
    const current = view.state.selection.main;
    if (!current.empty || completionStatus(view.state) !== null) return;
    const line = view.state.doc.lineAt(current.head);
    if (!/\\[a-zA-Z]+$/.test(view.state.doc.sliceString(line.from, current.head))) return;
    startCompletion(view);
  }, 80);
});

// Backspace inside an empty `$|$` removes both dollars, atomically.
const dollarBackspace = Prec.highest(
  keymap.of([
    {
      key: 'Backspace',
      run: (view) => {
        const { from, to } = view.state.selection.main;
        if (from !== to || from === 0) return false;
        const prev = view.state.sliceDoc(from - 1, from);
        const next = view.state.sliceDoc(from, from + 1);
        if (prev !== '$' || next !== '$') return false;
        view.dispatch({
          changes: { from: from - 1, to: from + 1 },
          selection: EditorSelection.cursor(from - 1),
          userEvent: 'delete.backward',
        });
        return true;
      },
    },
  ])
);

const isEscaped = (text, index) => {
  let slashes = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i -= 1) {
    slashes += 1;
  }
  return slashes % 2 === 1;
};

const isEnclosedBy = (text, prefix) => {
  if (!text.startsWith(prefix) || !text.endsWith('}')) return false;
  let depth = 0;
  for (let i = prefix.length - 1; i < text.length; i += 1) {
    if (text[i] === '{' && !isEscaped(text, i)) depth += 1;
    else if (text[i] === '}' && !isEscaped(text, i)) {
      depth -= 1;
      if (depth === 0) return i === text.length - 1;
    }
  }
  return false;
};

const hasBalancedBraces = (text) => {
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '{' && !isEscaped(text, i)) depth += 1;
    else if (text[i] === '}' && !isEscaped(text, i)) {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
};

/**
 * Pure decision function for what typing Mod-b (bold) or Mod-i (italic) should do.
 * Supports:
 * - Empty selection: inserts \textbf{} or \textit{} and centers cursor inside: \textbf{|}
 * - Empty selection inside \textbf{|}: toggles off by removing the command: |
 * - Highlighted selection: wraps selection: \textbf{selection} (or \textit{selection})
 * - Highlighted selection already enclosed in \textbf{...}: unwraps to inner text
 * - Highlighted selection whose surrounding document is \textbf{...}: unwraps to selection
 *
 * Exported for tests.
 */
export const planFormatInsert = ({ docText = '', from = 0, to = from, command = 'textbf' } = {}) => {
  const prefix = `\\${command}{`;
  const prefixLen = prefix.length;

  if (from === to) {
    if (
      from >= prefixLen &&
      docText.slice(from - prefixLen, from) === prefix &&
      docText[from] === '}' &&
      !isEscaped(docText, from)
    ) {
      return {
        kind: 'unwrap',
        changes: { from: from - prefixLen, to: from + 1, insert: '' },
        selection: { anchor: from - prefixLen, head: from - prefixLen },
      };
    }
    return {
      kind: 'empty',
      changes: { from, to: from, insert: `${prefix}}` },
      selection: { anchor: from + prefixLen, head: from + prefixLen },
    };
  }

  const selectedText = docText.slice(from, to);

  if (isEnclosedBy(selectedText, prefix)) {
    const inner = selectedText.slice(prefixLen, -1);
    return {
      kind: 'unwrap',
      changes: { from, to, insert: inner },
      selection: { anchor: from, head: from + inner.length },
    };
  }

  if (
    from >= prefixLen &&
    docText.slice(from - prefixLen, from) === prefix &&
    docText[to] === '}' &&
    !isEscaped(docText, to) &&
    hasBalancedBraces(selectedText)
  ) {
    return {
      kind: 'unwrap',
      changes: { from: from - prefixLen, to: to + 1, insert: selectedText },
      selection: { anchor: from - prefixLen, head: from - prefixLen + selectedText.length },
    };
  }

  return {
    kind: 'wrap',
    changes: { from, to, insert: `${prefix}${selectedText}}` },
    selection: { anchor: from + prefixLen, head: from + prefixLen + selectedText.length },
  };
};

export const toggleFormatCommand = (command) => (view) => {
  const isEditable = view.state.facet(EditorView.editable);
  if (!isEditable) return false;

  const docText = view.state.doc.toString();
  const trSpec = view.state.changeByRange((range) => {
    const plan = planFormatInsert({
      docText,
      from: range.from,
      to: range.to,
      command,
    });
    const isReversed = range.head < range.anchor;
    return {
      changes: plan.changes,
      range: isReversed
        ? EditorSelection.range(plan.selection.head, plan.selection.anchor)
        : EditorSelection.range(plan.selection.anchor, plan.selection.head),
    };
  });

  view.dispatch({
    ...trSpec,
    userEvent: 'input.format',
    scrollIntoView: true,
  });
  return true;
};

export const boldCommand = toggleFormatCommand('textbf');
export const italicCommand = toggleFormatCommand('textit');

const formattingKeys = Prec.highest(
  keymap.of([
    { key: 'Mod-b', run: boldCommand },
    { key: 'Mod-i', run: italicCommand },
  ])
);

const latexHighlight = HighlightStyle.define([
  { tag: tags.comment, color: 'var(--le-comment)', fontStyle: 'italic' },
  { tag: tags.keyword, color: 'var(--le-keyword)', fontWeight: '600' },
  { tag: tags.controlKeyword, color: 'var(--le-keyword)', fontWeight: '600' },
  { tag: tags.string, color: 'var(--le-string)' },
  { tag: tags.number, color: 'var(--le-number)' },
  { tag: tags.atom, color: 'var(--le-keyword)' },
  { tag: tags.typeName, color: 'var(--le-keyword)' },
  { tag: tags.variableName, color: 'var(--le-text)' },
  { tag: tags.propertyName, color: 'var(--le-text)' },
  { tag: tags.operator, color: 'var(--le-operator)' },
  { tag: tags.bracket, color: 'var(--le-bracket)' },
  { tag: tags.meta, color: 'var(--le-meta)' },
  { tag: tags.invalid, color: 'var(--le-invalid)' },
]);

const editorTheme = EditorView.theme({
  '&': {
    color: 'var(--le-text)',
    backgroundColor: 'transparent',
    fontSize: 'var(--code-font-size, 13px)',
    fontWeight: 'var(--code-font-weight, 400)',
    height: '100%',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--mono, var(--font-mono, "Geist Mono", monospace))',
    lineHeight: '1.6',
    overflow: 'auto',
  },
  '.cm-content': {
    padding: '12px 0 16px',
    caretColor: 'var(--le-caret, var(--color-text))',
  },
  '.cm-line': { padding: '0 14px 0 8px' },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    border: 'none',
    color: 'var(--le-gutter, var(--color-text-muted))',
    fontFamily: 'var(--mono, var(--font-mono, "Geist Mono", monospace))',
    fontSize: 'calc(var(--code-font-size, 13px) - 2px)',
    paddingLeft: '4px',
  },
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '28px', padding: '0 6px 0 0' },
  '.cm-activeLine': { backgroundColor: 'var(--le-active-line)' },
  '.cm-selectionBackground, ::selection': { backgroundColor: 'var(--le-selection)' },
  '&.cm-focused .cm-selectionBackground': { backgroundColor: 'var(--le-selection)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--le-caret, currentColor)' },
  '.cm-matchingBracket': {
    backgroundColor: 'var(--le-match-bg)',
    outline: '1px solid var(--le-match-border)',
  },
  '.cm-placeholder': { color: 'var(--le-placeholder)', fontStyle: 'normal' },
  '.cm-tooltip': {
    border: '1px solid var(--le-tooltip-border)',
    backgroundColor: 'var(--le-tooltip-bg)',
    color: 'var(--le-text)',
  },
  '.cm-panels': {
    backgroundColor: 'var(--le-panel-bg)',
    color: 'var(--le-text)',
    borderTop: '1px solid var(--le-tooltip-border)',
  },
});

/* Competition-typesetting completions. Typing `\` opens the full catalogue;
   arrow keys browse it, Enter or Tab accepts, and commands that take arguments
   arrive as snippets with the cursor inside the first brace, so Tab walks every
   value. Each row carries the category and argument shape shown in the menu. */
const commandInfo = (signature, description) => () => {
  const box = document.createElement('div');
  box.className = 'cm-latex-info';
  const code = document.createElement('code');
  code.textContent = signature;
  const note = document.createElement('p');
  note.textContent = description;
  box.append(code, note);
  return box;
};

const LATEX_COMPLETIONS = LATEX_COMMANDS.map((command) => {
  const signature = command.signature || command.template.replace(/\$\{[^}]*\}/g, '{}');
  return snippetCompletion(command.template, {
    label: latexCommandLabel(command),
    detail: latexCommandCategory(command.label),
    type: 'keyword',
    info: commandInfo(signature, command.description),
  });
});

function latexCompletionSource(context) {
  const word = context.matchBefore(/\\[a-zA-Z]*$/);
  if (!word) return null;
  return {
    from: word.from,
    options: LATEX_COMPLETIONS,
    validFor: /^\\[a-zA-Z]*$/,
  };
}

/* Workspace problem IDs after \problem, \answer or \solution: offer the author's own codes. */
export function problemTokenCompletionSource(problems = []) {
  const list = Array.isArray(problems) ? problems : [];
  return (context) => {
    const match = context.matchBefore(/\\(?:problem|answer|solution)\*?\{[^}]*$/);
    if (!match) return null;
    const prefix = match.text.replace(/\{[^}]*$/, '{');
    const query = match.text.slice(prefix.length).toLowerCase();
    const from = match.from + prefix.length;
    const options = list
      .filter((problem) => String(problem?.code || '').toLowerCase().startsWith(query))
      .map((problem) => ({
        label: problem.code,
        apply: problem.code,
        detail: problem.topic ? `Problem · ${problem.topic}` : 'Problem',
        type: 'text',
      }));
    if (!options.length) return null;
    return { from, options, validFor: /^[a-zA-Z0-9_-]*$/ };
  };
}

const BARE_FUNCTIONS = /(^|[^\\a-zA-Z])(sin|cos|tan|log|ln|exp|lim|max|min|gcd)(?![a-zA-Z])/g;

/* A line whose first non-blank character is `%` is an intentional LaTeX
   comment, so no part of it should be reported as a bare percent. */
export const isLatexCommentLine = (text, index) => {
  const lineStart = text.lastIndexOf('\n', Math.max(0, index - 1)) + 1;
  return /^[ \t]*%/.test(text.slice(lineStart, index + 1));
};

/* Non-blocking convention linter: the mistakes that actually reach the printer
   in competition packets. Every finding is a warning, never an error. */
export const conventionWarnings = (text) => {
  const findings = [];
  const push = (index, length, message) => {
    const from = Math.min(Math.max(0, index), text.length);
    findings.push({
      from,
      to: Math.min(from + Math.max(1, length), text.length),
      severity: 'warning',
      message,
    });
  };

  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '%' && text[i - 1] !== '\\' && !isLatexCommentLine(text, i)) {
      push(i, 1, 'Unescaped % starts a LaTeX comment. Write \\% for a percent sign.');
    }
    if (text[i] === '"' && text[i - 1] !== '\\') {
      push(i, 1, 'Straight quotes render as ”. Use ``…\'\' for double quotes.');
    }
  }

  BARE_FUNCTIONS.lastIndex = 0;
  let match;
  while ((match = BARE_FUNCTIONS.exec(text)) !== null) {
    const index = match.index + match[1].length;
    push(index, match[2].length, `Write \\${match[2]} so it typesets upright.`);
  }
  return findings.slice(0, 40);
};

const conventionLinter = linter((view) => conventionWarnings(view.state.doc.toString()), {
  delay: 400,
});

/* One-click clean: escapes bare %, promotes bare function names, straightens
   smart quotes. Deliberately conservative — it never rewrites math. */
export function cleanLatexSource(source = '') {
  return String(source)
    .replace(/(^|[^\\])%/g, '$1\\%')
    .replace(BARE_FUNCTIONS, '$1\\$2')
    .replace(/(^|[^\\])"([^"\n]*)"/g, "$1``$2''");
}

/* Compiler findings as CodeMirror lint diagnostics. The gutter draws a red dot
   for an error and an amber triangle for a warning, right beside the line that
   raised it, and hovering the marker shows the compiler's own message. */
const lintFindings = (doc, diagnostics) =>
  (diagnostics || []).map((d) => {
    const lineNumber = Math.min(Math.max(1, Number(d.line) || 1), doc.lines);
    const line = doc.line(lineNumber);
    return {
      from: line.from,
      to: line.to,
      severity: d.severity === 'warning' ? 'warning' : 'error',
      message: String(d.message || 'LaTeX error'),
    };
  });

/* The token is an object in the document, so its actions belong beside it,
   not behind a click that silently replaces the text. `Edit` opens the bank
   picker with this exact range; `Delete` removes the token through the editor
   transaction so undo and the host document stay in sync. */
class ProblemTokenActionsWidget extends WidgetType {
  constructor({ id, code, from, to, revision, outdated, missing, handlers }) {
    super();
    this.id = id;
    this.code = code;
    this.from = from;
    this.to = to;
    this.revision = revision;
    this.outdated = outdated;
    this.missing = missing;
    this.handlers = handlers;
  }

  eq(other) {
    return (
      other.id === this.id &&
      other.from === this.from &&
      other.to === this.to &&
      other.outdated === this.outdated &&
      other.missing === this.missing
    );
  }

  ignoreEvent() {
    return true;
  }

  toDOM() {
    const wrap = document.createElement('span');
    wrap.className = 'cm-problem-token-actions';
    wrap.contentEditable = 'false';
    if (this.missing) {
      const err = document.createElement('span');
      err.className = 'cm-problem-token-missing';
      err.textContent = '✖ Not in bank';
      err.title = `Problem "${this.code}" does not exist in the bank.`;
      err.setAttribute('role', 'alert');
      err.setAttribute('aria-label', err.title);
      wrap.append(err);
    } else if (this.outdated) {
      const warn = document.createElement('span');
      warn.className = 'cm-problem-token-warn';
      warn.textContent = '⚠';
      const pinned = this.revision ? ` (${this.revision})` : '';
      warn.title = `${this.code}${pinned} is behind the bank — Edit to pin the latest version.`;
      warn.setAttribute('role', 'img');
      warn.setAttribute('aria-label', warn.title);
      wrap.append(warn);
    }
    const addButton = (label, className, action) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = className;
      button.textContent = label;
      button.setAttribute('aria-label', `${label} ${this.id || 'problem'}`);
      button.addEventListener('mousedown', (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const handler = this.handlers()[action];
        handler?.({ id: this.id, from: this.from, to: this.to });
      });
      wrap.append(button);
    };
    addButton('Edit', 'cm-problem-token-actions__edit', 'onProblemTokenEdit');
    addButton('Delete', 'cm-problem-token-actions__delete', 'onProblemTokenDelete');
    return wrap;
  }
}

const LatexEditor = forwardRef(function LatexEditor(
  {
    value = '',
    onChange,
    onKeyDown,
    label = 'LaTeX',
    id,
    placeholder = '',
    minHeight = 120,
    maxHeight,
    readOnly = false,
    required = false,
    diagnostics = [],
    problemCompletions = [],
    problemVersions = {},
    onProblemTokenEdit,
    onProblemTokenDelete,
    onFocus,
    onHistoryChange,
    className = '',
  },
  ref
) {
  const hostRef = useRef(null);
  const viewRef = useRef(null);
  const configRef = useRef(new Compartment());
  const latest = useRef({
    onChange,
    diagnostics,
    placeholder,
    readOnly,
    label,
    required,
    problemCompletions,
    onProblemTokenEdit,
    onProblemTokenDelete,
    onFocus,
    onHistoryChange,
  });
  latest.current = {
    onChange,
    diagnostics,
    placeholder,
    readOnly,
    label,
    required,
    problemCompletions,
    onProblemTokenEdit,
    onProblemTokenDelete,
    onFocus,
    onHistoryChange,
  };

  /* One stable linter for the life of the editor. Reconfiguring a linter inside
     a compartment swaps the extension but keeps its state field, so a fresh
     source never ran and the gutter markers never appeared. This source reads
     the latest findings instead, and a needsRefresh check re-runs them the
     moment a compile reports something. */
  const linterRef = useRef(null);
  const findingsSeen = useRef(diagnostics);
  const findingsDirty = useRef(false);
  if (findingsSeen.current !== diagnostics) {
    findingsSeen.current = diagnostics;
    findingsDirty.current = true;
  }
  if (!linterRef.current) {
    linterRef.current = linter(
      (view) => {
        findingsDirty.current = false;
        return lintFindings(view.state.doc, latest.current.diagnostics);
      },
      {
        delay: 150,
        // forceLinting() only re-runs a linter that still has a run queued, and
        // a stable linter has nothing queued once it has run. This is what makes
        // the next update re-run it exactly when a compile reports new findings.
        needsRefresh: () => findingsDirty.current,
      }
    );
  }

  const reportHistory = (view) => {
    if (!view) return;
    latest.current.onHistoryChange?.({
      canUndo: undoDepth(view.state) > 0,
      canRedo: redoDepth(view.state) > 0,
    });
  };

  useImperativeHandle(ref, () => ({
    focus: () => viewRef.current?.focus(),
    getView: () => viewRef.current,
    undo: () => {
      const view = viewRef.current;
      if (!view) return false;
      const changed = undo(view);
      reportHistory(view);
      return changed;
    },
    redo: () => {
      const view = viewRef.current;
      if (!view) return false;
      const changed = redo(view);
      reportHistory(view);
      return changed;
    },
    canUndo: () => Boolean(viewRef.current && undoDepth(viewRef.current.state) > 0),
    canRedo: () => Boolean(viewRef.current && redoDepth(viewRef.current.state) > 0),
    /* Applies the convention clean-up as a single transaction so it is one
       undo step. */
    clean: () => {
      const view = viewRef.current;
      if (!view) return;
      const current = view.state.doc.toString();
      const next = cleanLatexSource(current);
      if (next === current) return;
      view.dispatch({ changes: { from: 0, to: current.length, insert: next } });
    },
  }));

  const buildProblemTokenActions = (view) => {
    if (!latest.current.onProblemTokenEdit && !latest.current.onProblemTokenDelete) {
      return Decoration.none;
    }
    const widgets = [];
    const token = /\\(?:problem|answer|solution)(?:\*)?(?:\[[^\]]*\])?\{[^}]*\}(?:\{[^{}]*\})?/g;
    const completions = latest.current.problemCompletions || [];
    const hasBank = completions.length > 0;
    const knownSet = new Set(
      completions
        .map((c) => (typeof c === 'string' ? c : c?.code || c?.label || '').trim().toUpperCase())
        .filter(Boolean)
    );

    const isLineInComment = (lineText, index) => {
      let backslashes = 0;
      for (let i = 0; i < index; i++) {
        const ch = lineText[i];
        if (ch === '\\') backslashes++;
        else if (ch === '%') {
          if (backslashes % 2 === 0) return true;
          backslashes = 0;
        } else backslashes = 0;
      }
      return false;
    };

    for (const { from, to } of view.visibleRanges) {
      let position = from;
      while (position <= to) {
        const line = view.state.doc.lineAt(position);
        let match;
        token.lastIndex = 0;
        while ((match = token.exec(line.text)) !== null) {
          if (isLineInComment(line.text, match.index)) {
            continue;
          }
          const start = line.from + match.index;
          const end = start + match[0].length;
          const inner = match[0].match(/\{([^}]*)\}/)?.[1] || '';
          const [code, revision = ''] = inner.split('@');
          const cleanCode = code.trim().toUpperCase();
          const missing = Boolean(hasBank && cleanCode && !knownSet.has(cleanCode));
          const outdated = Boolean(
            cleanCode && latest.current.problemVersions?.[cleanCode]?.outdated
          );
          widgets.push(
            Decoration.widget({
              widget: new ProblemTokenActionsWidget({
                id: inner,
                code: code.trim(),
                revision,
                outdated,
                missing,
                from: start,
                to: end,
                handlers: () => latest.current,
              }),
              side: 1,
            }).range(end)
          );
        }
        if (line.to >= to) break;
        position = line.to + 1;
      }
    }
    return Decoration.set(widgets, true);
  };

  const buildConfig = () => [
    cmPlaceholder(latest.current.placeholder || ''),
    conventionLinter,
    autocompletion({
      override: [latexCompletionSource, problemTokenCompletionSource(latest.current.problemCompletions)],
      icons: false,
      closeOnBlur: true,
      defaultKeymap: true,
      maxRenderedOptions: 250,
    }),
    EditorView.editable.of(!latest.current.readOnly),
    EditorView.contentAttributes.of({
      'aria-label': latest.current.label,
      'aria-required': latest.current.required ? 'true' : 'false',
      spellcheck: 'false',
      autocapitalize: 'off',
      autocorrect: 'off',
    }),
    ViewPlugin.fromClass(
      class {
        constructor(view) {
          this.decorations = buildProblemTokenActions(view);
        }

        update(update) {
          if (update.docChanged || update.viewportChanged) {
            this.decorations = buildProblemTokenActions(update.view);
          }
        }
      },
      { decorations: (value) => value.decorations }
    ),
  ];

  // Mount once. Everything mutable (placeholder, linter, read-only) rides the
  // config compartment so a prop change never rebuilds the document.
  useEffect(() => {
    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        foldGutter(),
        history(),
        drawSelection(),
        dropCursor(),
        rectangularSelection(),
        crosshairCursor(),
        highlightActiveLine(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        dollarInput,
        dollarBackspace,
        formattingKeys,
        completionKeys,
        reopenCompletion,
        editorHistoryKeymap(),
        // search() installs the panel and its state field; searchKeymap only
        // binds the keys. Without it Ctrl/Cmd+F found no panel to open and the
        // find bar never appeared at all.
        search({ top: true }),
        highlightSelectionMatches(),
        linterRef.current,
        lintGutter(),
        StreamLanguage.define(stex),
        syntaxHighlighting(latexHighlight),
        editorTheme,
        keymap.of([
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          ...foldKeymap,
          ...lintKeymap,
          indentWithTab,
        ]),
        EditorView.lineWrapping,
        configRef.current.of(buildConfig()),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          reportHistory(update.view);
          const external = update.transactions.some((t) => t.annotation(ExternalUpdate));
          if (external) return;
          latest.current.onChange?.(update.state.doc.toString());
        }),
      ],
    });

    const view = new EditorView({ state, parent: hostRef.current });
    viewRef.current = view;
    reportHistory(view);

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Code appearance changes can change line height without resizing the
  // editor frame; ask each mounted editor to refresh its measured rows.
  useEffect(() => {
    const remeasure = () => remeasureEditor(viewRef.current);
    window.addEventListener(CODE_APPEARANCE_EVENT, remeasure);
    return () => window.removeEventListener(CODE_APPEARANCE_EVENT, remeasure);
  }, []);

  // External value updates: apply the smallest possible change so the cursor,
  // selection and undo history survive.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const change = diffChange(view.state.doc.toString(), value ?? '');
    if (!change) return;
    view.dispatch({ changes: change, annotations: ExternalUpdate.of(true) });
    reportHistory(view);
  }, [value]);

  // A compile reports new findings after the fact: re-run the linter so the
  // markers appear without waiting for the next keystroke.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    // Wake the linter; needsRefresh() decides whether it actually re-runs.
    view.dispatch({});
  }, [diagnostics]);

  // Config changes.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: configRef.current.reconfigure(buildConfig()) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeholder, readOnly, label, required, diagnostics, problemCompletions, problemVersions, onProblemTokenEdit, onProblemTokenDelete]);

  return (
    <div
      className={`latex-editor ${className}`.trim()}
      style={{ minHeight, maxHeight }}
      onKeyDown={onKeyDown}
      onFocus={() => latest.current.onFocus?.()}
    >
      <div ref={hostRef} className="latex-editor__host" id={id} />
    </div>
  );
});

export default LatexEditor;
