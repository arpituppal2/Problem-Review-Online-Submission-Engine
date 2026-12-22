// `[Endorse]` and `[To do]` were internal item markers written into the stored
// feedback string. They are metadata, not the reviewer's note, so API responses
// (and edits that read the current text) never expose them.
const REVIEW_ITEM_PREFIX = /^(?:\s*\[(?:Endorse|To do)\]\s*)+/i;

export function reviewCommentText(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .split('\n')
    .map((line) => line.replace(REVIEW_ITEM_PREFIX, ''))
    .join('\n')
    .trim();
}
