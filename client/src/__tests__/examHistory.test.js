import { describe, it, expect } from 'vitest';
import {
  describeChangeValue,
  diffLines,
  diffStats,
  fieldLabel,
  formatRevisionDate,
  formatRevisionDay,
  groupRevisionSessions,
  groupRevisionsByDay,
  revisionSource,
  revisionSummary,
} from '../v2/lib/examHistory.js';

describe('exam history helpers', () => {
  it('names the fields a revision touched', () => {
    expect(fieldLabel('packetConfig')).toBe('Document source');
    expect(revisionSummary({ packetConfig: {}, name: {} })).toBe('Document source · Name');
    expect(revisionSummary({})).toBe('No recorded change');
  });

  it('pulls the source text out of a packetConfig delta', () => {
    const source = revisionSource({
      packetConfig: {
        old: { masterLatex: '\\begin{document}\nA\n\\end{document}' },
        new: { masterLatex: '\\begin{document}\nB\n\\end{document}' },
      },
    });
    expect(source.oldSource).toContain('\nA\n');
    expect(source.newSource).toContain('\nB\n');
    expect(revisionSource({ name: {} })).toBeNull();
  });

  it('diffs the source as added, removed and unchanged lines', () => {
    const rows = diffLines('one\ntwo\nthree', 'one\nTWO\nthree');
    expect(rows.map((row) => row.type)).toEqual(['same', 'del', 'add', 'same']);
    expect(diffStats(rows)).toEqual({ added: 1, removed: 1 });
  });

  it('keeps every line when one side is empty', () => {
    const rows = diffLines('', 'first\nsecond');
    expect(rows).toEqual([
      { type: 'add', text: 'first', oldLine: null, newLine: 1 },
      { type: 'add', text: 'second', oldLine: null, newLine: 2 },
    ]);
  });

  it('refuses a diff past the line limit instead of freezing', () => {
    const long = Array.from({ length: 8 }, (_, i) => `line ${i}`).join('\n');
    expect(diffLines(long, long, 5)).toBeNull();
  });

  it('summarizes a field value without dumping a whole source document', () => {
    expect(describeChangeValue({ masterLatex: 'a\nb\nc' })).toBe('Source document · 3 lines');
    expect(describeChangeValue('  a   b  ')).toBe('a b');
    expect(describeChangeValue(null)).toBe('—');
  });

  it('formats a revision timestamp', () => {
    expect(formatRevisionDate('2026-11-08T13:23:00.000Z')).toMatch(/Nov 8/);
    expect(formatRevisionDate('not a date')).toBe('');
  });

  it('names slot, order and shortlist revisions readably', () => {
    expect(fieldLabel('slot 0.2')).toBe('Slot 0.2');
    expect(fieldLabel('shortlist')).toBe('Shortlist');
    expect(fieldLabel('reorder')).toBe('Problem order');
    expect(revisionSummary({ 'slot 1.0': {} })).toBe('Slot 1.0');
  });

  it('groups revisions into day sections and keeps newest first', () => {
    const rows = [
      { version: 3, createdAt: '2026-11-08T18:00:00.000Z' },
      { version: 2, createdAt: '2026-11-08T13:00:00.000Z' },
      { version: 1, createdAt: '2026-11-07T09:00:00.000Z' },
    ];
    const groups = groupRevisionsByDay(rows);
    expect(groups).toHaveLength(2);
    expect(groups[0].rows.map((row) => row.version)).toEqual([3, 2]);
    expect(groups[1].rows.map((row) => row.version)).toEqual([1]);
    expect(groups[0].label).toBe(formatRevisionDay(rows[0].createdAt));
    expect(groups[1].label).not.toBe(groups[0].label);
    expect(groupRevisionsByDay([])).toEqual([]);
  });

  it('labels today and yesterday, and survives a bad timestamp', () => {
    expect(formatRevisionDay(new Date().toISOString())).toBe('Today');
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    expect(formatRevisionDay(yesterday.toISOString())).toBe('Yesterday');
    expect(formatRevisionDay('not a date')).toBe('');
  });

  it('groups consecutive saves by one author into an edit session', () => {
    const rows = [
      { version: 5, createdAt: '2026-11-08T18:00:00.000Z', user: { id: 'u1', firstName: 'Jordan' } },
      { version: 4, createdAt: '2026-11-08T17:55:00.000Z', user: { id: 'u1', firstName: 'Jordan' } },
      { version: 3, createdAt: '2026-11-08T17:50:00.000Z', user: { id: 'u2', firstName: 'Sam' } },
      { version: 2, createdAt: '2026-11-08T17:10:00.000Z', user: { id: 'u1', firstName: 'Jordan' } },
      { version: 1, createdAt: '2026-11-08T16:00:00.000Z', user: { id: 'u1', firstName: 'Jordan' } },
    ];
    const sessions = groupRevisionSessions(rows);
    expect(sessions).toHaveLength(4);
    expect(sessions[0].rows.map((row) => row.version)).toEqual([5, 4]);
    expect(sessions[1].rows.map((row) => row.version)).toEqual([3]);
    expect(sessions[2].rows.map((row) => row.version)).toEqual([2]);
    expect(sessions[3].rows.map((row) => row.version)).toEqual([1]);
    expect(groupRevisionSessions([])).toEqual([]);
  });
});
