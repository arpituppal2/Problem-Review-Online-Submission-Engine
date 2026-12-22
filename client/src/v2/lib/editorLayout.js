/**
 * Shared geometry for the two editing desks.
 *
 * Write and Fix are the same surface at different moments in a problem's
 * life, so their split and box heights live in one place and persist under
 * the same keys: resizing either page is resizing both.
 */

export const SPLIT_MIN = 28;
export const SPLIT_MAX = 72;

// A CodeMirror line is 21.6px, the content padding is 28px and the frame
// border is 2px: three lines fit in 96px and five in 140px.
export const BOX_HEIGHT_KEY = 'prose:write_box_heights_v3';
export const BOX_HEIGHT_DEFAULT = 140;
export const BOX_HEIGHT_MIN = 96;
export const BOX_HEIGHT_MAX = 560;

export function clampSplit(percent) {
  // A fresh browser has no saved preference: Number(null) is 0, which must not
  // be mistaken for a deliberate drag to the minimum.
  if (percent === null || percent === undefined || percent === '') return 50;
  const value = Number(percent);
  if (!Number.isFinite(value)) return 50;
  return Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, value));
}

export function clampBoxHeight(height) {
  if (height === null || height === undefined || height === '') return BOX_HEIGHT_DEFAULT;
  const value = Number(height);
  if (!Number.isFinite(value)) return BOX_HEIGHT_DEFAULT;
  return Math.min(BOX_HEIGHT_MAX, Math.max(BOX_HEIGHT_MIN, value));
}
