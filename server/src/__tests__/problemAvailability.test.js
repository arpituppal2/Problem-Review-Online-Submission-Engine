// Active-work problem filter — which problems show in the write/review queue.
// Pure unit tests (no DB). A regression here would silently hide problems
// from the review queue (or surface archived/official ones), so the rules are
// pinned explicitly.

import { describe, it, expect } from 'vitest';
import { isActiveWorkProblem, ACTIVE_WORK_PROBLEM_WHERE } from '../lib/problemAvailability.js';

const baseProblem = { stage: 'Idea', archiveStatus: 'Active', officialPlacements: [] };

describe('isActiveWorkProblem', () => {
  it('treats a normal draft problem as active', () => {
    expect(isActiveWorkProblem(baseProblem)).toBe(true);
  });

  it('excludes archived, hall-of-fame, and published stages', () => {
    expect(isActiveWorkProblem({ ...baseProblem, stage: 'Archived' })).toBe(false);
    expect(isActiveWorkProblem({ ...baseProblem, stage: 'Hall of Fame' })).toBe(false);
    expect(isActiveWorkProblem({ ...baseProblem, stage: 'Published' })).toBe(false);
  });

  it('excludes publishedAt or isPublished problems', () => {
    expect(isActiveWorkProblem({ ...baseProblem, publishedAt: '2026-03-01T00:00:00Z' })).toBe(false);
    expect(isActiveWorkProblem({ ...baseProblem, isPublished: true })).toBe(false);
  });

  it('excludes non-Active archive status', () => {
    expect(isActiveWorkProblem({ ...baseProblem, archiveStatus: 'Archived' })).toBe(false);
  });

  it('treats a missing archiveStatus as Active (schema default)', () => {
    expect(isActiveWorkProblem({ ...baseProblem, archiveStatus: null })).toBe(true);
  });

  it('excludes problems with an official placement', () => {
    expect(isActiveWorkProblem({ ...baseProblem, officialPlacements: [{ id: 'x' }] })).toBe(false);
  });

  it('tolerates a non-array officialPlacements value', () => {
    expect(isActiveWorkProblem({ ...baseProblem, officialPlacements: undefined })).toBe(true);
    expect(isActiveWorkProblem({ ...baseProblem, officialPlacements: { some: 'thing' } })).toBe(true);
  });

  it('returns false for a missing problem', () => {
    expect(isActiveWorkProblem(null)).toBe(false);
    expect(isActiveWorkProblem(undefined)).toBe(false);
  });
});

describe('ACTIVE_WORK_PROBLEM_WHERE', () => {
  it('mirrors the JS filter for the Prisma query without Problem.publishedAt', () => {
    expect(ACTIVE_WORK_PROBLEM_WHERE.stage).toEqual({ notIn: ['Archived', 'Hall of Fame', 'Published'] });
    expect(ACTIVE_WORK_PROBLEM_WHERE.archiveStatus).toBe('Active');
    expect(ACTIVE_WORK_PROBLEM_WHERE.officialPlacements).toEqual({ none: {} });
    expect(ACTIVE_WORK_PROBLEM_WHERE).not.toHaveProperty('publishedAt');
  });
});
