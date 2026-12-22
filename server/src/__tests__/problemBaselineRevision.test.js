import { describe, expect, it, vi } from 'vitest';
import {
  CREATED_REVISION_KIND,
  recordCreatedRevision,
} from '../lib/problemBaselineRevision.js';

describe('problem baseline revision', () => {
  it('stores the created content as version 1', async () => {
    const create = vi.fn(async ({ data }) => ({ id: 'rev-1', ...data }));
    const prisma = { problemRevision: { create } };
    const problem = {
      id: 'p1',
      latex: 'Prove it.',
      solution: 'The key.',
      answer: '42',
      notes: '',
      sourceNotes: '',
      topics: ['Algebra'],
      difficulty: '6',
      subtasks: [],
      examType: 'Numerical Response',
    };

    const out = await recordCreatedRevision(prisma, problem, 'u1');

    expect(create).toHaveBeenCalledTimes(1);
    const { data } = create.mock.calls[0][0];
    expect(data.problemId).toBe('p1');
    expect(data.userId).toBe('u1');
    expect(data.version).toBe(1);
    expect(data.changes._meta.kind).toBe(CREATED_REVISION_KIND);
    expect(data.snapshot.latex).toBe('Prove it.');
    expect(data.snapshot.solution).toBe('The key.');
    expect(data.snapshot.answer).toBe('42');
    expect(data.contentHash).toHaveLength(64);
    expect(out.id).toBe('rev-1');
  });

  it('does nothing without a problem id or a revision store', async () => {
    const create = vi.fn();
    await expect(recordCreatedRevision({ problemRevision: { create } }, null, 'u1')).resolves.toBeNull();
    await expect(recordCreatedRevision({}, { id: 'p1' }, 'u1')).resolves.toBeNull();
    expect(create).not.toHaveBeenCalled();
  });
});
