import { describe, expect, it } from 'vitest';
import { sortArchiveRows } from '../v2/pages/Archive.jsx';

const rows = [
  { code: 'CP-0003', title: 'Rectangle', latex: 'A rectangle', reason: 'Warm-up', author: 'Chloe Park', dateValue: 300 },
  { code: 'BO-0003', title: 'Sequence', latex: 'A sequence', reason: 'Too direct', author: 'Ben Okafor', dateValue: 500 },
  { code: 'JL-0004', title: 'Marbles', latex: 'Two marbles', reason: 'Introductory', author: 'Jordan Lee', dateValue: 100 },
  { code: 'NO-DATE', title: 'Unknown', latex: 'Unknown date', reason: 'Old entry', author: 'Alex Kim', dateValue: 0 },
];

describe('Archive column sorting', () => {
  it('keeps newest first as the default and puts undated rows last', () => {
    expect(sortArchiveRows(rows).map((row) => row.code)).toEqual([
      'BO-0003',
      'CP-0003',
      'JL-0004',
      'NO-DATE',
    ]);
  });

  it('sorts code both ways', () => {
    expect(sortArchiveRows(rows, 'code', 'asc').map((row) => row.code)).toEqual([
      'BO-0003',
      'CP-0003',
      'JL-0004',
      'NO-DATE',
    ]);
    expect(sortArchiveRows(rows, 'code', 'desc').map((row) => row.code)).toEqual([
      'NO-DATE',
      'JL-0004',
      'CP-0003',
      'BO-0003',
    ]);
  });

  it('sorts archival dates both ways', () => {
    expect(sortArchiveRows(rows, 'date', 'asc').map((row) => row.code)[1]).toBe('JL-0004');
    expect(sortArchiveRows(rows, 'date', 'desc').map((row) => row.code)[0]).toBe('BO-0003');
  });

  it('sorts every text column by its displayed value', () => {
    expect(sortArchiveRows(rows, 'title', 'asc').map((row) => row.title)).toEqual([
      'Rectangle',
      'Sequence',
      'Marbles',
      'Unknown',
    ]);
    expect(sortArchiveRows(rows, 'reason', 'asc')[0].reason).toBe('Introductory');
    expect(sortArchiveRows(rows, 'author', 'asc')[0].author).toBe('Alex Kim');
  });
});
