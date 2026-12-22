export const DRAFT_SHARE_LIMIT = 50;

const text = (value) => (value == null ? '' : String(value));

/**
 * The people picker sends an array of user ids. Keep the ACL deterministic:
 * strings only, no duplicates, never the owner, and capped before the database
 * sees it.
 */
export const normalizeShareRecipientIds = (
  value,
  { excludeUserId = '', limit = DRAFT_SHARE_LIMIT } = {}
) => {
  if (!Array.isArray(value)) return [];
  const excluded = text(excludeUserId);
  const seen = new Set();
  const ids = [];
  for (const entry of value) {
    const id = text(entry).trim();
    if (!id || id === excluded || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= limit) break;
  }
  return ids;
};

export const scratchpadFiles = (preferences) => {
  const prefs =
    preferences && typeof preferences === 'object' && !Array.isArray(preferences)
      ? preferences
      : {};
  const scratchpad =
    prefs.scratchpad && typeof prefs.scratchpad === 'object' && !Array.isArray(prefs.scratchpad)
      ? prefs.scratchpad
      : {};
  return Array.isArray(scratchpad.files) ? scratchpad.files : [];
};

export const findScratchpadDraft = (preferences, draftId) => {
  const id = text(draftId);
  if (!id) return null;
  return scratchpadFiles(preferences).find((file) => file && text(file.id) === id) || null;
};

/**
 * Public recipient-side shape. Pick known draft fields rather than spreading
 * the owner's stored object, and attach only the display metadata the shared
 * section needs.
 */
export const sharedDraftPayload = ({ file, owner, sharedAt, canEdit = false }) => {
  if (!file) return null;
  const problem =
    file.problem && typeof file.problem === 'object' && !Array.isArray(file.problem)
      ? {
          solution: typeof file.problem.solution === 'string' ? file.problem.solution : '',
          answer: typeof file.problem.answer === 'string' ? file.problem.answer : '',
          notes: typeof file.problem.notes === 'string' ? file.problem.notes : '',
          difficulty: Number(file.problem.difficulty) || 5,
        }
      : null;
  const ownerId = text(owner?.id);
  const ownerName = text(owner?.name).trim() || 'A teammate';
  return {
    id: text(file.id),
    name: text(file.name || file.title).trim() || 'Untitled draft',
    content: typeof file.content === 'string' ? file.content : '',
    tags: Array.isArray(file.tags) ? file.tags.map((tag) => text(tag)).filter(Boolean).slice(0, 8) : [],
    updatedAt: file.updatedAt || null,
    problem,
    ownerId,
    canEdit: canEdit === true,
    sharedAt: sharedAt || null,
    sharedBy: {
      id: ownerId,
      name: ownerName,
      initials: text(owner?.initials).trim() || null,
    },
  };
};
