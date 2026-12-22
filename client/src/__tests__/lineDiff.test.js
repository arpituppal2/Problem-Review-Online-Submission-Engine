import { describe, expect, it } from 'vitest';
import { diffLines } from '../v2/lib/lineDiff.js';

describe('revision line diff', () => {
  it('keeps shared lines and marks the changed one', () => {
    const rows = diffLines('Find x.\nProve it.\nDone.', 'Find x.\nProve it.\nDone properly.');
    expect(rows).toEqual([
      { type: 'same', text: 'Find x.' },
      { type: 'same', text: 'Prove it.' },
      { type: 'del', text: 'Done.' },
      { type: 'add', text: 'Done properly.' },
    ]);
  });

  it('shows a new statement as additions', () => {
    expect(diffLines('', 'Line one\nLine two')).toEqual([
      { type: 'add', text: 'Line one' },
      { type: 'add', text: 'Line two' },
    ]);
  });

  it('shows removed lines when the new value is empty', () => {
    expect(diffLines('Line one\nLine two', '')).toEqual([
      { type: 'del', text: 'Line one' },
      { type: 'del', text: 'Line two' },
    ]);
  });

  it('normalizes Windows newlines', () => {
    expect(diffLines('a\r\nb', 'a\nb')).toEqual([
      { type: 'same', text: 'a' },
      { type: 'same', text: 'b' },
    ]);
  });
});
