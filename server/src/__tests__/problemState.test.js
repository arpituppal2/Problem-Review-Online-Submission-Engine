import { describe, it, expect } from 'vitest';
import {
  PROBLEM_STAGES,
  PROBLEM_EVENTS,
  describeProblemState,
  transitionsForRole,
  resolveProblemRole,
  isValidStage,
} from '../lib/problemState.js';

const problem = (overrides = {}) => ({
  id: 'p1',
  authorId: 'u1',
  stage: 'Idea',
  endorsements: 0,
  archiveStatus: 'Active',
  archiveReason: null,
  feedbacks: [],
  officialPlacements: [],
  ...overrides,
});

const report = (resolved = false) => ({ resolved, isEndorsement: false });
const endorsement = (resolved = true) => ({ resolved, isEndorsement: true });

const FIXTURES = {
  Idea: problem(),
  'Needs Review': problem({ feedbacks: [report()] }),
  Resolved: problem({ feedbacks: [report(true)] }),
  Endorsed: problem({ feedbacks: [endorsement()], endorsements: 1 }),
  'Hall of Fame': problem({ stage: 'Hall of Fame', officialPlacements: [{ id: 'op1' }] }),
  Archived: problem({ stage: 'Archived', archiveStatus: 'Archived' }),
};

const allowedFor = (state, role) => transitionsForRole(state, role).map((t) => t.id);

describe('problemState — derivation', () => {
  it.each(Object.entries(FIXTURES))('derives %s from its feedback', (expected, fixture) => {
    expect(describeProblemState(fixture).stage).toBe(expected);
  });

  it('never produces a stage outside the vocabulary', () => {
    expect(PROBLEM_STAGES).toHaveLength(6);
    for (const stage of PROBLEM_STAGES) expect(isValidStage(stage)).toBe(true);
    expect(isValidStage('Ready')).toBe(false);
    expect(isValidStage(undefined)).toBe(false);
  });

  it('reports counts a surface can render without re-deriving', () => {
    const state = describeProblemState(
      problem({ feedbacks: [report(), report(true), endorsement()], endorsements: 1 })
    );
    expect(state.counts).toEqual({
      feedback: 3,
      unresolved: 1,
      endorsements: 1,
      endorsementThreshold: 1,
      missingEndorsements: 0,
    });
    expect(state.blockers).toEqual(['1 unresolved report']);
    expect(state.requirement).toBe('Resolve 1 unresolved report.');
  });

  it('marks a resolved needs-work report plus one endorsement as Endorsed', () => {
    const state = describeProblemState(
      problem({
        endorsements: 1,
        feedbacks: [{ ...report(false), resolutionStatus: 'fixed' }, endorsement()],
      })
    );

    expect(state.stage).toBe('Endorsed');
  });

  it('honours a raised endorsement threshold', () => {
    const state = describeProblemState(problem({ feedbacks: [endorsement()], endorsements: 1 }), {
      endorsementThreshold: 2,
    });
    expect(state.stage).toBe('Resolved');
    expect(state.counts.missingEndorsements).toBe(1);
    expect(state.requirement).toBe('Needs 1 more endorsement (threshold 2).');
  });

  it('does not let an old endorsement keep edited content Endorsed', () => {
    const state = describeProblemState(
      problem({
        stage: 'Needs Review',
        endorsements: 0,
        feedbacks: [{ ...endorsement(), revisionId: 'revision-old' }],
      })
    );

    expect(state.stage).toBe('Needs Review');
    expect(state.counts.endorsements).toBe(0);
    expect(state.requirement).toBe('Needs 1 more endorsement (threshold 1).');
  });

  it('lets a fresh endorsement move the edited problem back to Endorsed', () => {
    const state = describeProblemState(
      problem({
        stage: 'Needs Review',
        endorsements: 1,
        feedbacks: [
          { ...endorsement(), revisionId: 'revision-old' },
          { ...endorsement(), revisionId: 'revision-new' },
        ],
      })
    );

    expect(state.stage).toBe('Endorsed');
    expect(state.counts.endorsements).toBe(1);
  });

  it('still reads legacy delivered endorsements when the counter is empty', () => {
    const state = describeProblemState(
      problem({ stage: 'Endorsed', endorsements: 0, feedbacks: [endorsement()] })
    );

    expect(state.stage).toBe('Endorsed');
    expect(state.counts.endorsements).toBe(1);
  });

  it('surfaces the archive reason', () => {
    const state = describeProblemState(
      problem({ stage: 'Archived', archiveStatus: 'Archived', archiveReason: 'Duplicate of AU-0012' })
    );
    expect(state.requirement).toBe('Archived: Duplicate of AU-0012');
  });
});

describe('problemState — role matrix', () => {
  const matrix = {
    Idea: {
      author: [PROBLEM_EVENTS.ARCHIVE],
      reviewer: [PROBLEM_EVENTS.LEAVE_FEEDBACK],
      director: [
        PROBLEM_EVENTS.LEAVE_FEEDBACK,
        PROBLEM_EVENTS.ARCHIVE,
        PROBLEM_EVENTS.RECORD_PLACEMENT,
      ],
      viewer: [],
    },
    'Needs Review': {
      author: [PROBLEM_EVENTS.RESOLVE_FEEDBACK, PROBLEM_EVENTS.ARCHIVE],
      reviewer: [PROBLEM_EVENTS.LEAVE_FEEDBACK],
      director: [
        PROBLEM_EVENTS.LEAVE_FEEDBACK,
        PROBLEM_EVENTS.RESOLVE_FEEDBACK,
        PROBLEM_EVENTS.ARCHIVE,
        PROBLEM_EVENTS.RECORD_PLACEMENT,
      ],
      viewer: [],
    },
    Resolved: {
      author: [PROBLEM_EVENTS.ARCHIVE],
      reviewer: [PROBLEM_EVENTS.LEAVE_FEEDBACK, PROBLEM_EVENTS.ENDORSE],
      director: [
        PROBLEM_EVENTS.LEAVE_FEEDBACK,
        PROBLEM_EVENTS.ENDORSE,
        PROBLEM_EVENTS.ARCHIVE,
        PROBLEM_EVENTS.RECORD_PLACEMENT,
      ],
      viewer: [],
    },
    Endorsed: {
      author: [PROBLEM_EVENTS.ARCHIVE],
      reviewer: [PROBLEM_EVENTS.LEAVE_FEEDBACK],
      director: [
        PROBLEM_EVENTS.LEAVE_FEEDBACK,
        PROBLEM_EVENTS.ARCHIVE,
        PROBLEM_EVENTS.RECORD_PLACEMENT,
      ],
      viewer: [],
    },
    'Hall of Fame': {
      author: [PROBLEM_EVENTS.ARCHIVE],
      reviewer: [],
      director: [PROBLEM_EVENTS.ARCHIVE],
      viewer: [],
    },
    Archived: {
      author: [],
      reviewer: [],
      director: [PROBLEM_EVENTS.RESTORE, PROBLEM_EVENTS.RECORD_PLACEMENT],
      viewer: [],
    },
  };

  for (const [stage, roles] of Object.entries(matrix)) {
    for (const [role, expected] of Object.entries(roles)) {
      it(`${stage} × ${role}`, () => {
        const state = describeProblemState(FIXTURES[stage]);
        expect(allowedFor(state, role)).toEqual(expected);
      });
    }
  }

  it('refuses an endorsement before any review has happened', () => {
    const state = describeProblemState(problem());
    const endorse = state.transitions.find((t) => t.id === PROBLEM_EVENTS.ENDORSE);
    expect(endorse.enabled).toBe(false);
    expect(endorse.reason).toBe('Needs at least 1 review first.');
  });

  it('explains why an endorsement is unavailable while reports are open', () => {
    const state = describeProblemState(problem({ feedbacks: [report()] }));
    const endorse = state.transitions.find((t) => t.id === PROBLEM_EVENTS.ENDORSE);
    expect(endorse.enabled).toBe(false);
    expect(endorse.reason).toBe('Resolve the open reports first.');
  });

  it('resolves the caller role, most privileged first', () => {
    const p = problem({ authorId: 'author-1' });
    expect(resolveProblemRole({ problem: p, userId: 'author-1' })).toBe('author');
    expect(resolveProblemRole({ problem: p, userId: 'author-1', isDirector: true })).toBe('director');
    expect(resolveProblemRole({ problem: p, userId: 'other', canReview: true })).toBe('reviewer');
    expect(resolveProblemRole({ problem: p, userId: 'other' })).toBe('viewer');
  });
});

describe('problemState — invariants under arbitrary feedback', () => {
  it('stays inside the vocabulary and always explains itself', () => {
    const combos = [
      [],
      [report()],
      [report(true)],
      [endorsement()],
      [report(), endorsement()],
      [report(true), report(true)],
      [report(), report(), endorsement(), endorsement()],
    ];
    for (const feedbacks of combos) {
      for (const endorsements of [0, 1, 3]) {
        for (const threshold of [1, 2, 5]) {
          const state = describeProblemState(problem({ feedbacks, endorsements }), {
            endorsementThreshold: threshold,
          });
          expect(PROBLEM_STAGES).toContain(state.stage);
          expect(typeof state.requirement === 'string' || state.requirement === null).toBe(true);
          for (const t of state.transitions) {
            expect(typeof t.enabled).toBe('boolean');
            expect(t.roles.length).toBeGreaterThan(0);
            if (!t.enabled) expect(typeof t.reason).toBe('string');
          }
        }
      }
    }
  });
});
