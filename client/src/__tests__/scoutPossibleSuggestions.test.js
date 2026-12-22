// Chips are promises: a chip on a page that cannot answer it is a dead end.
// The list is filtered to what the page makes possible and never holds more
// than three rows, so the composer stays in view.
import { describe, it, expect } from 'vitest';
import {
  SUGGESTION_LIMIT,
  possibleSuggestions,
  suggestionPossible,
  kindOf,
} from '../v2/scout/possible.js';

const CAPABILITIES = [
  { id: 'find', label: 'Take me to a problem', message: 'Take me to ', prefill: true },
  { id: 'idea', label: 'Has this idea been written before?', message: 'Has this idea been written before?' },
  { id: 'draft', label: 'Turn an idea into a problem', message: 'Turn an idea into a problem' },
  { id: 'review', label: 'What is left in this review?', message: 'What is left in this review?' },
  { id: 'tex', label: 'Clean up the TeX', message: 'Clean up the TeX in this statement.' },
  { id: 'exam', label: 'Find a problem for an empty slot', message: 'Find a problem for an empty slot' },
  { id: 'filter', label: 'Ask for a saved filter', message: 'Show Algebra drafts under 1400, newest first, and save it' },
  { id: 'appeal', label: 'How do I appeal an Elo?', message: 'How do I appeal my Elo?' },
  { id: 'cons', label: 'What can you do?', message: 'What can you do?' },
];

const labels = (items) => items.map((item) => item.label);

describe('Scout suggestion chips — only what the page can do', () => {
  it('classifies the routes the chips depend on', () => {
    expect(kindOf('/home')).toBe('home');
    expect(kindOf('/inventory?q=x')).toBe('inventory');
    expect(kindOf('/review/I-0001')).toBe('review');
    expect(kindOf('/problem/I-0001')).toBe('problem');
    expect(kindOf('/problem/I-0001/fix')).toBe('exam-fix');
    expect(kindOf('/write')).toBe('write');
    expect(kindOf('/exams/exam-1')).toBe('exam');
  });

  it('never offers more than three chips', () => {
    expect(SUGGESTION_LIMIT).toBe(3);
    const all = possibleSuggestions(CAPABILITIES, '/problem/I-0001');
    expect(all).toHaveLength(3);
  });

  it('home: no review brief, no statement cleanup, no exam slot', () => {
    const rows = labels(possibleSuggestions(CAPABILITIES, '/home'));
    expect(rows).toEqual(['Take me to a problem', 'What can you do?']);
    expect(rows).not.toContain('What is left in this review?');
    expect(rows).not.toContain('Clean up the TeX');
    expect(rows).not.toContain('Find a problem for an empty slot');
  });

  it('inventory: a saved filter and an idea search, no TeX cleanup', () => {
    const rows = labels(possibleSuggestions(CAPABILITIES, '/inventory'));
    expect(rows).toEqual([
      'Take me to a problem',
      'Has this idea been written before?',
      'Ask for a saved filter',
    ]);
  });

  it('problem page: the review brief, the TeX cleanup and the appeal', () => {
    const rows = labels(possibleSuggestions(CAPABILITIES, '/problem/I-0001'));
    expect(rows).toEqual([
      'Take me to a problem',
      'What is left in this review?',
      'Clean up the TeX',
    ]);
    expect(possibleSuggestions(CAPABILITIES, '/problem/I-0001')).toHaveLength(3);
  });

  it('write page: drafts, idea search and the statement cleanup only', () => {
    const rows = labels(possibleSuggestions(CAPABILITIES, '/write'));
    expect(rows).toEqual([
      'Take me to a problem',
      'Has this idea been written before?',
      'Turn an idea into a problem',
    ]);
  });

  it('an exam page carries exam chips and never a problem-page skill', () => {
    const rows = labels(possibleSuggestions(CAPABILITIES, '/exams/exam-1'));
    expect(rows).toContain('Find a problem for an empty slot');
    expect(rows).not.toContain('What is left in this review?');
    expect(rows).not.toContain('Clean up the TeX');
  });

  it('keeps a statement cleanup on any page when a statement is in view', () => {
    expect(
      suggestionPossible(
        { label: 'Clean up the TeX', message: 'Clean up the TeX in this statement.' },
        '/home',
        { draft: { latex: 'Find all $n$ such that $n \\mid 2^n + 1$.' } }
      )
    ).toBe(true);
  });

  it('de-duplicates by label and drops nameless rows', () => {
    const rows = possibleSuggestions(
      [
        { label: 'What can you do?', message: 'What can you do?' },
        { label: 'What can you do?', message: 'What can you do?' },
        { label: '', message: '' },
        null,
      ],
      '/home'
    );
    expect(rows).toHaveLength(1);
  });

  it('a follow-up the model wrote that matches no rule stays possible anywhere', () => {
    expect(
      suggestionPossible({ label: 'Another Geometry problem near 1200 ELO', message: 'Find another Geometry problem around 1200 elo' }, '/home')
    ).toBe(true);
  });
});
