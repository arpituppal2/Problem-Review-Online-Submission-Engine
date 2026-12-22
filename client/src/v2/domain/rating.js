/** Rating display — never deltas. */

export const RATING_FLOOR = 800;
export const RATING_CEILING = 2800;

const onScale = (value) =>
  Math.max(RATING_FLOOR, Math.min(RATING_CEILING, Math.round(Number(value))));

/**
 * A member's rating for every surface that shows one.
 *
 * The session payload carries solverElo and authorElo; combinedElo is
 * derived, not a column, so /auth/me never sends it. Reading it directly
 * made the account footer print "0 ELO" while the profile showed 1,518 for
 * the same account. Footer and profile now share this rule.
 */
export function combinedRatingOf(person) {
  if (!person) return null;
  const direct = Number(person.combinedElo);
  if (Number.isFinite(direct) && direct > 0) return onScale(direct);
  const solver = Number(person.solverElo);
  const author = Number(person.authorElo);
  const hasSolver = Number.isFinite(solver) && solver > 0;
  const hasAuthor = Number.isFinite(author) && author > 0;
  if (hasSolver && hasAuthor) return onScale((solver + author) / 2);
  if (hasSolver) return onScale(solver);
  if (hasAuthor) return onScale(author);
  return null;
}

export function formatRating(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '—';
  return Math.round(v).toLocaleString('en-US');
}

/** Tier word only — no color (plan §5.2 / §8.3). Mirrors client/src/utils/eloTiers.js bands. */
export function tierLabel(rating) {
  const r = Number(rating);
  if (!Number.isFinite(r)) return '';
  if (r < 1400) return 'Apprentice';
  if (r < 1600) return 'Specialist';
  if (r < 1900) return 'Expert';
  if (r < 2200) return 'Candidate Master';
  if (r < 2400) return 'Master';
  return 'Grandmaster';
}

export function formatRatingWithTier(rating) {
  const tier = tierLabel(rating);
  const num = formatRating(rating);
  return tier ? `${num} · ${tier}` : num;
}

/** Reject delta-looking strings for gates/tests. */
export function looksLikeRatingDelta(s) {
  return /(?:^|[\s(])[+-]\d+(?:\.\d+)?%?(?:$|[\s)])/.test(String(s));
}
