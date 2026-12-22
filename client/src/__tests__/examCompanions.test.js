import { describe, expect, it } from 'vitest';
import {
  companionCoverage,
  companionEntries,
  companionStatus,
  syncCompanionFiles,
  syncCompanionLatex,
} from '../v2/lib/examCompanions.js';

const source = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\problem{A-1}',
  '\\problem{B-2}',
  '\\end{document}',
].join('\n');

const slots = [
  { code: 'A-1', number: 1, version: 4 },
  { code: 'B-2', number: 2, version: 1 },
];

describe('exam companion documents', () => {
  it('reads ordered problem entries from the paper', () => {
    expect(companionEntries(source, slots)).toEqual([
      { id: 'A-1', number: 'P[1]', version: 4 },
      { id: 'B-2', number: 'P[2]', version: 1 },
    ]);
  });

  it('replaces the default placeholder with answer commands', () => {
    const doc = [
      '\\begin{document}',
      '\\problem{}',
      '\\end{document}',
    ].join('\n');
    const result = syncCompanionLatex(doc, companionEntries(source, slots), 'answer');
    expect(result.added).toBe(2);
    expect(result.latex).toContain('\\answer{A-1@v4}{P[1]}');
    expect(result.latex).toContain('\\answer{B-2@v1}{P[2]}');
    expect(result.latex).not.toContain('\\problem{}');
  });

  it('appends only missing commands and preserves author content', () => {
    const doc = [
      '\\begin{document}',
      '\\section*{Hand-written key}',
      '\\answer{A-1}{P[1]}',
      '\\end{document}',
    ].join('\n');
    const result = syncCompanionLatex(doc, companionEntries(source, slots), 'answer');
    expect(result.added).toBe(1);
    expect(result.latex).toContain('\\section*{Hand-written key}');
    expect(result.latex).toContain('\\answer{B-2@v1}{P[2]}');
    expect(result.latex.match(/\\answer\{A-1/g)).toHaveLength(1);
    expect(result.latex.indexOf('\\answer{B-2')).toBeLessThan(
      result.latex.indexOf('\\end{document}')
    );
  });

  it('treats a plain \\problem as already covering the answer', () => {
    const doc = '\\begin{document}\n\\problem{A-1}\n\\end{document}';
    const coverage = companionCoverage(
      doc,
      companionEntries(source, slots),
      'answer'
    );
    expect(coverage.covered).toBe(1);
    expect(coverage.missing.map((entry) => entry.id)).toEqual(['B-2']);
  });

  it('syncs both files and reports coverage', () => {
    const files = {
      'paper.tex': source,
      'solutions.tex': '\\begin{document}\n\\problem{}\n\\end{document}',
      'rubric.tex': '\\begin{document}\n\\problem{}\n\\end{document}',
    };
    const entries = companionEntries(source, slots);
    const result = syncCompanionFiles(files, entries, {
      answerFile: 'rubric.tex',
      solutionFile: 'solutions.tex',
    });
    expect(result.changed).toBe(true);
    expect(result.addedAnswers).toBe(2);
    expect(result.addedSolutions).toBe(2);
    expect(result.files['rubric.tex']).toContain('\\answer{A-1@v4}');
    expect(result.files['solutions.tex']).toContain('\\solution{B-2@v1}');
    expect(result.coverage.answers.missing).toEqual([]);
    expect(result.coverage.solutions.missing).toEqual([]);
  });

  it('is a no-op when every entry is already covered', () => {
    const files = {
      'rubric.tex': '\\begin{document}\n\\answer{A-1}\n\\answer{B-2}\n\\end{document}',
      'solutions.tex': '\\begin{document}\n\\solution{A-1}\n\\solution{B-2}\n\\end{document}',
    };
    const entries = companionEntries(source, slots);
    const status = companionStatus(files, entries, {
      answerFile: 'rubric.tex',
      solutionFile: 'solutions.tex',
    });
    expect(status.answers.covered).toBe(2);
    expect(status.solutions.covered).toBe(2);
    const result = syncCompanionFiles(files, entries, {
      answerFile: 'rubric.tex',
      solutionFile: 'solutions.tex',
    });
    expect(result.changed).toBe(false);
  });
});
