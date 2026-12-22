/** V2 sidebar chrome prefs — 200 to the window's ceiling, default 244, fold at min, L/R. */

export const SIDE_MIN = 200;
/* 244px is the reading width, and it is the ceiling a narrow window can
   afford: widening past it squeezes the review desk until its content
   overflows. A long workspace name needs more than that — "Los Angeles Math
   Tournament" runs to roughly 185px beside the search control — so a window
   with room to spare may give the rail SIDE_MAX, and a narrower one may not. */
export const SIDE_MAX_NARROW = 244;
export const SIDE_MAX = 300;
export const SIDE_MAX_WIDE_VIEWPORT = 1280;
export const SIDE_DEFAULT = 244;

/** The rail's ceiling for one window: 300 where the desk can spare it, 244 where it cannot. */
export function sideMaxFor(viewport) {
  const width = Number(
    viewport === undefined ? (typeof window === 'undefined' ? SIDE_MAX : window.innerWidth) : viewport
  );
  return Number.isFinite(width) && width >= SIDE_MAX_WIDE_VIEWPORT ? SIDE_MAX : SIDE_MAX_NARROW;
}
/* Dead band under the minimum: the rail holds SIDE_MIN while the hand travels
   this far, so settling at the narrowest usable width doesn't fold it. Past the
   band the drag folds, on the same slide the fold control plays. */
export const SIDE_FOLD_BAND = 32;
export const SIDE_COLLAPSE_BELOW = SIDE_MIN - SIDE_FOLD_BAND;
/* One fold beat: how long a drag re-open slides for before the hand takes the
   width over. Matches --motion-duration-fold (318.75ms, rounded up for timers). */
export const SIDE_REOPEN_MS = 319;

/* What a drag should do at this raw edge position.

   Below the minimum is a dead band: the rail holds SIDE_MIN, so a hand that
   stops at the narrowest width settles there instead of folding. Only pushing
   past the band folds it, and coming back has to clear SIDE_MIN again — that
   hair of hysteresis is what stops a fold from flickering at the threshold. */
export function sideDragOutcome(raw, { folded = false, reopening = false } = {}) {
  if (reopening) return 'hold';
  if (folded) return raw > SIDE_MIN ? 'unfold' : 'hold';
  if (raw < SIDE_COLLAPSE_BELOW) return 'fold';
  return 'resize';
}
export const SIDE_RAIL = 56;

const W_KEY = 'prose:v2:side-w';
const C_KEY = 'prose:v2:side-collapsed';
const S_KEY = 'prose:v2:side-pos';
const V_KEY = 'prose:v2:side-visibility';

export const VISIBILITY_OPTIONS = [
  { id: 'always', label: 'Always show' },
  { id: 'badged', label: 'Show when badged' },
  { id: 'hidden', label: "Don't show" },
];

export function readSideVisibility() {
  try {
    const raw = JSON.parse(localStorage.getItem(V_KEY) || '{}');
    const out = {};
    if (raw && typeof raw === 'object') {
      for (const [id, value] of Object.entries(raw)) {
        if (value === 'always' || value === 'badged' || value === 'hidden') out[id] = value;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function storeSideVisibility(map) {
  try {
    localStorage.setItem(V_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

/* Where the 40%-tall resize hint starts, in pixels from the rail's top. The
   segment is centred on the pointer and clamped to the panel it marks: near the
   top and bottom edges it stops at the panel's straight edge instead of running
   into the frame, status bar or past the rounded corners. */
export function resizeHintTop(pointerY, rect, panel = null, size = 0.4) {
  if (!rect || !Number.isFinite(rect.height) || rect.height <= 0) return null;
  const height = rect.height * size;
  const pointer = Number(pointerY);
  const centred = Number.isFinite(pointer)
    ? pointer - rect.top - height / 2
    : rect.height * (0.5 - size / 2);
  const railMax = rect.height - height;
  const min = panel && Number.isFinite(panel.top) ? Math.max(0, panel.top - rect.top) : 0;
  const max = panel && Number.isFinite(panel.bottom)
    ? Math.min(railMax, panel.bottom - rect.top - height)
    : railMax;
  return Math.round(Math.min(Math.max(min, max), Math.max(min, centred)));
}

export function clampSideWidth(px, viewport) {
  const max = sideMaxFor(viewport);
  return Math.min(max, Math.max(SIDE_MIN, Math.round(Number(px) || SIDE_DEFAULT)));
}

export function readSideWidth() {
  try {
    const raw = Number(localStorage.getItem(W_KEY));
    if (Number.isFinite(raw) && raw > 0) return clampSideWidth(raw);
  } catch {
    /* ignore */
  }
  return SIDE_DEFAULT;
}

export function storeSideWidth(px) {
  try {
    localStorage.setItem(W_KEY, String(clampSideWidth(px)));
  } catch {
    /* ignore */
  }
}

export function readSideCollapsed() {
  try {
    const stored = localStorage.getItem(C_KEY);
    if (stored !== null) return stored === '1';
    if (typeof window !== 'undefined') {
      const isTouch = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
        Boolean(typeof navigator !== 'undefined' && navigator.maxTouchPoints && navigator.maxTouchPoints > 0);
      const w = window.innerWidth;
      if (isTouch && w < 1200) return true;
      if (w <= 600) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function storeSideCollapsed(on) {
  try {
    localStorage.setItem(C_KEY, on ? '1' : '0');
  } catch {
    /* ignore */
  }
}

export function readSidePos() {
  try {
    return localStorage.getItem(S_KEY) === 'right' ? 'right' : 'left';
  } catch {
    return 'left';
  }
}

export function storeSidePos(pos) {
  try {
    localStorage.setItem(S_KEY, pos === 'right' ? 'right' : 'left');
  } catch {
    /* ignore */
  }
}
