/**
 * Phase 2 — proposals carry their own preview.
 *
 * Every proposal Scout returns must be reviewable before it is applied: the
 * card shows the before/after with line-level hunks so the member can see
 * exactly what would change. The diff is computed here, server-side, so the
 * client never re-derives a change and two clients cannot disagree about what
 * a proposal contains.
 *
 * Nothing in this module writes. A preview is a rendering of a proposal that
 * already exists, and applying it is the member's click in their own editor.
 */

const MAX_HUNKS = 200;
const MAX_LINES = 400;

/** Longest-common-subsequence line diff; the inputs are small by construction. */
export function diffLines(before = '', after = '') {
  const a = String(before ?? '').split('\n').slice(0, MAX_LINES);
  const b = String(after ?? '').split('\n').slice(0, MAX_LINES);
  const n = a.length;
  const m = b.length;

  // LCS table; 400×400 numbers is 160k cells, fine for a one-off proposal.
  const table = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i][j] = a[i] === b[j]
        ? table[i + 1][j + 1] + 1
        : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }

  const hunks = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m && hunks.length < MAX_HUNKS) {
    if (a[i] === b[j]) {
      hunks.push({ op: ' ', line: j + 1, text: a[i] });
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      hunks.push({ op: '-', line: i + 1, text: a[i] });
      i += 1;
    } else {
      hunks.push({ op: '+', line: j + 1, text: b[j] });
      j += 1;
    }
  }
  while (i < n && hunks.length < MAX_HUNKS) {
    hunks.push({ op: '-', line: i + 1, text: a[i] });
    i += 1;
  }
  while (j < m && hunks.length < MAX_HUNKS) {
    hunks.push({ op: '+', line: j + 1, text: b[j] });
    j += 1;
  }
  return hunks;
}

const countOps = (hunks = []) => ({
  added: hunks.filter((hunk) => hunk.op === '+').length,
  removed: hunks.filter((hunk) => hunk.op === '-').length,
});

const finite = (value) => Number.isFinite(Number(value)) && value !== null && value !== '';

/** Apply `find → replace` patches to a source string, for the preview only. */
export function applyPatches(source = '', patches = []) {
  let text = String(source || '');
  for (const patch of Array.isArray(patches) ? patches : []) {
    const find = String(patch?.find ?? '');
    const replace = String(patch?.replace ?? '');
    if (!find) continue;
    const at = text.indexOf(find);
    if (at === -1) continue;
    text = `${text.slice(0, at)}${replace}${text.slice(at + find.length)}`;
  }
  return text;
}

/**
 * Normalise a proposal into `{ before, after, format, hunks, added, removed }`.
 * Unknown proposal types get no preview rather than an invented one.
 */
export function previewForProposal(proposal = {}, context = {}) {
  if (!proposal || typeof proposal !== 'object') return null;
  const type = String(proposal.type || '');

  if (type === 'source-patch' || type === 'tikz') {
    if (type === 'tikz') {
      return {
        format: 'latex',
        before: '',
        after: String(proposal.code || ''),
        hunks: diffLines('', proposal.code || ''),
        ...countOps(diffLines('', proposal.code || '')),
      };
    }
    const source = String(context.source || '');
    const before = source;
    const after = source ? applyPatches(source, proposal.patches) : '';
    const hunks = before || after
      ? diffLines(before, after)
      : (Array.isArray(proposal.patches) ? proposal.patches : []).flatMap((patch) =>
          diffLines(patch.find, patch.replace)
        );
    return {
      format: 'diff',
      before,
      after,
      hunks,
      ...countOps(hunks),
    };
  }

  if (type === 'saved-view' || type === 'inventory-filter') {
    const filters = proposal.filters || {};
    const rows = [
      filters.topics?.length ? `topics = ${filters.topics.join(', ')}` : null,
      filters.stage ? `stage = ${filters.stage}` : null,
      filters.stages?.length > 1 ? `stages = ${filters.stages.join(', ')}` : null,
      finite(filters.ratingMax) ? `elo <= ${filters.ratingMax}` : null,
      finite(filters.eloMin) ? `elo >= ${filters.eloMin}` : null,
      finite(filters.eloMax) ? `elo <= ${filters.eloMax}` : null,
      filters.solved ? `solved = ${filters.solved}` : null,
      filters.author ? `author = ${filters.author}` : null,
      filters.sort ? `sort = ${filters.sort} ${filters.dir || 'desc'}` : null,
    ].filter(Boolean);
    return {
      format: 'filter',
      before: 'current filter',
      after: rows.join(' · ') || 'unchanged',
      hunks: rows.map((text, index) => ({ op: '+', line: index + 1, text })),
      added: rows.length,
      removed: 0,
    };
  }

  if (type === 'exam-slot') {
    const candidates = Array.isArray(proposal.candidates) ? proposal.candidates : [];
    const rows = candidates.map(
      (row) => `${row.displayId || row.id} · ${row.topic || 'topic?'} · elo ~${Math.round(Number(row.eloRating) || 0)}`
    );
    return {
      format: 'filter',
      before: 'empty slot',
      after: rows.join(' · ') || 'no candidate',
      hunks: rows.map((text, index) => ({ op: '+', line: index + 1, text })),
      added: rows.length,
      removed: 0,
    };
  }

  if (type === 'memory') {
    const rows = [`${proposal.kind || 'fact'} · ${proposal.key || 'note'} = ${proposal.value || ''}`];
    return {
      format: 'filter',
      before: 'nothing remembered',
      after: rows[0],
      hunks: rows.map((text, index) => ({ op: '+', line: index + 1, text })),
      added: 1,
      removed: 0,
    };
  }

  if (type === 'instructions') {
    const hunks = diffLines(context.instructions || '', proposal.text || '');
    return {
      format: 'diff',
      before: String(context.instructions || ''),
      after: String(proposal.text || ''),
      hunks,
      ...countOps(hunks),
    };
  }

  return null;
}

/** Attach `preview` to a proposal in place, leaving everything else untouched. */
export function withPreview(proposal, context = {}) {
  if (!proposal || typeof proposal !== 'object') return proposal || null;
  if (proposal.preview) return proposal;
  const preview = previewForProposal(proposal, context);
  return preview ? { ...proposal, preview } : proposal;
}

export default { diffLines, applyPatches, previewForProposal, withPreview };
