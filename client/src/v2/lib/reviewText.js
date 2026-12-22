// Reviews filed by the V2 desk used to be stored as `[Endorse] ...` or
// `[To do] ...`. Those prefixes are storage metadata, not part of the note, so
// never show them in a review body or prefill them into an edit box.
const REVIEW_ITEM_PREFIX = /^(?:\s*\[(?:Endorse|To do)\]\s*)+/i;

export function reviewCommentText(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .split('\n')
    .map((line) => line.replace(REVIEW_ITEM_PREFIX, ''))
    .join('\n')
    .trim();
}
