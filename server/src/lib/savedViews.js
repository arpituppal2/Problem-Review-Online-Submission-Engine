/*
  Saved-view rules, kept out of the route file so they can be tested without a
  database and so the two boundaries the route enforces stay distinguishable.

  There are two, and they are not the same kind of thing:

    • The tenant boundary is the RLS policy on "SavedView". The route also
      filters by organizationId, but that is defence in depth — the policy is
      what holds if a later query forgets the WHERE clause.
    • "Personal unless shared" is a product rule. It lives here rather than in
      a policy because it is the kind of rule that changes (teams, subteams,
      per-role visibility) without a schema migration.
*/

export const VIEW_NAME_MAX = 60;
export const VIEW_SURFACES = ['problems'];

/*
  The keys a filter may contain, and nothing else.

  Unknown keys are dropped rather than stored because the value is replayed
  into a query string by the client — anything storable is something that can
  end up in a URL.
*/
export const VIEW_FILTER_KEYS = ['search', 'stage', 'topics', 'tagMode', 'difficulty', 'sort'];

const MAX_LIST = 12;
const MAX_STRING = 120;

const asList = (value) => (Array.isArray(value) ? value : [value]);

const cleanTopics = (value) =>
  asList(value)
    .map((entry) => String(entry).trim().slice(0, 40))
    .filter(Boolean)
    .slice(0, MAX_LIST);

const cleanDifficulty = (value) =>
  asList(value)
    .map((entry) => Number.parseInt(entry, 10))
    .filter((entry) => Number.isInteger(entry) && entry >= 0 && entry <= 10)
    .slice(0, MAX_LIST);

/** Coerce arbitrary input into a storable filter object. Never throws. */
export const sanitizeViewFilters = (input) => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};

  const out = {};
  for (const key of VIEW_FILTER_KEYS) {
    if (!(key in input)) continue;
    const value = input[key];

    if (key === 'topics') {
      const topics = cleanTopics(value);
      if (topics.length) out.topics = topics;
      continue;
    }
    if (key === 'difficulty') {
      const difficulty = cleanDifficulty(value);
      if (difficulty.length) out.difficulty = difficulty;
      continue;
    }
    if (key === 'tagMode') {
      if (value === 'AND' || value === 'OR') out.tagMode = value;
      continue;
    }
    if (typeof value !== 'string') continue;
    const trimmed = value.trim().slice(0, MAX_STRING);
    if (trimmed) out[key] = trimmed;
  }
  return out;
};

/** Trimmed, length-capped name, or '' when the caller gave nothing usable. */
export const normalizeViewName = (value) =>
  typeof value === 'string' ? value.trim().slice(0, VIEW_NAME_MAX) : '';

export const normalizeViewSurface = (value) =>
  VIEW_SURFACES.includes(value) ? value : VIEW_SURFACES[0];

/**
 * May this viewer see this view? Shared views are visible to the workspace;
 * personal ones only to the person who saved them. A row that reports no
 * creator is not promoted to workspace-readable: without a creator it can
 * only be seen if it is explicitly shared, which is the failing-closed
 * direction.
 */
export const canSeeView = (view, viewerId) => {
  if (!view) return false;
  if (view.createdById && view.createdById === viewerId) return true;
  return view.isShared === true;
};

/** Only the person who saved a view may rename, re-share, or delete it. */
export const canEditView = (view, viewerId) =>
  Boolean(view?.createdById) && view.createdById === viewerId;

export const serializeView = (view, viewerId) => ({
  id: view.id,
  name: view.name,
  surface: view.surface,
  filters: view.filters || {},
  isShared: view.isShared === true,
  isOwner: canEditView(view, viewerId),
  createdById: view.createdById,
  creator: view.createdBy
    ? { id: view.createdBy.id, initials: view.createdBy.initials || '' }
    : null,
  createdAt: view.createdAt,
  updatedAt: view.updatedAt,
});
