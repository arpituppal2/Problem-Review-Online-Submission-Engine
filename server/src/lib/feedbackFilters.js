/**
 * Review-page preference filters.
 *
 * The Review page's preferences panel sends its include/exclude tag lists and
 * difficulty range as query params (see client/src/pages/GiveFeedback.jsx).
 * Parsing and matching live here so the real route
 * (server/src/routes/feedback.js `GET /feedback/next`) and the demo's
 * in-memory queue (server/src/routes/demo.js `applyFeedbackFilters`) cannot
 * drift apart.
 *
 * Semantics, in precedence order:
 *   • excludeTopics — work carrying ANY of these tags is never drawn.
 *   • includeTopics — when non-empty, work must carry at least one; empty
 *     means "every tag", which is the default and therefore no filter.
 *   • diffMin/diffMax — inclusive bounds on the 1–10 quality field.
 * A problem with no tags at all passes an empty include list but fails a
 * non-empty one.
 */

const splitList = (value) => {
  if (Array.isArray(value)) {
    return value.map((entry) => String(entry).trim()).filter(Boolean);
  }
  return String(value || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
};

const toBound = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
};

/** Normalizes the raw query params into a preference object. */
export const parseReviewPreferences = ({
  topics,
  excludeTopics,
  diffMin,
  diffMax,
} = {}) => ({
  includeTopics: splitList(topics),
  excludeTopics: splitList(excludeTopics),
  diffMin: toBound(diffMin),
  diffMax: toBound(diffMax),
});

/** True when the problem satisfies every active review preference. */
export const matchesReviewPreferences = (problem, preferences = {}) => {
  if (!problem) return false;
  const norm = (s) => String(s || '').trim().toLowerCase();
  const topics = (Array.isArray(problem.topics) ? problem.topics : []).map(norm).filter(Boolean);
  const includeTopics = (preferences.includeTopics || []).map(norm).filter(Boolean);
  const excludeTopics = (preferences.excludeTopics || []).map(norm).filter(Boolean);

  if (excludeTopics.length > 0 && topics.some((topic) => excludeTopics.includes(topic))) {
    return false;
  }
  if (includeTopics.length > 0 && !topics.some((topic) => includeTopics.includes(topic))) {
    return false;
  }

  const rawDiff = problem.difficulty ?? problem.quality;
  if (rawDiff !== null && rawDiff !== undefined && String(rawDiff).trim() !== '') {
    const difficulty = Number(rawDiff);
    if (Number.isFinite(difficulty)) {
      if (preferences.diffMin != null && difficulty < preferences.diffMin) return false;
      if (preferences.diffMax != null && difficulty > preferences.diffMax) return false;
    }
  }
  return true;
};

/** Convenience for routes: parse the query and match in one call. */
export const matchesReviewQuery = (problem, query = {}) =>
  matchesReviewPreferences(problem, parseReviewPreferences(query));
