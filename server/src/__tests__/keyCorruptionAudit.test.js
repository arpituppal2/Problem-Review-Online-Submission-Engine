import { describe, it, expect } from 'vitest';
import { buildAuditReport } from '../scripts/auditKeyCorruption.js';

/* The audit is the only thing standing between a corrupted key and a silent
   production sweep, so each signal is pinned against a fixture rather than
   trusted because it compiled. */
const problem = (id, overrides = {}) => ({
  id,
  displayId: id,
  organizationId: overrides.organizationId || 'org-1',
  authorId: overrides.authorId || 'user-1',
  archiveStatus: 'Active',
  createdAt: '2026-01-01T00:00:00.000Z',
  latex: overrides.latex || `Statement for ${id}`,
  solution: overrides.solution ?? `A long worked solution that belongs to ${id}.`,
  answer: overrides.answer ?? '42',
});

const revision = (problemId, version, changes, overrides = {}) => ({
  id: `${problemId}-v${version}`,
  problemId,
  version,
  userId: overrides.userId || 'user-1',
  changes,
  createdAt: overrides.createdAt || '2026-02-01T00:00:00.000Z',
});

describe('key corruption audit', () => {
  it('flags the same answer and solution on two different statements', () => {
    const report = buildAuditReport(
      [
        problem('MS-0015', {
          latex: 'Smallest a+b given modular inverses 81 and 64.',
          answer: '28',
          solution: 'Construct square CUZW inside LAMT; the area relation gives 28.',
        }),
        problem('MS-0019', {
          latex: 'A square CUZW sits inside a triangle LAMT.',
          answer: '28',
          solution: 'Construct square CUZW inside LAMT; the area relation gives 28.',
        }),
      ],
      []
    );

    expect(report.totals.duplicateKeyGroups).toBe(1);
    expect(report.duplicateKeys[0].problems.map((row) => row.displayId).sort()).toEqual([
      'MS-0015',
      'MS-0019',
    ]);
  });

  it('does not flag a short answer that legitimately repeats', () => {
    const report = buildAuditReport(
      [
        problem('A-1', { answer: '28', solution: '28', latex: 'One statement.' }),
        problem('A-2', { answer: '28', solution: '28', latex: 'Another statement.' }),
      ],
      []
    );

    expect(report.totals.duplicateKeyGroups).toBe(0);
  });

  it('does not flag a duplicate key when the statement is identical', () => {
    const report = buildAuditReport(
      [
        problem('B-1', { latex: 'The same statement.' }),
        problem('B-2', { latex: 'The same statement.' }),
      ],
      []
    );

    expect(report.totals.duplicateKeyGroups).toBe(0);
  });

  it('flags a revision that changed the key without touching the statement', () => {
    const report = buildAuditReport(
      [problem('MS-0015')],
      [
        revision('MS-0015', 2, {
          answer: { old: '289', new: '28' },
          solution: { old: 'The inverse argument.', new: 'Construct square CUZW…' },
        }),
      ]
    );

    expect(report.totals.keySwapRevisions).toBe(1);
    expect(report.keySwaps[0]).toMatchObject({ displayId: 'MS-0015', version: 2, newAnswer: '28' });
  });

  it('does not flag a revision that renames the statement as well', () => {
    const report = buildAuditReport(
      [problem('C-1')],
      [
        revision('C-1', 2, {
          latex: { old: 'Old statement', new: 'Rewritten statement' },
          solution: { old: 'The inverse argument.', new: 'A different proof.' },
        }),
      ]
    );

    expect(report.totals.keySwapRevisions).toBe(0);
  });

  it('flags a solution emptied by an edit and problems with no history', () => {
    const longSolution = 'A long worked solution that used to be here.';
    const report = buildAuditReport(
      [problem('D-1'), problem('D-2')],
      [
        revision('D-1', 2, {
          solution: { old: longSolution, new: '' },
        }),
      ]
    );

    expect(report.totals.emptiedSolutions).toBe(1);
    expect(report.emptiedSolutions[0]).toMatchObject({
      displayId: 'D-1',
      lostLength: longSolution.length,
    });
    expect(report.noHistory.map((row) => row.displayId)).toEqual(['D-2']);
  });
});
