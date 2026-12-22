// T6 — CSV import parser + formula-injection defense (pure).

import { describe, it, expect } from 'vitest';
import { parseCsv, isFormulaInjection, normalizeProblemRow, buildImportReport } from '../lib/csvImport.js';

describe('csv parser', () => {
  it('parses headers and rows', () => {
    const { headers, rows } = parseCsv('content,topics,quality\nx^2,Algebra,3\n');
    expect(headers).toEqual(['content', 'topics', 'quality']);
    expect(rows).toHaveLength(1);
    expect(rows[0].content).toBe('x^2');
  });

  it('handles quoted fields with embedded commas and newlines', () => {
    const { rows } = parseCsv('content,topics\n"a, b","Algebra, Geometry"\n');
    expect(rows[0].content).toBe('a, b');
    expect(rows[0].topics).toBe('Algebra, Geometry');
  });

  it('handles CRLF line endings', () => {
    const { rows } = parseCsv('content,topics\r\nx,Algebra\r\n');
    expect(rows).toHaveLength(1);
    expect(rows[0].content).toBe('x');
  });
});

describe('formula injection defense', () => {
  it('detects leading = + - @ tab CR', () => {
    expect(isFormulaInjection('=SUM(A1)')).toBe(true);
    expect(isFormulaInjection('+1')).toBe(true);
    expect(isFormulaInjection('-1')).toBe(true);
    expect(isFormulaInjection('@cmd')).toBe(true);
    expect(isFormulaInjection('safe text')).toBe(false);
  });

  it('rejects formula-injection content as a per-row error', () => {
    const row = normalizeProblemRow({ content: '=1+1', topics: 'Algebra', answer: '+2' });
    expect(row.valid).toBe(false);
    expect(row.errors.some((e) => e.includes('formula character'))).toBe(true);
  });

  it('accepts numeric negative answers while rejecting formula-like negatives', () => {
    const negative = normalizeProblemRow({ content: 'Find x', topics: 'Algebra', answer: '-5' });
    expect(negative.valid).toBe(true);
    expect(negative.payload.answer).toBe('-5');
    const formula = normalizeProblemRow({ content: 'Find x', topics: 'Algebra', answer: '-5+cmd()' });
    expect(formula.valid).toBe(false);
  });
});

describe('problem row normalization', () => {
  it('reports missing content and missing topics', () => {
    const row = normalizeProblemRow({ content: '', topics: '' });
    expect(row.valid).toBe(false);
    expect(row.errors).toContain('Missing problem content.');
    expect(row.errors).toContain('Missing topics/tags.');
  });

  it('normalizes a valid row with mapped stage and difficulty', () => {
    const row = normalizeProblemRow({
      content: 'Find x',
      topics: 'Algebra',
      difficulty: 'hard',
      status: 'endorsed',
    });
    expect(row.valid).toBe(true);
    expect(row.payload.difficulty).toBe('8');
    expect(row.payload.quality).toBe('8');
    expect(row.payload.stage).toBe('Endorsed');
    expect(row.payload.topics).toEqual(['Algebra']);
  });
});

describe('buildImportReport', () => {
  it('returns empty reason for empty input', () => {
    expect(buildImportReport('').reason).toBe('empty');
  });

  it('returns too_large for oversized input', () => {
    const big = 'x'.repeat(5 * 1024 * 1024 + 1);
    expect(buildImportReport(big).reason).toBe('too_large');
  });

  it('returns per-row counts for a mixed valid/invalid CSV', () => {
    const csv = 'content,topics\nFind x,Algebra\nAnother,\nThird,Geometry\n';
    const report = buildImportReport(csv);
    expect(report.validCount).toBe(2);
    expect(report.errorCount).toBe(1);
    expect(report.rows[1].valid).toBe(false);
  });
});
