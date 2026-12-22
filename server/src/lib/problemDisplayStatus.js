import { normalizeStatusRules } from './managementPolicy.js';

/**
 * One Scout/lookup predicate for a problem that is out of active work. The live
 * archive route defaults to `Retired`, exam archives use `Published` or
 * `Officially used`, and older rows use `Archived`, so checking one literal is
 * not enough. A non-Active archiveStatus or an archived/hall-of-fame stage
 * counts; active work is archiveStatus Active with a working stage.
 */
export const ARCHIVED_PROBLEM_STAGES = Object.freeze(['Archived', 'Published', 'Hall of Fame']);
export const PUBLISHED_PROBLEM_STAGES = Object.freeze(['Published', 'Hall of Fame']);
export const PUBLISHED_ARCHIVE_STATUSES = Object.freeze(['Published', 'Officially used', 'Hall of Fame']);

/** True for Published/Hall of Fame rows that live in inventory, not the archive. */
export function isPublishedProblem(problem) {
  if (!problem) return false;
  const stage = String(problem.stage || '');
  if (stage === 'Archived') return false;
  return (
    PUBLISHED_PROBLEM_STAGES.includes(stage) ||
    PUBLISHED_ARCHIVE_STATUSES.includes(String(problem.archiveStatus || ''))
  );
}

export function isArchivedProblem(problem) {
  if (!problem) return false;
  const status = String(problem.archiveStatus || 'Active');
  const stage = String(problem.stage || '');
  if (status !== 'Active') return true;
  return ARCHIVED_PROBLEM_STAGES.includes(stage);
}

/* Content edits reset `Problem.endorsements` because the old endorsement was
   written against the old question. The Feedback rows stay for history, so
   counting them directly would keep the edited problem looking Endorsed. An
   Endorsed row with no counter is the legacy shape (endorsed before the count
   existed), and still needs its delivered endorsements to render correctly. */
export function effectiveEndorsementCount(problem, feedbacks = problem?.feedbacks || []) {
  const delivered = feedbacks.filter((feedback) => feedback?.isEndorsement).length;
  const stored = Number(problem?.endorsements);
  const counted = Number.isFinite(stored) ? stored : delivered;
  return Math.max(counted, problem?.stage === 'Endorsed' ? delivered : 0);
}

/**
 * Canonical display stage (matches client getProblemStatus).
 * Order: Hall of Fame -> Archived -> Idea -> Needs Review -> Endorsed -> Resolved
 */
const isResolvedReview = (feedback) =>
  Boolean(feedback?.resolved) || ['resolved', 'fixed'].includes(String(feedback?.resolutionStatus || '').toLowerCase());

export function computeDisplayStatus(problem, rulesInput = {}) {
  if (!problem) return 'Archived';
  const rules = normalizeStatusRules(rulesInput);
  const isHallOfFame =
    problem.stage === 'Hall of Fame' ||
    problem.stage === 'Published' ||
    problem.archiveStatus === 'Hall of Fame' ||
    problem.archiveStatus === 'Officially used' ||
    problem.archiveStatus === 'Published' ||
    (Array.isArray(problem.officialPlacements) && problem.officialPlacements.length > 0);
  if (isHallOfFame) return 'Hall of Fame';
  if (
    !problem ||
    problem.stage === 'Archived' ||
    problem.archiveStatus === 'Archived' ||
    problem.archiveStatus === 'Retired'
  )
    return 'Archived';
  const fbs = problem.feedbacks || [];
  if (fbs.length === 0) return 'Idea';
  const unresolvedReviews = fbs.filter((f) => !isResolvedReview(f) && !f.isEndorsement).length;
  const feedbackEndorsements = fbs.filter((f) => f.isEndorsement).length;
  const endorsementCount = effectiveEndorsementCount(problem, fbs);
  if (rules.unresolvedFeedbackBlocksEndorsement && unresolvedReviews > 0) return 'Needs Review';
  const requiredEndorsements = rules.requireEndorsements === false ? 0 : rules.endorsementThreshold;
  if (endorsementCount >= requiredEndorsements) return 'Endorsed';
  if (unresolvedReviews > 0) return 'Needs Review';
  if (endorsementCount > 0) return rules.belowEndorsementThresholdStatus;
  // A counter of zero with old endorsement rows is a content edit, not a new
  // review. Keep the explicit re-review stage instead of falling through to
  // Resolved/Idea just because the endorsement is still in the activity log.
  if (feedbackEndorsements > 0 && problem.stage === 'Needs Review') return 'Needs Review';
  if (rules.resolvedStatusRequiresReview && fbs.some((f) => !f.isEndorsement)) return 'Resolved';
  return 'Idea';
}
