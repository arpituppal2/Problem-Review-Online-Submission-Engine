import { parseContentTokens } from '../../lib/latexExamExpander.js';

/*
  Companion documents are built from the same problem tokens as the paper.

  \answer{ID} belongs in the answer key/rubric document; \solution{ID} belongs
  in the solutions manual. Adding problems to a paper should not silently leave
  those documents behind, but an author's hand-written prose must never be
  rewritten. This module only appends commands for problems that are not
  represented yet, and it treats a plain \problem{ID} as already represented
  because that command already prints the answer/solution in those modes.
*/

export const COMPANION_DOCUMENTS = {
  answer: { command: 'answer', label: 'Answers' },
  solution: { command: 'solution', label: 'Solutions' },
};

const PLACEHOLDER_RE = /[\\/]problem\{\}/g;

/** Ordered problem occurrences from the paper, with the number to print. */
export function companionEntries(latex = '', slots = []) {
  const versions = new Map();
  (slots || []).forEach((slot) => {
    if (slot?.code && slot.version != null) {
      versions.set(String(slot.code).toLowerCase(), slot.version);
    }
  });

  const tokens = parseContentTokens(latex).filter(
    (token) => token.kind === 'problem' && token.id
  );
  if (tokens.length) {
    return tokens.map((token, index) => ({
      id: token.id,
      number: token.number || `P[${index + 1}]`,
      version: versions.get(String(token.id).toLowerCase()) ?? null,
    }));
  }

  return (slots || [])
    .filter((slot) => slot?.code)
    .map((slot, index) => ({
      id: slot.code,
      number: slot.number ? `P[${slot.number}]` : `P[${index + 1}]`,
      version: slot.version ?? null,
    }));
}

function tokenEquals(token, entry, kind) {
  if (String(token.id || '').toLowerCase() !== String(entry.id || '').toLowerCase()) {
    return false;
  }
  if (kind === 'answer') return token.kind === 'answer' || token.kind === 'problem';
  return token.kind === 'solution' || token.kind === 'problem';
}

/**
 * Coverage for one companion document. `covered` counts problem occurrences
 * already represented; `missing` lists the occurrences that need a command.
 */
export function companionCoverage(latex = '', entries = [], kind = 'answer') {
  const tokens = parseContentTokens(latex).filter((token) => token.id);
  const remaining = [...tokens];
  const missing = [];
  let covered = 0;

  for (const entry of entries) {
    const index = remaining.findIndex((token) => tokenEquals(token, entry, kind));
    if (index >= 0) {
      remaining.splice(index, 1);
      covered += 1;
    } else {
      missing.push(entry);
    }
  }

  const paperIds = new Set(entries.map((entry) => String(entry.id).toLowerCase()));
  const extra = remaining.filter(
    (token) =>
      (kind === 'answer' ? token.kind === 'answer' : token.kind === 'solution') &&
      !paperIds.has(String(token.id || '').toLowerCase())
  ).length;

  return { total: entries.length, covered, missing, extra };
}

function commandLine(entry, kind) {
  const version = entry.version != null ? `@v${entry.version}` : '';
  return `\\${kind}{${entry.id}${version}}{${entry.number}}`;
}

/**
 * Appends missing commands without touching existing prose. If the document is
 * still only the default `\problem{}` placeholder, that placeholder is
 * replaced rather than duplicated.
 */
export function syncCompanionLatex(latex = '', entries = [], kind = 'answer') {
  const source = String(latex || '');
  const coverage = companionCoverage(source, entries, kind);
  if (!coverage.missing.length) {
    return { latex: source, added: 0, coverage };
  }

  const block = [
    `% Auto-added from Exam Paper — ${kind === 'answer' ? 'answers' : 'solutions'}`,
    ...coverage.missing.map((entry) => commandLine(entry, kind)),
    '',
  ].join('\n');

  const placeholderMatches = [...source.matchAll(new RegExp(PLACEHOLDER_RE.source, 'g'))];
  if (placeholderMatches.length && coverage.covered === 0) {
    let replaced = false;
    const next = source.replace(new RegExp(PLACEHOLDER_RE.source, 'g'), () => {
      if (replaced) return '';
      replaced = true;
      return block.trimEnd();
    });
    return {
      latex: next,
      added: coverage.missing.length,
      coverage: companionCoverage(next, entries, kind),
    };
  }

  const marker = '\\end{document}';
  const at = source.lastIndexOf(marker);
  const separator = source.endsWith('\n') ? '' : '\n';
  const next =
    at === -1
      ? `${source}${separator}\n${block}`
      : `${source.slice(0, at)}${separator}\n${block}\n${source.slice(at)}`;
  return {
    latex: next,
    added: coverage.missing.length,
    coverage: companionCoverage(next, entries, kind),
  };
}

/**
 * Synchronizes both companion files. Filenames are passed in because the
 * builder allows the standard tabs to be renamed.
 */
export function syncCompanionFiles(files = {}, entries = [], fileNames = {}) {
  const answerFile = fileNames.answerFile;
  const solutionFile = fileNames.solutionFile;
  const next = { ...(files || {}) };
  const result = {
    files: next,
    changed: false,
    addedAnswers: 0,
    addedSolutions: 0,
    coverage: {
      answers: companionCoverage(next[answerFile] || '', entries, 'answer'),
      solutions: companionCoverage(next[solutionFile] || '', entries, 'solution'),
    },
  };

  if (answerFile && typeof next[answerFile] === 'string') {
    const answerSync = syncCompanionLatex(next[answerFile], entries, 'answer');
    if (answerSync.added) {
      next[answerFile] = answerSync.latex;
      result.changed = true;
      result.addedAnswers = answerSync.added;
      result.coverage.answers = answerSync.coverage;
    }
  }

  if (solutionFile && typeof next[solutionFile] === 'string') {
    const solutionSync = syncCompanionLatex(next[solutionFile], entries, 'solution');
    if (solutionSync.added) {
      next[solutionFile] = solutionSync.latex;
      result.changed = true;
      result.addedSolutions = solutionSync.added;
      result.coverage.solutions = solutionSync.coverage;
    }
  }

  return result;
}

/** Coverage shown in the builder without changing a file. */
export function companionStatus(files = {}, entries = [], fileNames = {}) {
  return {
    answers: companionCoverage(files[fileNames.answerFile] || '', entries, 'answer'),
    solutions: companionCoverage(files[fileNames.solutionFile] || '', entries, 'solution'),
  };
}
