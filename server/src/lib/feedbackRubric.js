/**
 * The four things a reviewer judges, and nothing else.
 *
 * A verdict is a rubric plus a sentence, not a star rating. Each row is one of
 * three states so a reviewer can say "this is fine" without inventing a score,
 * and so the author can see *which* dimension is the problem.
 */
export const RUBRIC_ROWS = [
  { key: 'correctness', label: 'Correctness', hint: 'Is the stated answer actually right?' },
  { key: 'clarity', label: 'Clarity', hint: 'Would a competent solver know what is being asked?' },
  { key: 'difficulty_fit', label: 'Difficulty fit', hint: 'Does the difficulty match its stated rating?' },
  { key: 'originality', label: 'Originality', hint: 'Is this distinct from known problems?' },
];

export const RUBRIC_VALUES = ['pass', 'concern', 'fail'];

export const RUBRIC_KEYS = RUBRIC_ROWS.map((row) => row.key);

export const RUBRIC_LABELS = {
  pass: 'Pass',
  concern: 'Concern',
  fail: 'Fail',
};

/**
 * Keep only known rows with known values; drop everything else. Returns null
 * when nothing survives so a caller can store "not judged" rather than an
 * object full of empty strings.
 */
export function normalizeRubric(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out = {};
  for (const key of RUBRIC_KEYS) {
    const value = input[key];
    if (RUBRIC_VALUES.includes(value)) out[key] = value;
  }
  return Object.keys(out).length ? out : null;
}

/** The rubric rows that block an endorsement, in reviewer-facing language. */
export function rubricConcerns(rubric) {
  if (!rubric || typeof rubric !== 'object') return [];
  return RUBRIC_ROWS.filter((row) => rubric[row.key] === 'concern' || rubric[row.key] === 'fail').map(
    (row) => row.label
  );
}
