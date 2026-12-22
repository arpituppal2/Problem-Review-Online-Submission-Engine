import { describe, expect, it } from 'vitest';
import { hasFatalTexError, parseTexDiagnostics } from '../lib/texDiagnostics.js';

describe('parseTexDiagnostics', () => {
  it('reads a Tectonic l.N position and keeps the error headline', () => {
    const stderr = [
      '! Undefined control sequence.',
      'l.19 ... \\problem{wqdawefdczww} \\begin{',
      'No pages of output.',
    ].join('\n');
    expect(parseTexDiagnostics(stderr)).toEqual([
      { line: 19, message: 'Undefined control sequence', severity: 'error' },
    ]);
  });

  it('reads the legacy Line N: form', () => {
    expect(parseTexDiagnostics('Line 3: LaTeX Error: Environment undefined.')).toEqual([
      { line: 3, message: 'LaTeX Error: Environment undefined', severity: 'error' },
    ]);
  });

  it('lists every reported position instead of only the first', () => {
    const stderr = [
      '! LaTeX Error: Environment undefined.',
      'l.19 \\begin{',
      '! Missing $ inserted.',
      'l.21 \\begin{',
    ].join('\n');
    expect(parseTexDiagnostics(stderr).map((row) => row.line)).toEqual([19, 21]);
  });

  it('reports warnings as warnings, with their input line', () => {
    const stderr = "LaTeX Warning: Reference `tab:1' undefined on input line 12.";
    expect(parseTexDiagnostics(stderr)).toEqual([
      { line: 12, message: "Reference `tab:1' undefined", severity: 'warning' },
    ]);
  });

  it('shifts positions back past an injected macro preamble', () => {
    const stderr = '! Undefined control sequence.\nl.4 \\bad';
    expect(parseTexDiagnostics(stderr, { lineOffset: 3 })).toEqual([
      { line: 1, message: 'Undefined control sequence', severity: 'error' },
    ]);
  });

  it('never invents a line when the engine gave none', () => {
    expect(parseTexDiagnostics('! Emergency stop.')).toEqual([]);
    expect(parseTexDiagnostics('')).toEqual([]);
  });
});

describe('hasFatalTexError', () => {
  it('recognises the errors that stop a document', () => {
    expect(hasFatalTexError('! Emergency stop.')).toBe(true);
    expect(hasFatalTexError("! LaTeX Error: File `pgfplots.sty' not found.")).toBe(true);
    expect(hasFatalTexError("! I can't find file `main.tex'.")).toBe(true);
  });

  it('does not stop a run that may still produce a document', () => {
    expect(hasFatalTexError('! Undefined control sequence.')).toBe(false);
    expect(hasFatalTexError('LaTeX Warning: Reference undefined on input line 3.')).toBe(false);
    expect(hasFatalTexError('')).toBe(false);
  });
});
