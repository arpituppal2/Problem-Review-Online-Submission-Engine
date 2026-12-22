/** Fields compared when authoring a content revision. */
export const TRACKED_CONTENT_FIELDS = ['latex', 'solution', 'answer'];

export const FIELD_LABELS = {
  latex: 'Problem',
  solution: 'Solution',
  answer: 'Answer',
  notes: 'Notes',
  sourceNotes: 'Source notes',
  topics: 'Topics',
  difficulty: 'Difficulty',
  quality: 'Difficulty',
  stage: 'Stage',
  subtasks: 'Subtasks',
};

/** Lightweight LCS-based line diff (shared by revision views). */
export function computeLineDiff(oldText = '', newText = '') {
  const oldLines = String(oldText || '').split('\n');
  const newLines = String(newText || '').split('\n');
  const N = oldLines.length;
  const M = newLines.length;

  if (N > 500 || M > 500) {
    const diff = [];
    oldLines.forEach((l, idx) => diff.push({ type: 'del', oldLine: idx + 1, newLine: null, content: l }));
    newLines.forEach((l, idx) => diff.push({ type: 'add', oldLine: null, newLine: idx + 1, content: l }));
    return diff;
  }

  const dp = Array.from({ length: N + 1 }, () => new Int32Array(M + 1));
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < M; j++) {
      if (oldLines[i] === newLines[j]) dp[i + 1][j + 1] = dp[i][j] + 1;
      else dp[i + 1][j + 1] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  let i = N;
  let j = M;
  const result = [];
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && oldLines[i - 1] === newLines[j - 1]) {
      result.push({ type: 'same', oldLine: i, newLine: j, content: oldLines[i - 1] });
      i -= 1;
      j -= 1;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      result.push({ type: 'add', oldLine: null, newLine: j, content: newLines[j - 1] });
      j -= 1;
    } else {
      result.push({ type: 'del', oldLine: i, newLine: null, content: oldLines[i - 1] });
      i -= 1;
    }
  }
  return result.reverse();
}

export const readProblemField = (problem, field) => {
  if (!problem) return '';
  if (field === 'latex') return problem.latex || problem.text || '';
  return problem[field] ?? '';
};

/** Build { field: { old, new } } map for draft vs saved baseline. */
export const buildContentChanges = (baseline, draft, fields = TRACKED_CONTENT_FIELDS) => {
  const changes = {};
  fields.forEach((field) => {
    const oldVal = readProblemField(baseline, field);
    const newVal = field === 'latex' ? draft.latex ?? draft.text ?? '' : draft[field] ?? '';
    const normalizedOld = String(oldVal ?? '');
    const normalizedNew = String(newVal ?? '');
    if (normalizedNew !== normalizedOld) {
      changes[field] = { old: normalizedOld, new: normalizedNew };
    }
  });
  return changes;
};

export const getRevisionMessage = (revision) =>
  revision?.message ||
  revision?.changes?._meta?.message ||
  revision?.changes?.commitMessage ||
  '';

export const buildDraftRevision = ({
  problem,
  draftLatex,
  draftSolution,
  draftAnswer,
  commitMessage,
  user,
}) => {
  const changes = buildContentChanges(problem, {
    latex: draftLatex,
    solution: draftSolution,
    answer: draftAnswer,
  });
  if (commitMessage?.trim()) {
    changes._meta = { message: commitMessage.trim() };
  }
  const latestVersion = Number(problem?.latestRevisionVersion) || 0;
  return {
    id: 'draft-preview',
    version: 'draft',
    label: 'Unsaved changes',
    changes,
    createdAt: new Date().toISOString(),
    user: user || null,
    isDraft: true,
    comparesToVersion: latestVersion || 'current',
  };
};

/**
 * Reconstruct the full content of a problem as of a given revision.
 *
 * Revisions are stored newest-first, each holding { field: { old, new } }
 * for the fields that changed in that revision. To rebuild version V, start
 * from the current problem (which equals the newest revision's state) and
 * apply the `old` values of every revision newer than V.
 */
export const reconstructVersionContent = (problem, revisions, targetRevisionId) => {
  if (!problem || !targetRevisionId) return problem;
  const target = revisions.find((rev) => rev.id === targetRevisionId);
  if (!target) return problem;

  const result = { ...problem };
  const fields = ['latex', 'solution', 'answer', 'notes', 'sourceNotes', 'topics', 'difficulty', 'quality', 'stage', 'subtasks'];

  // Walk from newest to oldest, applying `old` until we reach the target.
  for (const rev of revisions) {
    if (rev.id === targetRevisionId) break;
    fields.forEach((field) => {
      const change = rev.changes?.[field];
      if (change && Object.prototype.hasOwnProperty.call(change, 'old')) {
        result[field] = change.old;
        if (field === 'latex') result.text = change.old;
        if (field === 'difficulty') result.quality = change.old;
        if (field === 'quality') result.difficulty = change.old;
      }
    });
  }
  return result;
};

export const countDiffStats = (changes = {}) =>
  Object.entries(changes).reduce(
    (acc, [field, change]) => {
      if (field.startsWith('_')) return acc;
      const diffLines = computeLineDiff(change?.old, change?.new);
      acc.additions += diffLines.filter((l) => l.type === 'add').length;
      acc.deletions += diffLines.filter((l) => l.type === 'del').length;
      acc.fields += 1;
      return acc;
    },
    { additions: 0, deletions: 0, fields: 0 }
  );
