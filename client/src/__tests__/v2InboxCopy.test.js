import { describe, expect, it } from 'vitest';
import {
  notificationActor,
  notificationKind,
  notificationTitle,
} from '../v2/notifications.js';

describe('Inbox notification copy', () => {
  it('names the person and the problem for an endorsement', () => {
    expect(
      notificationTitle({
        type: 'endorsement',
        actorName: 'Alice Chen',
        problem: { displayId: 'CP-0001' },
        title: 'Endorsement received',
      }),
    ).toBe('Alice Chen endorsed CP-0001');
  });

  it('says who mentioned you', () => {
    expect(
      notificationTitle({ type: 'discussion_mention', actorName: 'Chloe Park', title: 'New discussion reply' }),
    ).toBe('Chloe Park mentioned you');
  });

  it('names the problem and the exam for a placement', () => {
    expect(
      notificationTitle({
        type: 'official_placement',
        problem: { displayId: 'JL-0001' },
        examName: 'Demo 2026 — Review Run',
        title: 'Placed on exam',
      }),
    ).toBe('JL-0001 was placed in Demo 2026 — Review Run');
  });

  it('names the discussion thread for a reply', () => {
    expect(
      notificationTitle({
        type: 'discussion_reply',
        actorName: 'Ben Okafor',
        discussionTitle: 'Difficulty curve for Round 2',
        title: 'New discussion reply',
      }),
    ).toBe('Ben Okafor replied in “Difficulty curve for Round 2”');
  });

  it('keeps a writer title that already names the thing', () => {
    expect(
      notificationTitle({ type: 'problem_endorsed', title: 'Your problem AU-0012 was endorsed' }),
    ).toBe('Your problem AU-0012 was endorsed');
  });

  it('never prints an internal id as a problem code', () => {
    expect(
      notificationTitle({ type: 'official_placement', problemId: 'p-9f2c-uuid', title: 'Placed on exam' }),
    ).toBe('Placed on exam');
  });

  it('treats only a real person as a sender', () => {
    expect(notificationActor({ title: 'Placed on exam' })).toBe('');
    expect(notificationActor({ actor: { name: ' Alice Chen ' } })).toBe('Alice Chen');
  });

  it('reads the sender back from a sentence an older writer produced', () => {
    expect(
      notificationActor({ title: 'Endorsement received', message: 'Alice Chen endorsed CP-0001. It is ready.' }),
    ).toBe('Alice Chen');
    expect(notificationActor({ title: 'Placed on exam', message: 'Item JL-0001 was placed in Review Run.' })).toBe('');
  });

  it('names the exam and the thread from the sentence when fields are missing', () => {
    expect(
      notificationTitle({
        type: 'official_placement',
        title: 'Placed on exam',
        message: 'Item JL-0001 was placed in Demo 2026 — Review Run.',
      }),
    ).toBe('JL-0001 was placed in Demo 2026 — Review Run');

    expect(
      notificationTitle({
        type: 'exam_ready',
        title: 'Readiness Review is drafted',
        message: 'Demo 2026 — Readiness Review has three placed items waiting on review.',
      }),
    ).toBe('Demo 2026 — Readiness Review is drafted');

    expect(
      notificationTitle({
        type: 'discussion_reply',
        title: 'New discussion reply',
        message: 'Ben Okafor replied in “Difficulty curve for Round 2”.',
      }),
    ).toBe('Ben Okafor replied in “Difficulty curve for Round 2”');
  });

  it('gives each kind its own glyph', () => {
    expect(notificationKind({ type: 'stale_review_prompt' }).key).toBe('review-needed');
    expect(notificationKind({ type: 'endorsement' }).key).toBe('endorse');
    expect(notificationKind({ type: 'discussion_mention' }).key).toBe('mention');
    expect(notificationKind({ type: 'official_placement' }).key).toBe('placement');
    expect(notificationKind({ type: 'stale_review_prompt' }).Icon).not.toBe(
      notificationKind({ type: 'endorsement' }).Icon,
    );
    expect(notificationKind({ type: 'feedback_received' }).Icon).not.toBe(
      notificationKind({ type: 'discussion_reply' }).Icon,
    );
  });
});
