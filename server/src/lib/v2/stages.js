/** Server mirror of client/src/v2/domain/stages.js */

export const UI_STAGES = [
  'Draft',
  'In review',
  'Needs a fix',
  'Resolved',
  'Ready',
  'Published',
  'Archived',
];

const DB_TO_UI = {
  DRAFT: 'Draft',
  Draft: 'Draft',
  IN_REVIEW: 'In review',
  InReview: 'In review',
  'In review': 'In review',
  NEEDS_FIX: 'Needs a fix',
  NeedsFix: 'Needs a fix',
  'Needs a fix': 'Needs a fix',
  FIXED: 'Resolved',
  Fixed: 'Resolved',
  READY: 'Ready',
  Ready: 'Ready',
  PUBLISHED: 'Published',
  Published: 'Published',
  ARCHIVED: 'Archived',
  Archived: 'Archived',
};

const UI_TO_DB = {
  Draft: 'Draft',
  'In review': 'InReview',
  'Needs a fix': 'NeedsFix',
  Resolved: 'Resolved',
  Ready: 'Ready',
  Published: 'Published',
  Archived: 'Archived',
};

export function toUiStage(dbOrUi) {
  if (!dbOrUi) return 'Draft';
  return DB_TO_UI[dbOrUi] || 'Draft';
}

export function toDbStage(ui) {
  return UI_TO_DB[ui] || UI_TO_DB[toUiStage(ui)] || 'Draft';
}
