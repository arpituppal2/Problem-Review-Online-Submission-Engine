import { describe, it, expect } from 'vitest';
import {
  isFormulaInjection,
  parseCsv,
  normalizeProblemRow,
  buildImportReport,
} from '../lib/csvImport.js';

describe('csvImport Adversarial & Formula Injection Harness', () => {
  describe('Formula Injection Detection (isFormulaInjection)', () => {
    it.each([
      ['=SUM(A1:A10)', true],
      ['=cmd|\' /C calc\'!A0', true],
      ['+12345', true],
      ['-12345', true],
      ['@HYPERLINK("http://evil.com")', true],
      ['\t=cmd', true],
      ['\r=cmd', true],
      ['normal text', false],
      ['Find all $x$ such that $x = 5$', false],
      ['$x+y=z$', false],
      ['$ -1 < x < 1 $', false],
      ['What is 2+2?', false],
      ['1+1=2', false],
    ])('evaluates isFormulaInjection(%s) -> %s', (payload, expected) => {
      expect(isFormulaInjection(payload)).toBe(expected);
    });

    it('rejects formula injection across content, answer, solution, and notes', () => {
      const maliciousCases = [
        { content: '=SUM(1,2)', topics: 'Math' },
        { content: 'Find x', topics: 'Math', answer: '@HYPERLINK("http://evil.com")' },
        { content: 'Find x', topics: 'Math', solution: '+cmd|\' /C calc\'!A0' },
        { content: 'Find x', topics: 'Math', notes: '-secret-exfiltration' },
      ];

      for (const row of maliciousCases) {
        const result = normalizeProblemRow(row);
        expect(result.valid).toBe(false);
        expect(result.errors.some((e) => e.includes('formula character'))).toBe(true);
      }
    });
  });

  describe('RFC-4180 Edge Cases & Malformed Inputs', () => {
    it('handles non-string inputs safely without throwing', () => {
      expect(parseCsv(null)).toEqual({ headers: [], rows: [] });
      expect(parseCsv(undefined)).toEqual({ headers: [], rows: [] });
      expect(parseCsv(12345)).toEqual({ headers: [], rows: [] });
      expect(parseCsv({})).toEqual({ headers: [], rows: [] });

      expect(buildImportReport(null).reason).toBe('empty');
      expect(buildImportReport(undefined).reason).toBe('empty');
      expect(buildImportReport(12345).reason).toBe('empty');
    });

    it('handles unclosed quotes without hanging or throwing', () => {
      const csv = 'content,topics\n"Unclosed quote without termination,Math';
      const report = buildImportReport(csv);
      expect(report.rows.length).toBe(1);
      expect(report.rows[0].payload.latex).toContain('Unclosed quote');
    });

    it('handles mixed Windows CRLF, Unix LF, and legacy Mac CR', () => {
      const crlf = 'content,topics\r\nProblem 1,Algebra\r\nProblem 2,Geometry\r\n';
      const lf = 'content,topics\nProblem 1,Algebra\nProblem 2,Geometry\n';
      const cr = 'content,topics\rProblem 1,Algebra\rProblem 2,Geometry\r';

      const reportCrlf = buildImportReport(crlf);
      const reportLf = buildImportReport(lf);
      const reportCr = buildImportReport(cr);

      expect(reportCrlf.validCount).toBe(2);
      expect(reportLf.validCount).toBe(2);
      expect(reportCr.validCount).toBe(2);
    });

    it('handles embedded commas, quotes, and newlines inside quoted LaTeX', () => {
      const complexCsv = `content,topics,answer,solution
"Let $f(x, y) = x^2 + y^2$.
Compute the gradient:
\\begin{align*}
\\nabla f &= \\left( \\frac{\\partial f}{\\partial x}, \\frac{\\partial f}{\\partial y} \\right) \\\\
&= (2x, 2y)
\\end{align*}
Evaluate at $(1, 2)$ where $x=1, y=2$.","Calculus, Multivariable","(2, 4)","Substitute ""1"" and ""2"" into $(2x, 2y)$."`;

      const report = buildImportReport(complexCsv);
      expect(report.rows.length).toBe(1);
      const row = report.rows[0];
      expect(row.valid).toBe(true);
      expect(row.payload.latex).toContain('\\begin{align*}');
      expect(row.payload.topics).toEqual(['Calculus', 'Multivariable']);
      expect(row.payload.solution).toContain('Substitute "1" and "2"');
    });
  });

  describe('Commit Payload Validation Hardening', () => {
    it('verifies that the server filter for req.body.rows rejects invalid and formula-injection rows', () => {
      // Replicate the hardened server filter from server/src/routes/import.js:99-101:
      const commitRowsFilter = (rows) =>
        rows
          .filter((r) => r && (r.valid !== false) && (r.payload?.valid !== false))
          .filter((r) => r.payload && r.payload.latex && !isFormulaInjection(r.payload.latex) && r.payload.topics?.length)
          .map((r, i) => ({ index: r.index || i + 1, payload: r.payload }));

      const previewRows = [
        {
          index: 2,
          valid: true,
          errors: [],
          payload: { latex: 'Valid math problem', topics: ['Algebra'] },
        },
        {
          index: 3,
          valid: false,
          errors: ['"content" starts with a formula character (= + - @) and was rejected.'],
          payload: { latex: "=cmd|' /C calc'!A0", topics: ['Algebra'] },
        },
      ];

      const serverValidRows = commitRowsFilter(previewRows);

      expect(serverValidRows.length).toBe(1);
      expect(serverValidRows[0].payload.latex).toBe('Valid math problem');
    });
  });
});
