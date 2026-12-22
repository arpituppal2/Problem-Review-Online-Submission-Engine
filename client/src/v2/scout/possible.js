/**
 * What Scout can be asked from the page in view.
 *
 * A chip is a real turn sent with the page context. "What is left in this
 * review?" on the dashboard, or "Clean up the TeX" with no statement in view,
 * asks a skill for something the page does not have. Each rule below names the
 * pages where the skill has something to read; a chip that matches a rule is
 * shown only on those pages. A chip no rule claims — a navigation or a general
 * question — is possible anywhere. A list is also capped at three: the chips
 * sit above the composer and must never push it out of view.
 */

export const SUGGESTION_LIMIT = 3;

const pathOf = (pathname) => String(pathname || '/').split('?')[0].split('#')[0];
const segments = (pathname) => pathOf(pathname).split('/').filter(Boolean);

const kindOf = (pathname) => {
  const parts = segments(pathname);
  const first = parts[0] || '';
  if (['review', 'feedback', 'testsolve', 'give-feedback'].includes(first)) return 'review';
  if (first === 'problem' && parts[1]) return parts[2] === 'fix' ? 'exam-fix' : 'problem';
  if (first === 'exams') return 'exam';
  if (['inventory', 'browse', 'problems'].includes(first)) return 'inventory';
  if (['write', 'drafts', 'scratchpad'].includes(first)) return 'write';
  if (['home', 'dashboard'].includes(first) || !first) return 'home';
  if (first === 'inbox') return 'inbox';
  return 'other';
};

const hasStatement = (context) =>
  Boolean(String(context?.draft?.latex || context?.latex || '').trim());

const RULES = [
  // Everything that reads an exam: its paper, its slots, its source.
  {
    id: 'exam',
    re: /\b(?:exam|paper|round|slots?|booklet|packet)\b/i,
    on: (kind) => kind === 'exam' || kind === 'exam-fix',
  },
  // A compile fix reads the paper's own source.
  {
    id: 'compile',
    re: /\b(?:compile|compiler|build\s+error)\b/i,
    on: (kind, context) => kind === 'exam' || kind === 'exam-fix' || Boolean(context?.exam?.source),
  },
  // "What should I review next?" is the dashboard's queue question.
  {
    id: 'queue',
    re: /\b(?:what\s+should\s+i\s+review|review\s+next|waiting\s+on\s+review|review\s+queue)\b/i,
    on: (kind) => kind === 'home' || kind === 'inbox' || kind === 'inventory' || kind === 'review',
  },
  // A review brief or notation under review lock needs a review in view.
  {
    id: 'review',
    re: /\b(?:what\s+is\s+left|left\s+in\s+this\s+review|notation|no\s+hints?)\b/i,
    on: (kind) => kind === 'review' || kind === 'problem',
  },
  // Cleanup, diagrams and drafts need a statement or a draft to work on.
  {
    id: 'statement',
    re: /\b(?:tex|latex|diagram|figure|tikz|clean\s*up|tidy)\b/i,
    on: (kind, context) => kind === 'write' || kind === 'problem' || hasStatement(context),
  },
  {
    id: 'draft',
    re: /\b(?:turn\s+(?:an?\s+idea|this|my\s+notes)|into\s+a\s+(?:full\s+|draft\s+)?problem|draft\s+a\s+problem|new\s+problem)\b/i,
    on: (kind) => kind === 'write',
  },
  // "Has this idea been written before?" searches the bank for a match.
  {
    id: 'idea',
    re: /\b(?:written\s+before|already\s+exist|duplicate|similar)\b/i,
    on: (kind) => kind === 'write' || kind === 'inventory',
  },
  // Saved filters and views open the inventory.
  {
    id: 'filter',
    re: /\b(?:filter|saved\s+view|saved\s+filter|view)\b/i,
    on: (kind) => kind === 'inventory',
  },
  // An Elo appeal belongs to the problem it rates.
  {
    id: 'appeal',
    re: /\b(?:appeal)\b/i,
    on: (kind) => kind === 'problem' || kind === 'review',
  },
];

const textOf = (suggestion) =>
  `${suggestion?.label || ''} ${suggestion?.message || ''}`.trim();

/** True when the page in view has what this chip would ask for. */
export function suggestionPossible(suggestion, pathname, context = {}) {
  const text = textOf(suggestion);
  if (!text) return false;
  const kind = kindOf(pathname);
  for (const rule of RULES) {
    if (rule.re.test(text)) return rule.on(kind, context || {});
  }
  return true;
}

/**
 * The chips a page can carry: filtered to what the page makes possible,
 * de-duplicated by label, in the order given, and never more than three.
 */
export function possibleSuggestions(suggestions, pathname, context = {}, limit = SUGGESTION_LIMIT) {
  const rows = (Array.isArray(suggestions) ? suggestions : []).filter(
    (row) => row && (row.label || row.message) && suggestionPossible(row, pathname, context)
  );
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const key = String(row.label || row.message).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
    if (out.length >= limit) break;
  }
  return out;
}

export { kindOf };
export default possibleSuggestions;
