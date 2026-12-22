import { describe, expect, it } from 'vitest';
import { examLeadIds, normalizeLeadIds } from '../lib/examLeads.js';

describe('exam lead teams', () => {
  it('trims, dedupes and keeps the order people were chosen', () => {
    expect(normalizeLeadIds(['u2', ' u1 ', 'u2', '', null])).toEqual(['u2', 'u1']);
    expect(normalizeLeadIds('u3')).toEqual(['u3']);
    expect(normalizeLeadIds(null)).toEqual([]);
  });

  it('treats an explicit empty leadIds list as cleared', () => {
    expect(examLeadIds({ leadIds: [], leadId: 'u1' })).toEqual([]);
  });

  it('falls back to the legacy primary lead when leadIds is absent', () => {
    expect(examLeadIds({ leadId: 'u1' })).toEqual(['u1']);
    expect(examLeadIds({ lead: { id: 'u2' } })).toEqual(['u2']);
    expect(examLeadIds({ leadIds: ['u1', 'u2'] })).toEqual(['u1', 'u2']);
  });
});
