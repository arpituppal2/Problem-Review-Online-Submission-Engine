// Floating Scout dock geometry: desktop drag-to-move and drag-to-resize,
// clamped to the app panel safe area and persisted in localStorage.

export const SCOUT_DOCK_GEOMETRY_KEY = 'prose.scout.dockGeometry';
export const SCOUT_DOCK_MARGIN = 8;
export const SCOUT_DOCK_MIN_WIDTH = 320;
export const SCOUT_DOCK_MIN_HEIGHT = 420;

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
const finite = (value) => Number.isFinite(Number(value));

const boundsOf = (viewport) => {
  const width = Math.max(0, Number(viewport?.width) || 0);
  const height = Math.max(0, Number(viewport?.height) || 0);
  const left = finite(viewport?.left) ? Number(viewport.left) : 0;
  const top = finite(viewport?.top) ? Number(viewport.top) : 0;
  return { left, top, width, height };
};

export const viewportSize = () => {
  if (typeof window === 'undefined') return { width: 0, height: 0 };
  const width = Number(window.innerWidth) || Number(document?.documentElement?.clientWidth) || 0;
  const height = Number(window.innerHeight) || Number(document?.documentElement?.clientHeight) || 0;
  return { width: Math.max(0, width), height: Math.max(0, height) };
};

export const isDesktopDockViewport = () => {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia('(min-width: 601px)').matches;
  }
  return Number(window.innerWidth) > 600;
};

// The dock belongs to the main app panel, not the whole window: the panel
// already excludes the rail, the top frame gap and the bottom status bar.
export const dockSafeArea = () => {
  if (typeof document !== 'undefined') {
    const panel = document.querySelector?.('.v2-app .v2-panel, .v2-panel');
    const rect = panel?.getBoundingClientRect?.();
    if (
      rect &&
      finite(rect.left) &&
      finite(rect.top) &&
      Number(rect.width) > 0 &&
      Number(rect.height) > 0
    ) {
      return { left: Number(rect.left), top: Number(rect.top), width: Number(rect.width), height: Number(rect.height) };
    }
  }
  const { width, height } = viewportSize();
  return { left: 0, top: 0, width, height };
};

export const clampDockGeometry = (geometry, viewport = dockSafeArea(), options = {}) => {
  if (!geometry || typeof geometry !== 'object') return null;
  const { width: rawWidth, height: rawHeight, left: rawLeft, top: rawTop } = geometry;
  if (![rawWidth, rawHeight, rawLeft, rawTop].every(finite)) return null;
  const area = boundsOf(viewport);
  if (!area.width || !area.height) return null;

  const margin = SCOUT_DOCK_MARGIN;
  const innerWidth = Math.max(0, area.width - margin * 2);
  const innerHeight = Math.max(0, area.height - margin * 2);
  const minWidth = Math.min(options.minWidth ?? SCOUT_DOCK_MIN_WIDTH, Math.max(80, innerWidth));
  const minHeight = Math.min(options.minHeight ?? SCOUT_DOCK_MIN_HEIGHT, Math.max(80, innerHeight));
  const maxWidth = Math.max(minWidth, innerWidth);
  const maxHeight = Math.max(minHeight, innerHeight);
  const width = clamp(Math.round(Number(rawWidth)), minWidth, maxWidth);
  const height = clamp(Math.round(Number(rawHeight)), minHeight, maxHeight);
  const minLeft = area.left + margin;
  const minTop = area.top + margin;
  const maxLeft = Math.max(minLeft, area.left + area.width - width - margin);
  const maxTop = Math.max(minTop, area.top + area.height - height - margin);
  const left = clamp(Math.round(Number(rawLeft)), minLeft, maxLeft);
  const top = clamp(Math.round(Number(rawTop)), minTop, maxTop);
  return { left, top, width, height };
};

export const moveDockGeometry = (start, dx, dy, viewport = dockSafeArea()) => {
  if (!start) return null;
  return clampDockGeometry(
    {
      ...start,
      left: Number(start.left) + Number(dx || 0),
      top: Number(start.top) + Number(dy || 0),
    },
    viewport
  );
};

export const resizeDockGeometry = (start, dx, dy, direction, viewport = dockSafeArea()) => {
  if (!start) return null;
  const area = boundsOf(viewport);
  if (!area.width || !area.height) return null;
  const dir = String(direction || '').toLowerCase();
  const margin = SCOUT_DOCK_MARGIN;
  const innerWidth = Math.max(0, area.width - margin * 2);
  const innerHeight = Math.max(0, area.height - margin * 2);
  const minWidth = Math.min(SCOUT_DOCK_MIN_WIDTH, Math.max(80, innerWidth));
  const minHeight = Math.min(SCOUT_DOCK_MIN_HEIGHT, Math.max(80, innerHeight));
  const minLeft = area.left + margin;
  const minTop = area.top + margin;
  const maxRight = area.left + area.width - margin;
  const maxBottom = area.top + area.height - margin;
  let left = Number(start.left);
  let top = Number(start.top);
  let right = left + Number(start.width);
  let bottom = top + Number(start.height);

  if (dir.includes('e')) {
    right = clamp(right + Number(dx || 0), left + minWidth, maxRight);
  }
  if (dir.includes('w')) {
    left = clamp(left + Number(dx || 0), minLeft, right - minWidth);
  }
  if (dir.includes('s')) {
    bottom = clamp(bottom + Number(dy || 0), top + minHeight, maxBottom);
  }
  if (dir.includes('n')) {
    top = clamp(top + Number(dy || 0), minTop, bottom - minHeight);
  }

  return clampDockGeometry(
    { left, top, width: right - left, height: bottom - top },
    area
  );
};

export const readDockGeometry = () => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SCOUT_DOCK_GEOMETRY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return clampDockGeometry(parsed, dockSafeArea());
  } catch {
    return null;
  }
};

export const writeDockGeometry = (geometry) => {
  if (typeof window === 'undefined' || !geometry) return;
  try {
    window.localStorage.setItem(
      SCOUT_DOCK_GEOMETRY_KEY,
      JSON.stringify({
        left: Math.round(geometry.left),
        top: Math.round(geometry.top),
        width: Math.round(geometry.width),
        height: Math.round(geometry.height),
      })
    );
  } catch {
    /* private mode or quota */
  }
};
