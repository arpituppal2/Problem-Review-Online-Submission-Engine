/**
 * Route-aware starters for an empty Scout chat.
 *
 * Each page offers work the page can actually see, capped at three so the
 * composer stays the focus. A suggestion is just a message the person could
 * have typed; pressing it sends that turn with the same page context.
 */
import { kindOf } from './possible.js';

const ITEMS = {
  problem: [
    { label: 'Audit this statement for ambiguities', message: 'Audit this statement for ambiguities, missing bounds or unclear wording.' },
    { label: 'Estimate its Elo and difficulty', message: 'Estimate the Elo rating and difficulty of this problem.' },
    { label: 'Check for duplicate ideas', message: 'Has this idea been written before in this workspace?' },
  ],
  inventory: [
    { label: 'Show topic and difficulty gaps', message: 'Show the topic and difficulty gaps in our inventory.' },
    { label: 'List Algebra drafts under 1400', message: 'List Algebra drafts under 1400 Elo.' },
    { label: 'Summarize review bottlenecks', message: 'What is waiting on review right now?' },
  ],
  home: [
    { label: 'What is waiting on review?', message: 'What is waiting on review right now?' },
    { label: 'Show topic and difficulty gaps', message: 'Show the topic and difficulty gaps in our inventory.' },
    { label: 'Take me to a problem', message: 'Take me to a problem in our inventory.' },
  ],
  exam: [
    { label: 'Audit exam balance and overlap', message: 'Audit this exam for difficulty balance and topic overlap.' },
    { label: 'Suggest a problem for the empty slot', message: 'Suggest a problem for the empty slot on this exam.' },
    { label: 'Check the TeX and compile errors', message: 'Check the TeX in this exam for compile errors.' },
  ],
  write: [
    { label: 'Check for duplicate ideas', message: 'Has this idea been written before in this workspace?' },
    { label: 'Clean up the TeX in this statement', message: 'Clean up the TeX in this statement.' },
    { label: 'Suggest a clearer variant', message: 'Make this statement clearer without changing the mathematics.' },
  ],
  review: [
    { label: 'What is left in this review?', message: 'What is left in this review?' },
    { label: 'Flag ambiguities in the statement', message: 'Audit this statement for ambiguities and missing bounds.' },
    { label: 'Summarize unresolved threads', message: 'Summarize what is still unresolved in this review.' },
  ],
  other: [
    { label: 'What can you do?', message: 'What can you do?' },
    { label: 'What problems are in our inventory?', message: 'What problems are in our inventory?' },
    { label: 'Take me to a problem', message: 'Take me to a problem in our inventory.' },
  ],
};

export function suggestionsFor(pathname, limit = 3) {
  const kind = kindOf(pathname);
  const rows = ITEMS[kind] || ITEMS.other;
  return rows.slice(0, Math.max(1, Math.min(3, limit)));
}

export function contextLabel(pathname, context = {}) {
  if (context?.problem?.displayId) return String(context.problem.displayId);
  const kind = kindOf(pathname);
  const labels = {
    problem: 'Problem',
    inventory: 'Problem Inventory',
    exam: 'Exam Builder',
    write: 'Write Problem',
    review: 'Review',
  };
  // /scout and /home are not a context worth a pill: no invented label.
  return labels[kind] || '';
}

/** Problem display code for a saved or live origin context; internal ids are a last resort. */
export function originContextCode(context = {}) {
  const display = String(
    context?.problemDisplayId || context?.problem?.displayId || context?.displayId || ''
  ).trim();
  if (display) return display;
  const page = String(context?.page || '');
  const pageCode = page.match(/^\/problem\/([^/?#]+)/i)?.[1];
  if (pageCode) {
    let decoded = pageCode;
    try { decoded = decodeURIComponent(pageCode); } catch { /* keep raw segment */ }
    if (/^[A-Za-z]{1,4}-?\d{1,6}$/.test(decoded)) return decoded;
  }
  return String(context?.problemId || context?.problem?.id || '').trim();
}

/** Token used to open the problem preview; accepts an internal id or a display code. */
export function originContextPeekToken(context = {}) {
  const pageCode = String(context?.page || '').match(/^\/problem\/([^/?#]+)/i)?.[1] || '';
  let decodedPageCode = pageCode;
  try { decodedPageCode = decodeURIComponent(pageCode); } catch { /* keep raw segment */ }
  return String(
    context?.problemId ||
      context?.problem?.id ||
      decodedPageCode ||
      context?.problemDisplayId ||
      context?.problem?.displayId ||
      context?.displayId ||
      ''
  ).trim();
}

/** Internal route that opens the page a saved user message came from. */
export function originContextPath(context = {}) {
  const rawPage = String(context?.page || '').trim();
  if (rawPage.startsWith('/') && !rawPage.startsWith('//')) {
    const page = rawPage.split(/[?#]/)[0];
    if (/^\/problem\/[^/]+(?:\/fix)?$/i.test(page)) return rawPage;
    if (page !== '/scout' && page !== '/home' && page !== '/dashboard') return rawPage;
  }
  const token = originContextPeekToken(context);
  if (token && (context?.problemId || context?.problem?.id || context?.problemDisplayId || context?.problem?.displayId || context?.displayId)) {
    return `/problem/${encodeURIComponent(token)}`;
  }
  return '';
}

/** Router state that reopens the saved draft in Write Problem. */
export function originContextState(context = {}) {
  const page = String(context?.page || '').split(/[?#]/)[0];
  const draftId = String(context?.draft?.draftId || '').trim();
  if (page === '/write' && context?.draft?.draftSaved === true && draftId) {
    return { draftTransferId: draftId };
  }
  return null;
}

/** Quiet label saved or live origin context; a problem code needs no "Problem" suffix. */
export function originContextLabel(context = {}) {
  return originContextCode(context) || contextLabel(String(context?.page || ''), context);
}

export default suggestionsFor;
