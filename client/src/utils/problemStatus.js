import { DEFAULT_LEADERBOARD_POINTS, normalizeStatusRules } from './managementPolicy';

/**
 * Canonical problem classification (if / else priority).
 *
 * @returns {'Hall of Fame'|'Idea'|'Needs Review'|'Endorsed'|'Resolved'|'Archived'}
 */
const isResolvedReview = (feedback) =>
  Boolean(feedback?.resolved) || ['resolved', 'fixed'].includes(String(feedback?.resolutionStatus || '').toLowerCase());

export function getProblemStatus(problem, feedbacks, rulesInput = {}) {
  const rules = normalizeStatusRules(rulesInput);
  const isHallOfFame =
    problem?.stage === 'Hall of Fame' ||
    problem?.stage === 'Published' ||
    problem?.archiveStatus === 'Hall of Fame' ||
    problem?.archiveStatus === 'Officially used' ||
    problem?.archiveStatus === 'Published' ||
    (Array.isArray(problem?.officialPlacements) && problem.officialPlacements.length > 0);
  if (isHallOfFame) return 'Hall of Fame';
  if (
    problem?.stage === 'Archived' ||
    problem?.archiveStatus === 'Archived' ||
    problem?.archiveStatus === 'Retired'
  )
    return 'Archived';
  const fbs = feedbacks || problem?.feedbacks || [];
  if (fbs.length === 0) return 'Idea';
  const unresolvedReviews = fbs.filter((fb) => !fb.isEndorsement && !isResolvedReview(fb)).length;
  const feedbackEndorsements = fbs.filter((fb) => fb.isEndorsement).length;
  const endorsementCount = Math.max(Number(problem?.endorsements) || 0, feedbackEndorsements);
  if (rules.unresolvedFeedbackBlocksEndorsement && unresolvedReviews > 0) return 'Needs Review';
  const requiredEndorsements = rules.requireEndorsements === false ? 0 : rules.endorsementThreshold;
  if (endorsementCount >= requiredEndorsements) return 'Endorsed';
  if (unresolvedReviews > 0) return 'Needs Review';
  if (endorsementCount > 0) return rules.belowEndorsementThresholdStatus;
  if (rules.resolvedStatusRequiresReview && fbs.some((fb) => !fb.isEndorsement)) return 'Resolved';
  return 'Idea';
}

/**
 * Maps each status to the CSS classes defined in index.css.
 *
 * Base:     .status-badge          (shared geometry — padding, radius, font)
 * Modifier: .status-<slug>         (color pair from CSS variables, light + dark)
 *
 * Usage:
 *   <span className={STATUS_BADGE_CLASS[status]}>Needs Review</span>
 */
export const STATUS_BADGE_CLASS = {
  'Hall of Fame': 'status-badge status-hall-of-fame',
  'Needs Review': 'status-badge status-needs-review',
  Endorsed: 'status-badge status-endorsed',
  Resolved: 'status-badge status-resolved',
  Idea: 'status-badge status-idea',
  Archived: 'status-badge status-archived',
};

export const STATUS_DISPLAY_LABEL = {
  'Hall of Fame': 'Published',
  Archived: 'Archived',
  Idea: 'Idea',
  'Needs Review': 'Needs Review',
  Endorsed: 'Endorsed',
  Resolved: 'Resolved',
};

export const getProblemStatusLabel = (status) => STATUS_DISPLAY_LABEL[status] || status || 'Idea';

export const STATUS_POINTS = {
  'Hall of Fame': DEFAULT_LEADERBOARD_POINTS.hallOfFame,
  Idea: DEFAULT_LEADERBOARD_POINTS.idea,
  'Needs Review': DEFAULT_LEADERBOARD_POINTS.needsReview,
  Endorsed: DEFAULT_LEADERBOARD_POINTS.endorsed,
  Resolved: DEFAULT_LEADERBOARD_POINTS.resolved,
};
