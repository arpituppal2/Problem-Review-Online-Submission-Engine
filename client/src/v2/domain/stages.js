/** UI stages ↔ V1 stored / display status. */

export const UI_STAGES = [
  'Draft',
  'In review',
  'Needs a fix',
  'Resolved',
  'Ready',
  'Published',
  'Archived',
];

export const STAGE_ORDER = Object.fromEntries(UI_STAGES.map((s, i) => [s, i]));

/** V1 stored + display labels → V2 UI. */
const DB_TO_UI = {
  Idea: 'Draft',
  DRAFT: 'Draft',
  Draft: 'Draft',
  'Needs Review': 'Needs a fix',
  NEEDS_REVIEW: 'Needs a fix',
  NeedsFix: 'Needs a fix',
  'Needs a fix': 'Needs a fix',
  IN_REVIEW: 'In review',
  InReview: 'In review',
  'In review': 'In review',
  Resolved: 'Resolved',
  FIXED: 'Resolved',
  Fixed: 'Resolved',
  Endorsed: 'Ready',
  READY: 'Ready',
  Ready: 'Ready',
  'Hall of Fame': 'Published',
  Published: 'Published',
  PUBLISHED: 'Published',
  Archived: 'Archived',
  ARCHIVED: 'Archived',
};

/** V2 UI → V1 stored stage (VALID_STAGES). */
const UI_TO_DB = {
  Draft: 'Idea',
  'In review': 'Needs Review',
  'Needs a fix': 'Needs Review',
  Resolved: 'Resolved',
  Ready: 'Endorsed',
  Published: 'Hall of Fame',
  Archived: 'Archived',
};

export function toUiStage(dbOrUi) {
  if (!dbOrUi) return 'Draft';
  return DB_TO_UI[dbOrUi] || DB_TO_UI[String(dbOrUi)] || 'Draft';
}

export function toDbStage(ui) {
  const label = toUiStage(ui);
  return UI_TO_DB[label] || 'Idea';
}

export function stageDotKind(ui) {
  const s = toUiStage(ui);
  if (s === 'Ready' || s === 'Published' || s === 'Resolved') return 'ok';
  if (s === 'Needs a fix') return 'bad';
  if (s === 'In review') return 'warn';
  if (s === 'Draft') return 'accent';
  return '';
}

/**
 * Stage → tag colour family, for the tag-shaped Stage chip.
 *
 * A stage is a label the reader scans, exactly like a tag, so it wears the tag
 * chip's shape and palette instead of a bare dot: Draft takes the tag blue,
 * In review the amber, Needs a fix a custom red (the palette has no red),
 * Resolved the teal, Ready the indigo and Published the green. Archived has
 * no family and is painted neutral. Ids resolve through `tagColors.js`, so a
 * custom hex gets the same AA-checked ink as a custom tag.
 */
export const STAGE_TAG_COLOR = {
  Draft: 'algebra',
  'In review': 'combinatorics',
  'Needs a fix': '#b52f2f',
  Resolved: 'puzzle',
  Ready: 'proof',
  Published: 'geometry',
  Archived: null,
};

/** First-line title from latex for list rows. */
export function titleFromLatex(latex, fallback = 'Untitled') {
  const raw = String(latex || '')
    .replace(/\$+/g, '')
    .replace(/\\[a-zA-Z]+\{?/g, ' ')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return fallback;
  return raw.length > 72 ? `${raw.slice(0, 69)}…` : raw;
}
