import { describe, expect, it } from 'vitest';
import { slotsNeedingRepin } from '../v2/lib/exams.js';

const exam = { driftMap: { p1: true, p2: false, p3: true } };
const slots = [
  { index: 0, assignmentId: 'a1', problemId: 'p1' },
  { index: 1, assignmentId: 'a2', problemId: 'p2' },
  { index: 2, assignmentId: null, problemId: null },
  { index: 3, assignmentId: 'a4', problemId: 'p3' },
];

describe('exam drift re-pin selection', () => {
  it('selects only slots whose pinned revision is behind', () => {
    expect(slotsNeedingRepin(exam, slots).map((slot) => slot.assignmentId)).toEqual([
      'a1',
      'a4',
    ]);
  });

  it('never selects an empty slot', () => {
    const empty = { index: 0, assignmentId: null, problemId: null };
    expect(slotsNeedingRepin({ driftMap: { p1: true } }, [empty])).toEqual([]);
  });

  it('tolerates a missing exam or drift map', () => {
    expect(slotsNeedingRepin(null, slots)).toEqual([]);
    expect(slotsNeedingRepin({}, slots)).toEqual([]);
  });
});
