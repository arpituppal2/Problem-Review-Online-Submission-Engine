// The exam freeze: once a problem is slotted into an exam, the exam serves the
// snapshot pinned at that moment. Editing the problem afterwards must not
// change what a competitor reads, nor what their answer is graded against.
import { describe, it, expect } from 'vitest';

process.env.PROSE_FIELD_ENCRYPTION_KEY =
  process.env.PROSE_FIELD_ENCRYPTION_KEY || 'test-encryption-key';

const { encryptValue, pinnedOrLive } = await import('../lib/security.js');

const live = (latex, answer) => ({ latex, latexCiphertext: null, answer, answerCiphertext: null });

describe('exam problem freeze', () => {
  it('serves the pinned snapshot, not the edited problem', () => {
    const assign = {
      pinnedContent: { latex: 'pinned body', answer: '1' },
      problem: live('EDITED body', '2'),
    };
    expect(pinnedOrLive(assign.pinnedContent, assign.problem, 'latex', 'latexCiphertext')).toBe(
      'pinned body'
    );
    expect(pinnedOrLive(assign.pinnedContent, assign.problem, 'answer', 'answerCiphertext')).toBe(
      '1'
    );
  });

  it('decrypts an encrypted pinned snapshot', () => {
    const assign = {
      pinnedContent: { latex: encryptValue('secret body') },
      problem: live('live body'),
    };
    expect(pinnedOrLive(assign.pinnedContent, assign.problem, 'latex', 'latexCiphertext')).toBe(
      'secret body'
    );
  });

  it('falls back to the live row for assignments that predate pinning', () => {
    const assign = { pinnedContent: null, problem: live('live body', '7') };
    expect(pinnedOrLive(assign.pinnedContent, assign.problem, 'latex', 'latexCiphertext')).toBe(
      'live body'
    );
    expect(pinnedOrLive(assign.pinnedContent, assign.problem, 'answer', 'answerCiphertext')).toBe(
      '7'
    );
  });

  it('treats a pinned empty string as pinned, not as absent', () => {
    // A problem slotted with no answer key must stay keyless even if the live
    // row grows one later — otherwise a mid-round edit re-grades the round.
    const assign = {
      pinnedContent: { latex: 'body', answer: '' },
      problem: live('body', '42'),
    };
    expect(pinnedOrLive(assign.pinnedContent, assign.problem, 'answer', 'answerCiphertext')).toBe('');
  });

  it('reads the live ciphertext column when the row is encrypted', () => {
    const assign = {
      pinnedContent: null,
      problem: { latex: null, latexCiphertext: encryptValue('live cipher') },
    };
    expect(pinnedOrLive(assign.pinnedContent, assign.problem, 'latex', 'latexCiphertext')).toBe(
      'live cipher'
    );
  });
});
