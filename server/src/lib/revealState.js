/**
 * Server-recorded answer/solution reveal state.
 *
 * The client can name the problem, but only the server's reveal endpoint marks
 * that the member actually opened Answer or Solution. The map is scoped to the
 * account, workspace and problem with a bounded session lifetime; it is never
 * read from a request body.
 */
const TTL_MS = 6 * 60 * 60 * 1000;
const revealed = new Map();

const keyOf = (userId, organizationId, problemId, field) =>
  `${String(userId || '')}:${String(organizationId || '')}:${String(problemId || '')}:${field}`;
const prune = (key) => {
  const entry = revealed.get(key);
  if (entry && Date.now() - entry > TTL_MS) {
    revealed.delete(key);
    return false;
  }
  return Boolean(entry);
};

export function markRevealed(userId, organizationId, problemId, fields = ['answer', 'solution']) {
  if (!userId || !organizationId || !problemId) return;
  for (const field of Array.isArray(fields) ? fields : [fields]) {
    if (field !== 'answer' && field !== 'solution') continue;
    revealed.set(keyOf(userId, organizationId, problemId, field), Date.now());
  }
  if (revealed.size > 20_000) {
    const now = Date.now();
    for (const [key, at] of revealed) if (now - at > TTL_MS) revealed.delete(key);
  }
}

export function isRevealed(userId, organizationId, problemId, field) {
  if (!userId || !organizationId || !problemId) return false;
  return prune(keyOf(userId, organizationId, problemId, field));
}

export function clearRevealedForTest() {
  revealed.clear();
}

export default { markRevealed, isRevealed };
