/**
 * Shared draft normalisation for Scout's non-agentic draft cards.
 * Drafts stay text the member opens in Write; nothing here saves anything.
 */

export const DRAFT_TOPICS = Object.freeze(['Algebra', 'Geometry', 'Combinatorics', 'Number Theory', 'Other']);

export function normalizeDraftTopic(value) {
  const hit = DRAFT_TOPICS.find((topic) => topic.toLowerCase() === String(value || '').trim().toLowerCase());
  return hit || 'Other';
}

export function normalizeDraftDifficulty(value) {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n)) return 5;
  return Math.min(10, Math.max(1, n));
}

/**
 * A statement is prose with mathematics in it, not one `\text{}` run: a model
 * that wraps the whole sentence renders as literal backslashes on the problem
 * page. A draft with no maths at all is unwrapped to plain text; anything with
 * a dollar, a display block or an environment is left exactly as written.
 */
export function plainDraftStatement(statement = '') {
  const text = String(statement || '');
  if (!text.trim()) return text;
  if (/[$]|\\\[|\\\(|\\begin\{/.test(text)) return text;
  let plain = text;
  for (let pass = 0; pass < 4; pass += 1) {
    const next = plain.replace(/\\(?:text|textrm|textbf)\{([^{}]*)\}/g, '$1');
    if (next === plain) break;
    plain = next;
  }
  return plain.trim();
}

/**
 * An answer belongs in the answer field, never at the end of the statement: a
 * reviewer reading the statement must not be handed the key. The marker is
 * LaTeX (`\textbf{Answer: }`), which no problem statement uses as content.
 */
export function stripEmbeddedAnswer(statement = '') {
  const text = String(statement || '');
  const marker = text.search(/\\(?:textbf|textit|text)\s*\{\s*(?:final\s+)?answer\s*:?\s*\}/i);
  if (marker === -1) return text;
  return text.slice(0, marker).replace(/[\s\\]+$/, '').trim();
}

export default { DRAFT_TOPICS, normalizeDraftTopic, normalizeDraftDifficulty, plainDraftStatement, stripEmbeddedAnswer };
