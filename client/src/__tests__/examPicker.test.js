import { describe, expect, it } from 'vitest';
import {
  emptyPickerFilters,
  isPickerEligible,
  mapPickerProblem,
  matchesPickerFilters,
  pickerProblemsFor,
  pickerTagOptions,
} from '../v2/lib/examPicker.js';

describe('exam picker rows', () => {
  it('excludes published and Hall of Fame problems from the mini inventory', () => {
    expect(isPickerEligible({ stage: 'Hall of Fame' })).toBe(false);
    expect(isPickerEligible({ stage: 'Published' })).toBe(false);
    expect(isPickerEligible({ stage: 'PUBLISHED' })).toBe(false);
    expect(isPickerEligible({ stage: 'Draft' })).toBe(true);
    expect(isPickerEligible({ stage: 'Endorsed' })).toBe(true);
    expect(isPickerEligible({ stage: 'Resolved' })).toBe(true);
  });

  it('keeps only eligible rows in the mini inventory, including remote hits', () => {
    const rows = [
      mapPickerProblem({ id: 'd1', displayId: 'DR-0001', stage: 'Draft', latex: 'Draft row' }),
      mapPickerProblem({
        id: 'p1',
        displayId: 'DR-0002',
        stage: 'Hall of Fame',
        latex: 'Published row',
      }),
    ];
    const remote = [
      mapPickerProblem({ id: 'r1', displayId: 'DR-0003', stage: 'Resolved', latex: 'Resolved row' }),
      mapPickerProblem({
        id: 'p2',
        displayId: 'DR-0004',
        stage: 'Published',
        latex: 'Remote published row',
      }),
    ];
    expect(pickerProblemsFor(rows).map((row) => row.code)).toEqual(['DR-0001']);
    expect(pickerProblemsFor(rows, 'DR', remote).map((row) => row.code)).toEqual([
      'DR-0003',
      'DR-0001',
    ]);
  });

  it('normalizes an inventory row without exposing the raw stage label', () => {
    const row = mapPickerProblem({
      id: 'rec-1',
      displayId: 'CP-0002',
      latex: 'Ten identical candies are distributed among four children.',
      stage: 'Hall of Fame',
      tags: ['Combinatorics'],
      author: { id: 'u2', firstName: 'Chloe', lastName: 'Park' },
      eloRating: 1954,
      createdAt: '2026-04-10T10:00:00Z',
    });

    expect(row.code).toBe('CP-0002');
    expect(row.problemId).toBe('rec-1');
    expect(row.stage).toBe('Published');
    expect(row.tags).toEqual(['Combinatorics']);
    expect(row.topic).toBe('Combinatorics');
    expect(row.eloRating).toBe(1954);
    expect(row.authorId).toBe('u2');
    expect(row.previewLatex).toContain('Ten identical candies');
  });
});

describe('exam picker filters', () => {
  const row = (code, { tags = [], difficulty = 5, endorsements = 0, stage = 'Ready' } = {}) =>
    mapPickerProblem({
      id: code,
      displayId: code,
      stage,
      tags,
      difficulty,
      endorsements,
      latex: `Problem ${code}`,
    });
  const rows = [
    row('A-1', { tags: ['Algebra'], difficulty: 2, endorsements: 2 }),
    row('A-2', { tags: ['Algebra', 'Geometry'], difficulty: 5 }),
    row('A-3', { tags: ['Geometry'], difficulty: 8, endorsements: 1, stage: 'Draft' }),
    row('A-4', { tags: [], difficulty: null }),
  ];
  const codes = (list) => list.map((problem) => problem.code);

  it('matches tags by any or all without caring about case', () => {
    expect(codes(pickerProblemsFor(rows, '', null, { tags: ['algebra'] }))).toEqual([
      'A-1',
      'A-2',
    ]);
    expect(
      codes(pickerProblemsFor(rows, '', null, { tags: ['Algebra', 'Geometry'] }))
    ).toEqual(['A-1', 'A-2', 'A-3']);
    expect(
      codes(
        pickerProblemsFor(rows, '', null, {
          tags: ['Algebra', 'Geometry'],
          tagMode: 'all',
        })
      )
    ).toEqual(['A-2']);
  });

  it('filters difficulty bands, unrated rows and endorsed rows', () => {
    expect(codes(pickerProblemsFor(rows, '', null, { difficulty: 'easy' }))).toEqual(['A-1']);
    expect(codes(pickerProblemsFor(rows, '', null, { difficulty: 'hard' }))).toEqual(['A-3']);
    expect(codes(pickerProblemsFor(rows, '', null, { difficulty: 'unrated' }))).toEqual(['A-4']);
    expect(codes(pickerProblemsFor(rows, '', null, { endorsedOnly: true }))).toEqual([
      'A-1',
      'A-3',
    ]);
    expect(matchesPickerFilters(rows[1], emptyPickerFilters())).toBe(true);
  });

  it('filters the bank before the forty-row window is cut', () => {
    const many = Array.from({ length: 41 }, (_, index) =>
      row(`B-${index + 1}`, {
        tags: index === 40 ? ['Puzzle'] : ['Algebra'],
        difficulty: index === 40 ? 9 : 3,
      })
    );
    expect(codes(pickerProblemsFor(many))).not.toContain('B-41');
    expect(codes(pickerProblemsFor(many, '', null, { tags: ['Puzzle'] }))).toEqual(['B-41']);
    expect(codes(pickerProblemsFor(many, '', null, { difficulty: 'expert' }))).toEqual(['B-41']);
  });

  it('builds tag options from the eligible bank and keeps selected labels', () => {
    const options = pickerTagOptions(
      [
        ...rows,
        row('P-1', { tags: ['Algebra'], stage: 'Published' }),
      ],
      ['proof']
    );
    expect(options).toEqual(['Algebra', 'Geometry', 'proof']);
  });

  it('counts endorsement arrays as endorsements', () => {
    const mapped = mapPickerProblem({
      id: 'E-1',
      displayId: 'E-1',
      stage: 'Ready',
      endorsements: [{ id: 'one' }, { id: 'two' }],
    });
    expect(mapped.endorsements).toBe(2);
  });
});
