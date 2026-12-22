import { describe, expect, it } from 'vitest';
import { freezeProblemTokens, sourceSignature } from '../v2/lib/exams.js';
import { findProblemInMap, parseProblemTokens } from '../lib/latexExamExpander.js';

describe('freezing a paper for print', () => {
  const slots = [
    { code: 'I-1', version: 3 },
    { code: 'I-2', version: 1 },
  ];

  it('rewrites bare tokens to the pinned revision', () => {
    expect(freezeProblemTokens('\\problem{I-1}\n\\problem{I-2}', slots)).toBe(
      '\\problem{I-1@v3}\n\\problem{I-2@v1}'
    );
  });

  it('leaves an explicit revision exactly as the author wrote it', () => {
    expect(freezeProblemTokens('\\problem{I-1@v2}', slots)).toBe('\\problem{I-1@v2}');
  });

  it('leaves tokens without a placed slot alone', () => {
    expect(freezeProblemTokens('\\problem{I-9}', slots)).toBe('\\problem{I-9}');
  });

  it('parses the revision suffix back to the base record', () => {
    const [token] = parseProblemTokens('\\problem[side=right]{I-1@v3}');
    expect(token.id).toBe('I-1');
    expect(token.revision).toBe('v3');
    expect(findProblemInMap(token.rawId, { 'I-1': { id: 'I-1' } })).toEqual({ id: 'I-1' });
  });
});

describe('reusing a rendered PDF', () => {
  it('fingerprints identical sources identically and changed sources differently', () => {
    expect(sourceSignature('\\documentclass{article}')).toBe(sourceSignature('\\documentclass{article}'));
    expect(sourceSignature('\\documentclass{article}')).not.toBe(sourceSignature('\\documentclass{report}'));
    expect(sourceSignature('')).toContain('-0');
  });
});
