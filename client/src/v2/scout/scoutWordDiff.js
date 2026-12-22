/**
 * Word-level diff for Draft edit proposals.
 *
 * Small edits (a typo, one changed phrase) render inline with a short context
 * window and ellipses for unchanged text. Large rewrites (more than 45% of
 * the words changed) fall back to the full before/after block.
 */

export const WORD_DIFF_CONTEXT = 4;
export const WORD_DIFF_FULL_RATIO = 0.45;
const MAX_LCS_CELLS = 250_000;

const wordsOf = (text) => String(text ?? '').match(/\S+/g) || [];

const mergeOps = (ops) => {
  const merged = [];
  for (const op of ops) {
    if (!op.words.length) continue;
    const last = merged[merged.length - 1];
    if (last && last.type === op.type) last.words.push(...op.words);
    else merged.push({ type: op.type, words: [...op.words] });
  }
  return merged;
};

const lcsOps = (a, b) => {
  const N = a.length;
  const M = b.length;
  const dp = Array.from({ length: N + 1 }, () => new Uint32Array(M + 1));
  for (let i = N - 1; i >= 0; i -= 1) {
    for (let j = M - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j]
        ? dp[i + 1][j + 1] + 1
        : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < N && j < M) {
    if (a[i] === b[j]) {
      ops.push({ type: 'same', words: [a[i]] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: 'del', words: [a[i]] });
      i += 1;
    } else {
      ops.push({ type: 'add', words: [b[j]] });
      j += 1;
    }
  }
  while (i < N) {
    ops.push({ type: 'del', words: [a[i]] });
    i += 1;
  }
  while (j < M) {
    ops.push({ type: 'add', words: [b[j]] });
    j += 1;
  }
  return mergeOps(ops);
};

/* Prefix/suffix fallback for very long fields so one typo still stays small. */
const prefixSuffixOps = (a, b) => {
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const ops = [];
  if (prefix) ops.push({ type: 'same', words: a.slice(0, prefix) });
  const removed = a.slice(prefix, a.length - suffix);
  const added = b.slice(prefix, b.length - suffix);
  if (removed.length) ops.push({ type: 'del', words: removed });
  if (added.length) ops.push({ type: 'add', words: added });
  if (suffix) ops.push({ type: 'same', words: a.slice(a.length - suffix) });
  return mergeOps(ops);
};

/* Patience-style anchors for long fields: unique shared words split the field
   into small segments, so two distant typos still get two compact changes. */
const uniqueAnchors = (a, b) => {
  const posA = new Map();
  const dupA = new Set();
  a.forEach((word, index) => {
    if (posA.has(word)) dupA.add(word);
    else posA.set(word, index);
  });
  const posB = new Map();
  const dupB = new Set();
  b.forEach((word, index) => {
    if (posB.has(word)) dupB.add(word);
    else posB.set(word, index);
  });
  const candidates = [];
  for (const [word, aIndex] of posA) {
    if (dupA.has(word) || dupB.has(word) || !posB.has(word)) continue;
    candidates.push([aIndex, posB.get(word)]);
  }
  candidates.sort((x, y) => x[0] - y[0]);
  const tails = [];
  const prev = new Array(candidates.length).fill(-1);
  for (let i = 0; i < candidates.length; i += 1) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (candidates[tails[mid]][1] < candidates[i][1]) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const anchors = [];
  let cursor = tails.length ? tails[tails.length - 1] : -1;
  while (cursor >= 0) {
    anchors.push(candidates[cursor]);
    cursor = prev[cursor];
  }
  anchors.reverse();
  return anchors;
};

const segmentOps = (a, b) =>
  a.length * b.length > MAX_LCS_CELLS ? prefixSuffixOps(a, b) : lcsOps(a, b);

const anchoredOps = (a, b) => {
  const anchors = uniqueAnchors(a, b);
  if (!anchors.length) return prefixSuffixOps(a, b);
  const ops = [];
  let ai = 0;
  let bi = 0;
  const pushSegment = (aEnd, bEnd) => {
    const segA = a.slice(ai, aEnd);
    const segB = b.slice(bi, bEnd);
    if (segA.length || segB.length) ops.push(...segmentOps(segA, segB));
  };
  for (const [aIndex, bIndex] of anchors) {
    pushSegment(aIndex, bIndex);
    ops.push({ type: 'same', words: [a[aIndex]] });
    ai = aIndex + 1;
    bi = bIndex + 1;
  }
  pushSegment(a.length, b.length);
  return mergeOps(ops);
};

export function compactSegments(ops, context = WORD_DIFF_CONTEXT) {
  const segments = [];
  ops.forEach((op, index) => {
    if (op.type !== 'same') {
      segments.push({ type: op.type, text: op.words.join(' ') });
      return;
    }
    const words = op.words;
    const hasPrev = index > 0;
    const hasNext = index < ops.length - 1;
    if (!hasPrev && !hasNext) {
      segments.push({ type: 'same', text: words.join(' ') });
    } else if (!hasPrev) {
      // Leading unchanged context: keep the words nearest the first change.
      const kept = words.slice(-context);
      segments.push({
        type: 'same',
        text: `${words.length > kept.length ? '… ' : ''}${kept.join(' ')}`,
      });
    } else if (!hasNext) {
      // Trailing unchanged context: keep the words nearest the last change.
      const kept = words.slice(0, context);
      segments.push({
        type: 'same',
        text: `${kept.join(' ')}${words.length > kept.length ? ' …' : ''}`,
      });
    } else if (words.length <= context * 2 + 1) {
      segments.push({ type: 'same', text: words.join(' ') });
    } else {
      segments.push({
        type: 'same',
        text: `${words.slice(0, context).join(' ')} … ${words.slice(-context).join(' ')}`,
      });
    }
  });
  return segments;
}

export function computeWordDiff(before = '', after = '') {
  const a = wordsOf(before);
  const b = wordsOf(after);
  const ops = a.length * b.length > MAX_LCS_CELLS
    ? anchoredOps(a, b)
    : lcsOps(a, b);
  const changedWords = ops
    .filter((op) => op.type !== 'same')
    .reduce((sum, op) => sum + op.words.length, 0);
  const sameWords = ops
    .filter((op) => op.type === 'same')
    .reduce((sum, op) => sum + op.words.length, 0);
  const totalWords = Math.max(a.length, b.length);
  // Count a replacement once: compare unchanged words with the longer side
  // instead of adding both the deleted and the added copy to changedWords.
  const ratio = totalWords ? Math.max(0, 1 - sameWords / totalWords) : 0;
  const useCompact =
    changedWords > 0 &&
    a.length > 0 &&
    b.length > 0 &&
    ratio <= WORD_DIFF_FULL_RATIO;
  return {
    ops,
    segments: useCompact ? compactSegments(ops) : [],
    changedWords,
    totalWords,
    ratio,
    useCompact,
  };
}

export default computeWordDiff;
