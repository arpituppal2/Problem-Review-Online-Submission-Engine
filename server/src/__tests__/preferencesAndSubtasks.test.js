import { describe, it, expect } from 'vitest';
import { serializeUser, serializeProblem, userSecureData, problemSecureData } from '../lib/secureRecords.js';

describe('User preferences and Problem subtasks (v2 additions)', () => {
  it('serializes User preserving preferences object', () => {
    const record = {
      id: 'u1',
      email: '__encrypted__',
      emailCiphertext: userSecureData({ email: 'user@example.com' }).emailCiphertext,
      firstName: '__encrypted__',
      firstNameCiphertext: userSecureData({ firstName: 'Carl' }).firstNameCiphertext,
      lastName: '__encrypted__',
      lastNameCiphertext: userSecureData({ lastName: 'Gauss' }).lastNameCiphertext,
      mathExp: '__encrypted__',
      mathExpCiphertext: userSecureData({ mathExp: '5' }).mathExpCiphertext,
      preferences: { theme: 'dark', paneLayout: 'three-pane', guideMode: { inventory: true } },
    };
    const safe = serializeUser(record);
    expect(safe.email).toBe('user@example.com');
    expect(safe.firstName).toBe('Carl');
    expect(safe.preferences).toEqual({
      theme: 'dark',
      paneLayout: 'three-pane',
      guideMode: { inventory: true },
    });
  });

  it('serializes Problem preserving subtasks array', () => {
    const data = problemSecureData({
      latex: 'Find all integers $n$ such that...',
      solution: 'Sol',
      answer: '42',
      notes: 'Notes',
      sourceNotes: 'Source',
    });
    const subtasks = [
      { id: 'part-a', label: 'Part (a)', prompt: 'Prove $n$ is even', points: 3 },
      { id: 'part-b', label: 'Part (b)', prompt: 'Find all solutions', points: 7 },
    ];
    const record = {
      id: 'p1',
      latex: data.latex,
      latexCiphertext: data.latexCiphertext,
      solution: data.solution,
      solutionCiphertext: data.solutionCiphertext,
      answer: data.answer,
      answerCiphertext: data.answerCiphertext,
      notes: data.notes,
      notesCiphertext: data.notesCiphertext,
      sourceNotes: data.sourceNotes,
      sourceNotesCiphertext: data.sourceNotesCiphertext,
      subtasks,
    };
    const safe = serializeProblem(record);
    expect(safe.latex).toBe('Find all integers $n$ such that...');
    expect(safe.answer).toBe('42');
    expect(safe.subtasks).toEqual(subtasks);
  });
});
