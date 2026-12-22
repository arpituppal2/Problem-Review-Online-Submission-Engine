import { normalizeStatusRules } from './managementPolicy.js';
import { computeDisplayStatus, effectiveEndorsementCount } from './problemDisplayStatus.js';

/**
 * The problem's stage is *derived* from its feedback, not assigned by an
 * editor: `computeDisplayStatus` already encodes the rule, and every surface
 * (registry, feedback queue, exams, the client) reads through it. This module
 * does not add a second machine — it explains the existing one, so a surface
 * can say "what state is this in, who has it, and what would move it forward"
 * without re-deriving the rule in JSX.
 *
 * Vocabulary, in derivation order:
 *   Hall of Fame  official placement or published
 *   Archived      soft-deleted (author or director)
 *   Idea          no feedback at all
 *   Needs Review  at least one unresolved, non-endorsement report
 *   Resolved      reports exist and all are resolved, but nobody endorsed
 *   Endorsed      endorsement count >= threshold and nothing unresolved
 */
export const PROBLEM_STAGES = Object.freeze([
  'Idea',
  'Needs Review',
  'Resolved',
  'Endorsed',
  'Hall of Fame',
  'Archived',
]);

// Stages that need no further work from anyone.
export const SETTLED_STAGES = Object.freeze(['Endorsed', 'Hall of Fame', 'Archived']);

export const PROBLEM_ROLES = Object.freeze(['author', 'reviewer', 'director', 'viewer']);

export const PROBLEM_EVENTS = Object.freeze({
  LEAVE_FEEDBACK: 'feedback.leave',
  RESOLVE_FEEDBACK: 'feedback.resolve',
  ENDORSE: 'feedback.endorse',
  ARCHIVE: 'problem.archive',
  RESTORE: 'problem.restore',
  RECORD_PLACEMENT: 'problem.placement',
});

export function isValidStage(stage) {
  return PROBLEM_STAGES.includes(stage);
}

const plural = (n, one, many) => (n === 1 ? one : many);

const isResolvedReview = (feedback) =>
  Boolean(feedback?.resolved) || ['resolved', 'fixed'].includes(String(feedback?.resolutionStatus || '').toLowerCase());

const countFeedback = (problem) => {
  const feedbacks = Array.isArray(problem?.feedbacks) ? problem.feedbacks : [];
  const unresolved = feedbacks.filter((f) => f && !isResolvedReview(f) && !f.isEndorsement).length;
  const endorsements = effectiveEndorsementCount(problem, feedbacks);
  return { total: feedbacks.length, unresolved, endorsements };
};

/**
 * Everything a surface needs to render one problem's state honestly.
 *
 * @returns {{
 *   stage: string,
 *   counts: {feedback:number, unresolved:number, endorsements:number, endorsementThreshold:number, missingEndorsements:number},
 *   requirement: string|null,
 *   blockers: string[],
 *   transitions: Array<{id:string,label:string,kind:'derived'|'explicit',roles:string[],enabled:boolean,reason?:string}>
 * }}
 */
export function describeProblemState(problem, rulesInput = {}) {
  const rules = normalizeStatusRules(rulesInput);
  const stage = computeDisplayStatus(problem, rules);
  const { total, unresolved, endorsements } = countFeedback(problem);
  const threshold = rules.endorsementThreshold;
  const missingEndorsements = Math.max(0, threshold - endorsements);
  // `minimumReviews` is already part of the policy but the derivation ignores
  // it, so one endorsement on an unreviewed idea used to be enough. The
  // transition below honours it; the derivation is left untouched.
  const minReviews = Number.isFinite(Number(rules.minimumReviews)) ? Number(rules.minimumReviews) : 1;
  const hasEnoughReviews = total >= minReviews || Boolean(rules.allowZeroReviewsOverride);

  const blockers = [];
  if (unresolved > 0) {
    blockers.push(`${unresolved} unresolved ${plural(unresolved, 'report', 'reports')}`);
  }
  // One blocker at a time: an open report is the next action, so the missing
  // endorsement is only worth surfacing once nothing else is in the way.
  if (missingEndorsements > 0 && unresolved === 0 && stage !== 'Idea' && stage !== 'Archived') {
    blockers.push(`no endorsement yet (needs ${missingEndorsements})`);
  }

  let requirement;
  if (stage === 'Hall of Fame') {
    requirement = null;
  } else if (stage === 'Archived') {
    requirement = problem?.archiveReason ? `Archived: ${problem.archiveReason}` : 'Archived';
  } else if (unresolved > 0) {
    requirement = `Resolve ${unresolved} unresolved ${plural(unresolved, 'report', 'reports')}.`;
  } else if (stage === 'Idea' || total === 0) {
    requirement = 'Waiting for the first solver review.';
  } else if (missingEndorsements > 0) {
    requirement = `Needs ${missingEndorsements} more ${plural(missingEndorsements, 'endorsement', 'endorsements')} (threshold ${threshold}).`;
  } else if (stage === 'Endorsed') {
    requirement = 'Endorsed — ready for exam selection.';
  } else {
    requirement = 'All reports resolved.';
  }

  const locked = stage === 'Archived' || stage === 'Hall of Fame';

  const reviewReason = locked ? `This problem is ${stage.toLowerCase()}.` : undefined;

  let endorseReason;
  if (locked) endorseReason = `This problem is ${stage.toLowerCase()}.`;
  else if (unresolved > 0) endorseReason = 'Resolve the open reports first.';
  else if (missingEndorsements === 0) endorseReason = 'Endorsement threshold already met.';
  else if (!hasEnoughReviews)
    endorseReason = `Needs at least ${minReviews} ${plural(minReviews, 'review', 'reviews')} first.`;

  const transitions = [
    {
      id: PROBLEM_EVENTS.LEAVE_FEEDBACK,
      label: 'Review this problem',
      kind: 'derived',
      roles: ['reviewer', 'director'],
      enabled: !reviewReason,
      reason: reviewReason,
    },
    {
      id: PROBLEM_EVENTS.RESOLVE_FEEDBACK,
      label: 'Resolve reports',
      kind: 'derived',
      roles: ['author', 'director'],
      enabled: unresolved > 0,
      reason: unresolved > 0 ? undefined : 'No unresolved reports.',
    },
    {
      id: PROBLEM_EVENTS.ENDORSE,
      label: 'Endorse',
      kind: 'derived',
      roles: ['reviewer', 'director'],
      enabled: !endorseReason,
      reason: endorseReason,
    },
    {
      id: PROBLEM_EVENTS.ARCHIVE,
      label: 'Archive',
      kind: 'explicit',
      roles: ['author', 'director'],
      enabled: stage !== 'Archived',
      reason: stage === 'Archived' ? 'Already archived.' : undefined,
    },
    {
      id: PROBLEM_EVENTS.RESTORE,
      label: 'Restore',
      kind: 'explicit',
      roles: ['director'],
      enabled: stage === 'Archived',
      reason: stage === 'Archived' ? undefined : 'Only archived problems can be restored.',
    },
    {
      id: PROBLEM_EVENTS.RECORD_PLACEMENT,
      label: 'Record official placement',
      kind: 'explicit',
      roles: ['director'],
      enabled: stage !== 'Hall of Fame',
      reason: stage === 'Hall of Fame' ? 'Already in the Hall of Fame.' : undefined,
    },
  ];

  return {
    stage,
    counts: {
      feedback: total,
      unresolved,
      endorsements,
      endorsementThreshold: threshold,
      missingEndorsements,
    },
    requirement,
    blockers,
    transitions,
  };
}

/** Transitions a given role may actually perform right now. */
export function transitionsForRole(state, role = 'viewer') {
  if (!state || !Array.isArray(state.transitions)) return [];
  return state.transitions.filter((t) => t.enabled && t.roles.includes(role));
}

/** The role a user holds on one problem, most privileged first. */
export function resolveProblemRole({ problem, userId, isDirector = false, canReview = false }) {
  if (isDirector) return 'director';
  if (problem && String(problem.authorId) === String(userId)) return 'author';
  if (canReview) return 'reviewer';
  return 'viewer';
}
