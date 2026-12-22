import { describe, it, expect } from 'vitest';
import { isFormulaInjection, buildImportReport } from '../lib/csvImport.js';

describe('Challenger Server Import Stress & Formula Injection Defense', () => {
  // Replicate the exact server commit filtering logic from server/src/routes/import.js:99-103
  const serverCommitRowFilter = (rows) => {
    const validRows = rows
      .filter((r) => r && (r.valid !== false) && (r.payload?.valid !== false))
      .filter((r) => r.payload && r.payload.latex && !isFormulaInjection(r.payload.latex) && r.payload.topics?.length)
      .map((r, i) => ({ index: r.index || i + 1, payload: r.payload }));
    const errorCount = rows.length - validRows.length;
    return { validRows, errorCount };
  };

  describe('Adversarial Row Filter Robustness (server/src/routes/import.js:99-103)', () => {
    it('rejects all malicious formula injection prefixes on latex', () => {
      const maliciousPrefixes = ['=', '+', '-', '@', '\t', '\r'];
      const rows = maliciousPrefixes.map((prefix, idx) => ({
        index: idx + 1,
        valid: true,
        payload: {
          latex: `${prefix}DDE("cmd";"/C calc";"A0")`,
          topics: ['Math'],
        },
      }));

      const { validRows, errorCount } = serverCommitRowFilter(rows);
      expect(validRows).toHaveLength(0);
      expect(errorCount).toBe(maliciousPrefixes.length);
    });

    it('rejects rows with explicit valid: false or payload.valid: false', () => {
      const rows = [
        { index: 1, valid: false, payload: { latex: 'Problem 1', topics: ['Math'] } },
        { index: 2, valid: true, payload: { valid: false, latex: 'Problem 2', topics: ['Math'] } },
        { index: 3, valid: false, payload: { valid: false, latex: 'Problem 3', topics: ['Math'] } },
        { index: 4, valid: true, payload: { valid: true, latex: 'Problem 4', topics: ['Math'] } },
      ];

      const { validRows, errorCount } = serverCommitRowFilter(rows);
      expect(validRows).toHaveLength(1);
      expect(validRows[0].payload.latex).toBe('Problem 4');
      expect(errorCount).toBe(3);
    });

    it('rejects rows with missing or empty required fields (empty latex, empty topics, null payload)', () => {
      const rows = [
        { index: 1, valid: true, payload: { latex: '', topics: ['Math'] } }, // empty latex (falsy)
        { index: 2, valid: true, payload: { latex: 'Valid math', topics: [] } }, // empty topics array (length === 0)
        { index: 3, valid: true, payload: { latex: 'Valid math', topics: null } },
        { index: 4, valid: true, payload: { latex: 'Valid math', topics: undefined } },
        { index: 5, valid: true, payload: null },
        null,
        undefined,
        { index: 6, valid: true, payload: { latex: 'Valid math', topics: ['Math'] } },
      ];

      const { validRows } = serverCommitRowFilter(rows);
      expect(validRows.length).toBe(1);
      expect(validRows[0].payload.latex).toBe('Valid math');
    });

    it('accepts legitimate mathematical expressions with math operators inside the text', () => {
      const legitimateMathRows = [
        {
          index: 1,
          valid: true,
          payload: {
            latex: 'Find all $x$ such that $x + y = 10$ and $x - y = 2$.',
            topics: ['Algebra'],
          },
        },
        {
          index: 2,
          valid: true,
          payload: {
            latex: 'Evaluate $\\sum_{n=1}^{\\infty} \\frac{1}{n^2} = \\frac{\\pi^2}{6}$.',
            topics: ['Analysis'],
          },
        },
        {
          index: 3,
          valid: true,
          payload: {
            latex: 'Prove that $e^{i\\pi} + 1 = 0$.',
            topics: ['Complex Numbers'],
          },
        },
      ];

      const { validRows, errorCount } = serverCommitRowFilter(legitimateMathRows);
      expect(validRows).toHaveLength(3);
      expect(errorCount).toBe(0);
    });

    it('documents observation: direct API submission of req.body.rows with valid: true bypasses answer/solution formula checks', () => {
      // If an attacker bypasses the client UI and sends raw HTTP to /import/commit
      // with latex clean but answer injected:
      const rawInjectedRow = {
        index: 1,
        valid: true,
        payload: {
          latex: 'Find $x$',
          topics: ['Algebra'],
          answer: '=cmd|calc',
          solution: '@HYPERLINK("http://evil.com")',
        },
      };

      const { validRows } = serverCommitRowFilter([rawInjectedRow]);
      // Currently import.js line 101 checks !isFormulaInjection(r.payload.latex).
      // It passes the server row filter because r.payload.latex does not start with =.
      expect(validRows).toHaveLength(1);

      // BUT in standard CSV import workflow:
      const csv = 'content,topics,answer\nFind $x$,Algebra,"=cmd|calc"\n';
      const report = buildImportReport(csv);
      // buildImportReport marks valid: false for the entire row!
      expect(report.rows[0].valid).toBe(false);
      expect(report.rows[0].errors.some((e) => e.includes('formula character'))).toBe(true);
    });
  });

  describe('Full CSV Import Pipeline vs Malicious Injection', () => {
    it('end-to-end rejects formula injection across content, answer, solution, and notes in CSV', () => {
      const csv = [
        'content,topics,answer,solution,notes',
        'Problem 1,Math,42,Proof 1,Note 1', // Valid
        '=cmd|calc,Math,42,Proof,Note', // Malicious latex
        'Problem 3,Math,=cmd|calc,Proof,Note', // Malicious answer
        'Problem 4,Math,42,+cmd|calc,Note', // Malicious solution
        'Problem 5,Math,42,Proof,-secret', // Malicious notes
        'Problem 6,Math,42,Proof,@HYPERLINK("http://evil.com")', // Malicious notes
      ].join('\n');

      const report = buildImportReport(csv);
      expect(report.validCount).toBe(1);
      expect(report.errorCount).toBe(5);

      // Verify that every malicious row has valid === false
      for (let i = 1; i <= 5; i++) {
        expect(report.rows[i].valid).toBe(false);
        expect(report.rows[i].errors.some((e) => e.includes('formula character'))).toBe(true);
      }

      // If these rows are passed to the server commit filter, all 5 invalid rows are rejected
      const { validRows, errorCount } = serverCommitRowFilter(report.rows);
      expect(validRows).toHaveLength(1);
      expect(errorCount).toBe(5);
      expect(validRows[0].payload.latex).toBe('Problem 1');
    });
  });
});
