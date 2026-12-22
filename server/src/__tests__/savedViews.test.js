// Saved views — the rules that decide what may be stored and who may see it.
//
// These are pure, so they run with or without a database. The table-level half
// (does the RLS policy actually isolate organizations?) is covered generically
// by rls.test.js, which applies every RLS-bearing migration and asserts every
// app table is protected — including SavedView, because the migration is
// discovered by content rather than from a hand-maintained list.
//
// The reason sanitising is tested this hard: a stored filter is replayed into a
// URL by the client, so anything storable is something that can be pushed into
// a navigation target.

import { describe, it, expect } from 'vitest';
import {
  canEditView,
  canSeeView,
  normalizeViewName,
  normalizeViewSurface,
  sanitizeViewFilters,
  serializeView,
  VIEW_NAME_MAX,
} from '../lib/savedViews.js';

describe('saved view filters', () => {
  it('keeps the keys the inventory actually produces', () => {
    expect(
      sanitizeViewFilters({
        search: 'geometry',
        stage: 'Needs Review',
        topics: ['Algebra', 'Geometry'],
        tagMode: 'AND',
        difficulty: [6, 7],
        sort: 'oldest',
      })
    ).toEqual({
      search: 'geometry',
      stage: 'Needs Review',
      topics: ['Algebra', 'Geometry'],
      tagMode: 'AND',
      difficulty: [6, 7],
      sort: 'oldest',
    });
  });

  it('drops unknown keys rather than storing them', () => {
    // An unknown key would be replayed into the URL by the client, so a stored
    // blob is a navigation target, not an inert record.
    const out = sanitizeViewFilters({ stage: 'active', __proto__: 'x', redirect: 'https://evil' });
    expect(out).toEqual({ stage: 'active' });
    expect(Object.keys(out)).not.toContain('redirect');
  });

  it('rejects non-objects without throwing', () => {
    for (const value of [null, undefined, 'stage=active', 42, ['a'], true]) {
      expect(sanitizeViewFilters(value)).toEqual({});
    }
  });

  it('drops empty and whitespace-only strings instead of storing blanks', () => {
    expect(sanitizeViewFilters({ search: '   ', stage: '' })).toEqual({});
  });

  it('trims and caps long strings', () => {
    const out = sanitizeViewFilters({ search: `  ${'x'.repeat(400)}  ` });
    expect(out.search.length).toBe(120);
    expect(out.search.startsWith('x')).toBe(true);
  });

  it('keeps difficulty inside the 0-10 range the slider offers', () => {
    expect(sanitizeViewFilters({ difficulty: [0, 10, -1, 11, '3', 2.5] }).difficulty).toEqual([
      0, 10, 3, 2,
    ]);
  });

  it('accepts a scalar where a list is expected', () => {
    expect(sanitizeViewFilters({ topics: 'Geometry' }).topics).toEqual(['Geometry']);
  });

  it('caps list length so one view cannot store an unbounded array', () => {
    const many = Array.from({ length: 40 }, (_, i) => `Topic ${i}`);
    expect(sanitizeViewFilters({ topics: many }).topics.length).toBe(12);
  });

  it('only accepts the two tag modes it understands', () => {
    expect(sanitizeViewFilters({ tagMode: 'AND' }).tagMode).toBe('AND');
    expect(sanitizeViewFilters({ tagMode: 'xor' })).toEqual({});
  });
});

describe('saved view naming and surface', () => {
  it('trims and caps the name', () => {
    expect(normalizeViewName('  Needs review  ')).toBe('Needs review');
    expect(normalizeViewName('x'.repeat(200)).length).toBe(VIEW_NAME_MAX);
  });

  it('returns empty for anything that is not a usable name', () => {
    for (const value of [null, undefined, '   ', 42, {}]) {
      expect(normalizeViewName(value)).toBe('');
    }
  });

  it('falls back to the only surface that exists today', () => {
    expect(normalizeViewSurface('problems')).toBe('problems');
    expect(normalizeViewSurface('exams')).toBe('problems');
    expect(normalizeViewSurface(undefined)).toBe('problems');
  });
});

describe('saved view visibility', () => {
  const mine = { createdById: 'u1', isShared: false };
  const sharedBySomeoneElse = { createdById: 'u2', isShared: true };
  const personalToSomeoneElse = { createdById: 'u2', isShared: false };

  it('shows a person their own view whether or not it is shared', () => {
    expect(canSeeView(mine, 'u1')).toBe(true);
    expect(canSeeView({ ...mine, isShared: true }, 'u1')).toBe(true);
  });

  it('shows a shared view to the rest of the workspace', () => {
    expect(canSeeView(sharedBySomeoneElse, 'u1')).toBe(true);
  });

  it('hides someone else personal view', () => {
    expect(canSeeView(personalToSomeoneElse, 'u1')).toBe(false);
  });

  it('does not promote a creator-less row to workspace-readable', () => {
    // Fails closed: a row written before createdById was required must not
    // become visible just because the column is empty. Sharing it explicitly
    // is the only way it is seen, and that is a deliberate act.
    expect(canSeeView({ createdById: null, isShared: false }, 'u1')).toBe(false);
    expect(canSeeView({ createdById: null, isShared: true }, 'u1')).toBe(true);
    expect(canSeeView(null, 'u1')).toBe(false);
  });

  it('lets only the creator edit', () => {
    expect(canEditView(mine, 'u1')).toBe(true);
    expect(canEditView(sharedBySomeoneElse, 'u1')).toBe(false);
    expect(canEditView({ createdById: null }, 'u1')).toBe(false);
    expect(canEditView(null, 'u1')).toBe(false);
  });

  it('marks ownership in the serialized form without leaking the ciphertext', () => {
    const out = serializeView(
      { ...mine, name: 'Mine', surface: 'problems', filters: {}, createdBy: { id: 'u1', initials: 'AU' } },
      'u1'
    );
    expect(out.isOwner).toBe(true);
    expect(out.creator).toEqual({ id: 'u1', initials: 'AU' });
    expect(out).not.toHaveProperty('organizationId');
  });
});
