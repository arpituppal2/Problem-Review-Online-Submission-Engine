/**
 * examHistory.js
 *
 * Pure helpers behind the builder's History dialog: human field names, the
 * one-line summary of what a revision touched, and a line diff of the exam
 * source stored in packetConfig.masterLatex.
 */

const FIELD_LABELS = {
  name: 'Name',
  competition: 'Competition',
  description: 'Description',
  roundType: 'Format',
  roundName: 'Round label',
  examTopics: 'Topics',
  sections: 'Sections',
  timeLimit: 'Time limit',
  documentKind: 'Document kind',
  packetConfig: 'Document source',
  preamble: 'Instructions preamble',
  targetDate: 'Target date',
  priority: 'Priority',
  lifecycle: 'Lifecycle',
  status: 'Status',
  slots: 'Assigned problems',
  shortlist: 'Shortlist',
  reorder: 'Problem order',
};

export const fieldLabel = (key) => {
  if (FIELD_LABELS[key]) return FIELD_LABELS[key];
  // Slot edits arrive as `slot <section>.<slot>`; show them as a slot, not a key.
  if (typeof key === 'string' && key.startsWith('slot ')) return `Slot ${key.slice(5)}`;
  return key;
};

export const revisionSummary = (changes = {}) => {
  const keys = Object.keys(changes || {});
  if (!keys.length) return 'No recorded change';
  return keys.map(fieldLabel).join(' · ');
};

const sourceOf = (value) => {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && typeof value.masterLatex === 'string') {
    return value.masterLatex;
  }
  return '';
};

/** The old/new exam source carried by a packetConfig delta, if any. */
export const revisionSource = (changes = {}) => {
  const delta = changes?.packetConfig;
  if (!delta || typeof delta !== 'object' || !('old' in delta)) return null;
  const oldSource = sourceOf(delta.old);
  const newSource = sourceOf(delta.new);
  if (!oldSource && !newSource) return null;
  return { oldSource, newSource };
};

/**
 * A readable old → new value for a changed field. packetConfig is stripped to
 * its source text because the JSON around it is noise in a diff.
 */
export const describeChangeValue = (value) => {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'string') {
    const single = value.replace(/\s+/g, ' ').trim();
    return single.length > 140 ? `${single.slice(0, 140)}…` : single;
  }
  if (Array.isArray(value)) return value.map((entry) => describeChangeValue(entry)).join(', ') || '—';
  if (typeof value === 'object') {
    if (typeof value.masterLatex === 'string') {
      const lines = value.masterLatex.split('\n').length;
      return `Source document · ${lines} line${lines === 1 ? '' : 's'}`;
    }
    return JSON.stringify(value);
  }
  return String(value);
};

const LCS_LINE_LIMIT = 600;

/**
 * Line diff (old vs new) as `{ type: 'same' | 'add' | 'del', text }` rows.
 * Returns null for documents past the LCS limit, where the caller shows the
 * field summary instead of freezing the dialog.
 */
export function diffLines(oldText = '', newText = '', limit = LCS_LINE_LIMIT) {
  const rawBefore = String(oldText ?? '');
  const rawAfter = String(newText ?? '');
  // An empty document is zero lines, not one blank line.
  const before = rawBefore === '' ? [] : rawBefore.split('\n');
  const after = rawAfter === '' ? [] : rawAfter.split('\n');
  if (before.length > limit || after.length > limit) return null;

  const n = before.length;
  const m = after.length;
  const table = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i][j] =
        before[i] === after[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }

  const rows = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) {
      rows.push({ type: 'same', text: before[i], oldLine: i + 1, newLine: j + 1 });
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      rows.push({ type: 'del', text: before[i], oldLine: i + 1, newLine: null });
      i += 1;
    } else {
      rows.push({ type: 'add', text: after[j], oldLine: null, newLine: j + 1 });
      j += 1;
    }
  }
  while (i < n) rows.push({ type: 'del', text: before[i], oldLine: ++i, newLine: null });
  while (j < m) rows.push({ type: 'add', text: after[j], oldLine: null, newLine: ++j });
  return rows;
}

export const diffStats = (rows = []) =>
  rows.reduce(
    (stats, row) => ({
      added: stats.added + (row.type === 'add' ? 1 : 0),
      removed: stats.removed + (row.type === 'del' ? 1 : 0),
    }),
    { added: 0, removed: 0 }
  );

export const formatRevisionDate = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
};

/** Section heading for a revision list: Today, Yesterday, or `Tue, Nov 10`. */
export const formatRevisionDay = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const sameDay = (a, b) => a.toDateString() === b.toDateString();
  const today = new Date();
  if (sameDay(date, today)) return 'Today';
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (sameDay(date, yesterday)) return 'Yesterday';
  return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
};

/** Newest-first rows regrouped into day sections, the way Overleaf lists them. */
export const groupRevisionsByDay = (rows = []) => {
  const groups = [];
  for (const row of rows) {
    const label = formatRevisionDay(row.createdAt);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.rows.push(row);
    else groups.push({ label, rows: [row] });
  }
  return groups;
};

/* One edit session is a run of saves by the same author with no long pause
   between them. The rows arrive newest-first, so the gap is measured from the
   newer timestamp down to the older one. */
export const REVISION_SESSION_GAP_MS = 15 * 60 * 1000;

export const groupRevisionSessions = (rows = [], gapMs = REVISION_SESSION_GAP_MS) => {
  const sessions = [];
  for (const row of rows) {
    const last = sessions[sessions.length - 1];
    const previous = last?.rows[last.rows.length - 1];
    const authorId = row.user?.id || row.userId || row.user?.initials || 'author';
    const previousAuthorId =
      previous?.user?.id || previous?.userId || previous?.user?.initials || 'author';
    const gap = previous
      ? new Date(previous.createdAt).getTime() - new Date(row.createdAt).getTime()
      : Infinity;
    if (last && previousAuthorId === authorId && Number.isFinite(gap) && gap <= gapMs) {
      last.rows.push(row);
    } else {
      sessions.push({ key: `${authorId}-${row.id || row.version}`, authorId, rows: [row] });
    }
  }
  return sessions;
};
