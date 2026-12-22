/* The order and visibility of Home's sections. The six ids are fixed; a member
   can hide any of them and move any of them, and the arrangement is remembered
   per user. Unknown or missing ids are merged back to the default order so an
   older stored value can never drop a section. */
export const HOME_SECTIONS = [
  { id: 'review', label: 'Needs your review' },
  { id: 'feedback', label: 'Feedback received' },
  { id: 'drafts', label: 'Drafts' },
  { id: 'projects', label: 'Exams' },
  { id: 'activity', label: 'Recent activity' },
  { id: 'history', label: 'History' },
];

export const HOME_SECTION_IDS = HOME_SECTIONS.map((section) => section.id);

const STORAGE_PREFIX = 'prose:home-sections:v1:';

const storageKey = (userId) => `${STORAGE_PREFIX}${userId || 'anon'}`;

export const defaultHomeSections = () => ({ order: [...HOME_SECTION_IDS], hidden: [] });

export function normalizeHomeSections(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const storedOrder = Array.isArray(value.order)
    ? value.order.filter((id) => HOME_SECTION_IDS.includes(id))
    : [];
  const order = [
    ...new Set(storedOrder),
    ...HOME_SECTION_IDS.filter((id) => !storedOrder.includes(id)),
  ];
  const hidden = Array.isArray(value.hidden)
    ? [...new Set(value.hidden.filter((id) => HOME_SECTION_IDS.includes(id)))]
    : [];
  return { order, hidden };
}

export function loadHomeSections(userId) {
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    return raw ? normalizeHomeSections(JSON.parse(raw)) : defaultHomeSections();
  } catch {
    return defaultHomeSections();
  }
}

export function saveHomeSections(userId, value) {
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(normalizeHomeSections(value)));
  } catch {
    /* Blocked storage: the in-memory state still drives this visit. */
  }
}

/** Move one section by one place. Returns the same object at either end. */
export function moveHomeSection(value, id, delta) {
  const current = normalizeHomeSections(value);
  const from = current.order.indexOf(id);
  if (from < 0) return current;
  const to = Math.min(current.order.length - 1, Math.max(0, from + delta));
  if (to === from) return current;
  const order = [...current.order];
  order.splice(from, 1);
  order.splice(to, 0, id);
  return { ...current, order };
}

/**
 * Move a section beside another one. `after` inserts it below the target;
 * otherwise it lands above it. Dragging the six-dot grip or a queue bar calls
 * this on every target it crosses, so the visible order is the preview.
 */
export function reorderHomeSection(value, id, targetId, after = false) {
  const current = normalizeHomeSections(value);
  if (id === targetId || !current.order.includes(id)) return current;
  const order = current.order.filter((entry) => entry !== id);
  const targetIndex = order.indexOf(targetId);
  if (targetIndex < 0) return current;
  order.splice(targetIndex + (after ? 1 : 0), 0, id);
  if (order.every((entry, index) => entry === current.order[index])) return current;
  return { ...current, order };
}

export const isDefaultOrder = (value) =>
  normalizeHomeSections(value).order.join() === HOME_SECTION_IDS.join();
