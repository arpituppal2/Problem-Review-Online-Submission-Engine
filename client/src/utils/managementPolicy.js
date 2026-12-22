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

export const DEFAULT_TIER_RULES = {
  enabled: false,
  minPoints: 0,
  minEndorsedProblems: 0,
  minProblemsWritten: 0,
};

export const DEFAULT_SEASON = {
  start: null,
  end: null,
};

export const DEFAULT_MANAGEMENT_POLICY = {
  leaderboardPoints: DEFAULT_LEADERBOARD_POINTS,
  statusRules: DEFAULT_STATUS_RULES,
  tierRules: DEFAULT_TIER_RULES,
  season: DEFAULT_SEASON,
};

const pointKeys = Object.keys(DEFAULT_LEADERBOARD_POINTS);

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const cleanPoint = (value, fallback) => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.round(clamp(numeric, -100, 100) * 100) / 100;
};

export const normalizeLeaderboardPoints = (input = {}) => {
  const source = input && typeof input === 'object' ? input : {};
  return Object.fromEntries(
    pointKeys.map((key) => [key, cleanPoint(source[key], DEFAULT_LEADERBOARD_POINTS[key])])
  );
};

export const normalizeStatusRules = (input = {}) => {
  const source = input && typeof input === 'object' ? input : {};
  const threshold = Number.parseInt(source.endorsementThreshold, 10);
  const allowZero =
    source.allowZeroReviewsOverride === undefined
      ? DEFAULT_STATUS_RULES.allowZeroReviewsOverride
      : !!source.allowZeroReviewsOverride;
  const rawMin = Number.parseInt(
    source.minimumReviews !== undefined ? source.minimumReviews : source.minReviewsRequired,
    10
  );
  const rawMinReviews = Number.isFinite(rawMin) ? clamp(rawMin, 0, 20) : DEFAULT_STATUS_RULES.minimumReviews;
  return {
    endorsementThreshold: Number.isFinite(threshold)
      ? clamp(threshold, 1, 20)
      : DEFAULT_STATUS_RULES.endorsementThreshold,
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
    belowEndorsementThresholdStatus: ['Idea', 'Resolved'].includes(source.belowEndorsementThresholdStatus)
      ? source.belowEndorsementThresholdStatus
      : DEFAULT_STATUS_RULES.belowEndorsementThresholdStatus,
    minimumReviews: rawMinReviews === 0 && !allowZero ? 1 : rawMinReviews,
    allowZeroReviewsOverride: allowZero,
  };
};

const cleanTierNumber = (value, fallback, min, max, integer) => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  const clamped = clamp(numeric, min, max);
  return integer ? Math.floor(clamped) : Math.round(clamped * 100) / 100;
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

export const formatSignedPoints = (value) => {
  const numeric = Number(value) || 0;
  return numeric > 0 ? `+${numeric}` : `${numeric}`;
};
