export const DEFAULT_LEADERBOARD_POINTS = {
  hallOfFame: 6,
  endorsed: 5,
  resolved: 3,
  idea: 2,
  needsReview: -2,
  reviewGiven: 0.5,
};

export const DEFAULT_STATUS_RULES = {
  endorsementThreshold: 1,
  requireEndorsements: true,
  unresolvedFeedbackBlocksEndorsement: true,
  resolvedStatusRequiresReview: true,
  belowEndorsementThresholdStatus: 'Resolved',
  minimumReviews: 1,
  allowZeroReviewsOverride: false,
};

// Leaderboard seasons: an optional date window. The board defaults to
// all-time; when both dates are set the UI offers a Current season toggle
// scored only on work inside the window. Nulls = no season configured.
export const DEFAULT_SEASON = {
  start: null,
  end: null,
};
// Newcomer tiers: approved members start as Newbie (dashboard + write only)
// and auto-convert to Contributor once they clear every configured bar.
// Disabled by default so existing workspaces see zero behavior change.
export const DEFAULT_TIER_RULES = {  enabled: false,
  minPoints: 0,
  minEndorsedProblems: 0,
  minProblemsWritten: 0,
};

export const DEFAULT_MANAGEMENT_POLICY = {
  leaderboardPoints: DEFAULT_LEADERBOARD_POINTS,
  statusRules: DEFAULT_STATUS_RULES,
  tierRules: DEFAULT_TIER_RULES,
  season: DEFAULT_SEASON,
};

const POINT_MIN = -100;
const POINT_MAX = 100;
const ENDORSEMENT_THRESHOLD_MIN = 1;
const ENDORSEMENT_THRESHOLD_MAX = 20;
const BELOW_THRESHOLD_STATUSES = ['Idea', 'Resolved'];

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const cleanPoint = (value, fallback) => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.round(clamp(numeric, POINT_MIN, POINT_MAX) * 100) / 100;
};

const cleanInteger = (value, fallback, min, max) => {
  const numeric = Number.parseInt(value, 10);
  if (!Number.isFinite(numeric)) return fallback;
  return clamp(numeric, min, max);
};

const cleanTierNumber = (value, fallback, min, max, integer) => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  const clamped = clamp(numeric, min, max);
  return integer ? Math.floor(clamped) : Math.round(clamped * 100) / 100;
};

export const normalizeLeaderboardPoints = (input = {}) => {
  const source = input && typeof input === 'object' ? input : {};
  return Object.fromEntries(
    Object.entries(DEFAULT_LEADERBOARD_POINTS).map(([key, fallback]) => [
      key,
      cleanPoint(source[key], fallback),
    ])
  );
};

export const normalizeStatusRules = (input = {}) => {
  const source = input && typeof input === 'object' ? input : {};
  const allowZero =
    source.allowZeroReviewsOverride === undefined
      ? DEFAULT_STATUS_RULES.allowZeroReviewsOverride
      : !!source.allowZeroReviewsOverride;
  const rawMinReviews = cleanInteger(
    source.minimumReviews !== undefined ? source.minimumReviews : source.minReviewsRequired,
    DEFAULT_STATUS_RULES.minimumReviews,
    0,
    20
  );
  return {
    endorsementThreshold: cleanInteger(
      source.endorsementThreshold,
      DEFAULT_STATUS_RULES.endorsementThreshold,
      ENDORSEMENT_THRESHOLD_MIN,
      ENDORSEMENT_THRESHOLD_MAX
    ),
    requireEndorsements:
      source.requireEndorsements === undefined
        ? DEFAULT_STATUS_RULES.requireEndorsements
        : !!source.requireEndorsements,
    unresolvedFeedbackBlocksEndorsement:
      source.unresolvedFeedbackBlocksEndorsement === undefined
        ? DEFAULT_STATUS_RULES.unresolvedFeedbackBlocksEndorsement
        : !!source.unresolvedFeedbackBlocksEndorsement,
    resolvedStatusRequiresReview:
      source.resolvedStatusRequiresReview === undefined
        ? DEFAULT_STATUS_RULES.resolvedStatusRequiresReview
        : !!source.resolvedStatusRequiresReview,
    belowEndorsementThresholdStatus: BELOW_THRESHOLD_STATUSES.includes(source.belowEndorsementThresholdStatus)
      ? source.belowEndorsementThresholdStatus
      : DEFAULT_STATUS_RULES.belowEndorsementThresholdStatus,
    minimumReviews: rawMinReviews === 0 && !allowZero ? 1 : rawMinReviews,
    allowZeroReviewsOverride: allowZero,
  };
};

export const normalizeTierRules = (input = {}) => {
  const source = input && typeof input === 'object' ? input : {};
  return {
    enabled: source.enabled === undefined ? DEFAULT_TIER_RULES.enabled : !!source.enabled,
    minPoints: cleanTierNumber(source.minPoints, DEFAULT_TIER_RULES.minPoints, 0, 100000, false),
    minEndorsedProblems: cleanTierNumber(
      source.minEndorsedProblems,
      DEFAULT_TIER_RULES.minEndorsedProblems,
      0,
      10000,
      true
    ),
    minProblemsWritten: cleanTierNumber(
      source.minProblemsWritten,
      DEFAULT_TIER_RULES.minProblemsWritten,
      0,
      10000,
      true
    ),
  };
};
export const normalizeSeason = (input = {}) => {
  const source = input && typeof input === 'object' ? input : {};
  const cleanDate = (value) => {
    if (value === null || value === undefined || value === '') return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  };
  const start = cleanDate(source.start);
  let end = cleanDate(source.end);
  // An end before the start is a typo, not a season — drop it.
  if (start && end && end < start) end = null;
  return { start, end };
};

export const normalizeManagementPolicy = (input = {}) => {
  const source =
    input?.leaderboardPoints || input?.statusRules || input?.tierRules || input?.season
      ? input
      : input?.managementPolicy || {};
  return {
    leaderboardPoints: normalizeLeaderboardPoints(source.leaderboardPoints),
    statusRules: normalizeStatusRules(source.statusRules),
    tierRules: normalizeTierRules(source.tierRules),
    season: normalizeSeason(source.season),
  };
};

export const getOrganizationManagementPolicy = (organization) => {
  const settings = organization?.settings || {};
  const policy = normalizeManagementPolicy(settings.managementPolicy || {});
  const statusRules = { ...policy.statusRules };
  if (settings.requireEndorsements !== undefined) {
    statusRules.requireEndorsements = settings.requireEndorsements !== false;
  }
  if (settings.unresolvedBlocksReady !== undefined) {
    statusRules.unresolvedFeedbackBlocksEndorsement = settings.unresolvedBlocksReady !== false;
  }
  return { ...policy, statusRules: normalizeStatusRules(statusRules) };
};

export const snapshotManagementPolicy = (policy) => normalizeManagementPolicy(policy);

export const serializeManagementPolicy = (settings = {}) => {
  const stored = settings?.managementPolicy || {};
  return {
    ...normalizeManagementPolicy(stored),
    updatedAt: stored.updatedAt || null,
    updatedBy: stored.updatedBy || null,
  };
};

export const normalizeManagementHistory = (history = []) =>
  (Array.isArray(history) ? history : [])
    .filter((entry) => entry && entry.id && entry.policy)
    .map((entry) => ({
      id: String(entry.id),
      savedAt: entry.savedAt || null,
      savedBy: entry.savedBy || null,
      policy: normalizeManagementPolicy(entry.policy),
    }))
    .slice(0, 12);

export const pointsForStatus = (status, policy = DEFAULT_MANAGEMENT_POLICY) => {
  const points = normalizeManagementPolicy(policy).leaderboardPoints;
  if (status === 'Hall of Fame') return points.hallOfFame;
  if (status === 'Endorsed') return points.endorsed;
  if (status === 'Resolved') return points.resolved;
  if (status === 'Needs Review') return points.needsReview;
  if (status === 'Idea') return points.idea;
  return 0;
};
