export const DRAFT_TAG_SUGGESTIONS = [
  'Ideas',
  'Algebra',
  'Combinatorics',
  'Geometry',
  'Number Theory',
  'Proof',
  'Puzzle',
  'To revisit',
];

export const DRAFT_HISTORY_LIMIT = 20;
const HISTORY_CONTENT_LIMIT = 12_000;
const HISTORY_TOTAL_BUDGET = 120_000;
const HISTORY_COALESCE_MS = 45_000;
const EMBEDDED_DATA_URL_RE = /data:[a-zA-Z0-9.+/-]+;base64,[A-Za-z0-9+/=]+/g;

export function makeDraft(now = Date.now(), kind = 'scratchpad') {
  const problem = kind === 'problem';
  return {
    id: `draft-${now}-${Math.random().toString(36).slice(2, 7)}`,
    name: problem ? 'Untitled problem' : 'Untitled draft',
    content: problem ? '' : '% Untitled draft\n',
    tags: [],
    updatedAt: now,
    problem: problem
      ? { solution: '', answer: '', notes: '', difficulty: 5 }
      : null,
    history: [],
  };
}

function cleanHistoryText(value, limit = Infinity) {
  // Draft history must not duplicate embedded image/PDF base64 blobs; they are
  // already kept on the draft itself and would bloat every autosave payload.
  const text = (typeof value === 'string' ? value : '').replace(EMBEDDED_DATA_URL_RE, '[attachment]');
  return text.length > limit ? text.slice(0, limit) : text;
}

/* Keep the newest versions within a fixed byte budget so one huge draft cannot
   push the scratchpad PUT past the server JSON limit when many drafts exist. */
function trimHistoryBudget(entries) {
  const kept = [];
  let total = 0;
  for (const entry of entries) {
    const size = JSON.stringify(entry).length;
    if (kept.length && total + size > HISTORY_TOTAL_BUDGET) break;
    kept.push(entry);
    total += size;
  }
  return kept;
}

function cleanHistoryProblem(value) {
  if (!value || typeof value !== 'object') return null;
  return {
    solution: cleanHistoryText(value.solution, HISTORY_CONTENT_LIMIT),
    answer: cleanHistoryText(value.answer, 500),
    notes: cleanHistoryText(value.notes, HISTORY_CONTENT_LIMIT),
    difficulty: Number(value.difficulty) || 5,
  };
}

export function draftSnapshot(file = {}) {
  return {
    name: String(file.name || 'Untitled draft').trim() || 'Untitled draft',
    content: cleanHistoryText(file.content, HISTORY_CONTENT_LIMIT),
    tags: cleanTags(file.tags),
    problem: cleanHistoryProblem(file.problem),
  };
}

function snapshotSignature(snapshot) {
  const problem = snapshot.problem;
  return JSON.stringify([
    String(snapshot.name || ''),
    String(snapshot.content || ''),
    cleanTags(snapshot.tags),
    problem
      ? [
          String(problem.solution || ''),
          String(problem.answer || ''),
          String(problem.notes || ''),
          Number(problem.difficulty) || 5,
        ]
      : null,
  ]);
}

function cleanHistoryEntry(entry, index, fallbackTime) {
  const problem = cleanHistoryProblem(entry.problem);
  const savedAt = timestamp(entry.savedAt ?? entry.createdAt, fallbackTime);
  return {
    id: String(entry.id || `draft-version-${savedAt}-${index + 1}`),
    version: Number.isFinite(Number(entry.version)) && Number(entry.version) > 0
      ? Math.round(Number(entry.version))
      : index + 1,
    savedAt,
    auto: entry.auto === true,
    name: String(entry.name || 'Untitled draft').trim() || 'Untitled draft',
    content: cleanHistoryText(entry.content, HISTORY_CONTENT_LIMIT),
    tags: cleanTags(entry.tags),
    problem,
  };
}

export function normalizeDraftHistory(history, fallbackTime = Date.now()) {
  if (!Array.isArray(history)) return [];
  const seen = new Set();
  return trimHistoryBudget(
    history
      .filter((entry) => entry && typeof entry === 'object')
      .map((entry, index) => cleanHistoryEntry(entry, index, fallbackTime))
      .sort((a, b) => (b.savedAt - a.savedAt) || (b.version - a.version))
      .filter((entry) => {
        if (seen.has(entry.id)) return false;
        seen.add(entry.id);
        return true;
      })
      .slice(0, DRAFT_HISTORY_LIMIT)
  );
}

/** Add a saved draft snapshot as a new version (newest first). Silent autosave
 *  snapshots within a short burst replace the previous auto snapshot so a
 *  single typing session does not create a version per pause. */
export function recordDraftHistory(
  history = [],
  snapshotInput = {},
  { savedAt = Date.now(), explicit = true, coalesceMs = HISTORY_COALESCE_MS } = {}
) {
  const current = normalizeDraftHistory(history, savedAt);
  const snapshot = draftSnapshot({
    name: snapshotInput.name,
    content: snapshotInput.content,
    tags: snapshotInput.tags,
    problem: snapshotInput.problem,
  });
  const signature = snapshotSignature(snapshot);
  const latest = current[0];
  if (latest && snapshotSignature(latest) === signature) return current;

  const canCoalesce =
    !explicit && latest?.auto === true && savedAt - latest.savedAt >= 0 && savedAt - latest.savedAt < coalesceMs;
  const maxVersion = current.reduce((max, entry) => Math.max(max, Number(entry.version) || 0), 0);
  const version = canCoalesce ? latest.version : maxVersion + 1;
  const entry = {
    id: `draft-version-${savedAt}-${version}-${Math.random().toString(36).slice(2, 6)}`,
    version,
    savedAt,
    auto: !explicit,
    ...snapshot,
  };
  if (canCoalesce) return trimHistoryBudget([entry, ...current.slice(1)]);
  return trimHistoryBudget([entry, ...current].slice(0, DRAFT_HISTORY_LIMIT));
}

export function seedDraftHistory(file = {}) {
  return normalizeDraftHistory(file.history).length
    ? normalizeDraftHistory(file.history)
    : recordDraftHistory([], draftSnapshot(file), {
        savedAt: timestamp(file.updatedAt, Date.now()),
        explicit: true,
      });
}

function cleanTags(value) {
  const source = Array.isArray(value) ? value : [];
  return [...new Set(source.map((tag) => String(tag).trim()).filter(Boolean))].slice(0, 8);
}

function timestamp(value, fallback) {
  if (value == null || value === '') return fallback;
  const parsed = typeof value === 'number' ? value : new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function normalizeDraftFiles(payload) {
  const source = Array.isArray(payload?.files)
    ? payload.files
    : Array.isArray(payload)
      ? payload
      : payload && typeof payload.content === 'string'
        ? [{ id: 'starter-draft', name: 'Problem ideas', content: payload.content, updatedAt: payload.updatedAt }]
        : [];
  const fallbackTime = timestamp(payload?.updatedAt, Date.now());
  const seen = new Set();

  return source
    .filter((file) => file && typeof file === 'object')
    .map((file, index) => {
      let id = String(file.id || `draft-${index + 1}`);
      while (seen.has(id)) id = `${id}-${index + 1}`;
      seen.add(id);
      const sharedBy =
        file.sharedBy && typeof file.sharedBy === 'object'
          ? {
              id: String(file.sharedBy.id || ''),
              name: String(file.sharedBy.name || '').trim() || 'A teammate',
              initials: file.sharedBy.initials ? String(file.sharedBy.initials) : null,
            }
          : null;
      return {
        id,
        name: String(file.name || file.title || 'Untitled draft').trim() || 'Untitled draft',
        content: typeof file.content === 'string' ? file.content : typeof file.latex === 'string' ? file.latex : '',
        tags: cleanTags(file.tags),
        updatedAt: timestamp(file.updatedAt, fallbackTime),
        ownerId: file.ownerId ? String(file.ownerId) : null,
        shared: Boolean(sharedBy || file.shared),
        canEdit: file.canEdit === true,
        sharedBy,
        sharedAt: timestamp(file.sharedAt, null),
        problem:
          file.problem && typeof file.problem === 'object'
            ? {
                solution: typeof file.problem.solution === 'string' ? file.problem.solution : '',
                answer: typeof file.problem.answer === 'string' ? file.problem.answer : '',
                notes: typeof file.problem.notes === 'string' ? file.problem.notes : '',
                difficulty: Number(file.problem.difficulty) || 5,
              }
            : null,
        history: normalizeDraftHistory(file.history, fallbackTime),
      };
    });
}

export function normalizeSharedDraftFiles(payload) {
  return normalizeDraftFiles({ files: Array.isArray(payload?.sharedFiles) ? payload.sharedFiles : [] })
    .map((file) => ({ ...file, shared: true }));
}

export function draftKind(draft) {
  return draft?.problem && typeof draft.problem === 'object' ? 'problem' : 'scratchpad';
}

export function draftPreview(content, limit = 180) {
  const plain = String(content || '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('%'))
    .join(' ')
    .replace(/\\[a-zA-Z]+\*?(?:\[[^\]]*\])?/g, ' ')
    .replace(/\$\$?/g, ' ')
    .replace(/[{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) return '';
  return plain.length > limit ? `${plain.slice(0, limit).trimEnd()}…` : plain;
}

export function relativeDraftTime(value) {
  if (!value) return 'Just now';
  const ms = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(ms) || ms < 60_000) return 'Just now';
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${days}d ago`;
  return new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
