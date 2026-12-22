import { describe, it, expect } from 'vitest';

describe('Inventory Sorting and Flat View Ordering', () => {
  const mockProblems = [
    {
      id: 1,
      createdAt: '2026-01-10T10:00:00Z',
      difficulty: 5,
      topics: ['Algebra'],
    },
    {
      id: 2,
      createdAt: '2026-02-15T12:00:00Z',
      difficulty: 8,
      topics: ['Geometry'],
    },
    {
      id: 3,
      createdAt: '2026-03-01T08:00:00Z',
      difficulty: 2,
      topics: ['Number Theory'],
    },
    {
      id: 4,
      createdAt: null,
      updatedAt: '2026-02-20T14:00:00Z',
      difficulty: 9,
      topics: ['Combinatorics'],
    },
  ];

  function sortProblems(problems, sortBy) {
    const res = [...problems];
    res.sort((a, b) => {
      if (sortBy === 'newest') {
        const timeA = new Date(a.createdAt || a.updatedAt || 0).getTime() || 0;
        const timeB = new Date(b.createdAt || b.updatedAt || 0).getTime() || 0;
        if (timeB !== timeA) return timeB - timeA;
        return (b.id || 0) - (a.id || 0);
      }
      if (sortBy === 'oldest') {
        const timeA = new Date(a.createdAt || a.updatedAt || 0).getTime() || 0;
        const timeB = new Date(b.createdAt || b.updatedAt || 0).getTime() || 0;
        if (timeA !== timeB) return timeA - timeB;
        return (a.id || 0) - (b.id || 0);
      }
      if (sortBy === 'diff') {
        const diffA = Number(a.difficulty ?? a.quality) || 0;
        const diffB = Number(b.difficulty ?? b.quality) || 0;
        if (diffB !== diffA) return diffB - diffA;
        const timeA = new Date(a.createdAt || a.updatedAt || 0).getTime() || 0;
        const timeB = new Date(b.createdAt || b.updatedAt || 0).getTime() || 0;
        return timeB - timeA;
      }
      if (sortBy === 'easiest') {
        const diffA = Number(a.difficulty ?? a.quality) || 0;
        const diffB = Number(b.difficulty ?? b.quality) || 0;
        if (diffA !== diffB) return diffA - diffB;
        const timeA = new Date(a.createdAt || a.updatedAt || 0).getTime() || 0;
        const timeB = new Date(b.createdAt || b.updatedAt || 0).getTime() || 0;
        return timeB - timeA;
      }
      return 0;
    });
    return res;
  }

  it('default sort (newest) orders problems strictly from newest to oldest', () => {
    const sorted = sortProblems(mockProblems, 'newest');
    // Expected order:
    // id 3: 2026-03-01
    // id 4: 2026-02-20 (fallback updatedAt)
    // id 2: 2026-02-15
    // id 1: 2026-01-10
    expect(sorted.map((p) => p.id)).toEqual([3, 4, 2, 1]);
  });

  it('oldest sort orders problems strictly from oldest to newest', () => {
    const sorted = sortProblems(mockProblems, 'oldest');
    expect(sorted.map((p) => p.id)).toEqual([1, 2, 4, 3]);
  });

  it('diff sort orders problems by difficulty descending', () => {
    const sorted = sortProblems(mockProblems, 'diff');
    expect(sorted.map((p) => p.id)).toEqual([4, 2, 1, 3]);
  });

  it('easiest sort orders problems by difficulty ascending', () => {
    const sorted = sortProblems(mockProblems, 'easiest');
    expect(sorted.map((p) => p.id)).toEqual([3, 1, 2, 4]);
  });
});
