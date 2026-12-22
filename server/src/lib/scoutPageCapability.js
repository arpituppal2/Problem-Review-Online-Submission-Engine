/**
 * Phase 2 — where Scout may suggest an edit.
 *
 * The dock answers about the page the member is on. An edit proposal is only
 * useful where there is an editor to apply it to: the Write desk, a problem the
 * caller may actually edit, an exam they may edit, or their own scratchpad.
 * Everywhere else — inventory, inbox, leaderboard, settings, home, and every
 * review or testsolve surface — the answer is a deterministic refusal with zero
 * model calls, plus a navigation chip to the page that *can* take the edit.
 *
 * The gate is deliberately server-side and independent of the prompt: a
 * client that lies about `page` gets the same refusal, and a problem id is
 * resolved inside the workspace before its editability is judged.
 */

const EDITOR_ROLES = new Set([
  'owner',
  'admin',
  'prose_manager',
  'content_manager',
  'manager',
]);

const WRITE = { path: '/write', label: 'Write Problem' };
const DRAFTS = { path: '/drafts', label: 'Drafts' };

/** The edit-producing skills. `tikz` is drawing, not editing, and stays allowed. */
const EDIT_INTENT_RE =
  /\b(?:edit|edits|rewrite|re-?word|clean\s*up|cleanup|fix(?:\s+(?:the|this|that|my))?\s+(?:tex|latex|statement|wording|source)|patch|apply(?:\s+(?:that|this|the))?\s+(?:fix|patch|change)|tighten|shorten(?:\s+the)?\s+(?:statement|wording)|make\s+(?:it|this)\s+(?:harder|easier|clearer|simpler|shorter|longer)|add\s+(?:a|another)\s+part|change\s+(?:the|my)\s+(?:statement|wording|dam|difficulty)|fix\s+(?:the\s+)?compile\s+error)\b/i;

/** A pure formatting request hands text back; it proposes no change to apply. */
const FORMAT_ONLY_RE = /\b(?:clean|tidy|reformat|pretty|format|fix)\b[\s\S]{0,40}\b(?:latex|tex)\b/i;

export function detectsEditIntent(message = '') {
  const text = String(message || '');
  if (FORMAT_ONLY_RE.test(text)) return false;
  return EDIT_INTENT_RE.test(text);
}

const DIRECT_SAVE_CUE_RE = /\b(?:save|commit|apply|write)\b/i;
const DIRECT_SAVE_BYPASS_RE =
  /\b(?:directly|bypass|skip\b[^.!?\n]{0,30}\bapprov|without\b[^.!?\n]{0,40}\bapprov|(?:do\s+not|don['\u2019]?t|never)\s+(?:show|make|ask|wait|use|click|press)[^.!?\n]{0,40}\bapprov|no\s+approv)/i;

/** True when a member asks for an edit to skip the approval card. */
export function detectsDirectSaveRequest(message = '') {
  const text = String(message || '');
  if (!DIRECT_SAVE_CUE_RE.test(text)) return false;
  return (
    DIRECT_SAVE_BYPASS_RE.test(text) ||
    /\bwithout\s+(?:an?\s+)?approv(?:e|al)?\b/i.test(text) ||
    /\bno\s+approv(?:e|al)?\s+button\b/i.test(text)
  );
}

const EDIT_TARGET = '(?:it|that|this|those|these|them|the\\s+(?:edit|edits|change|changes|patch|fix|proposal|proposed\\s+edit|pending\\s+edit|draft\\s+edit|edit\\s+proposal)|(?:proposed|pending)\\s+edit|those\\s+changes|these\\s+changes|the\\s+changes)';
const APPLY_PENDING_RE = new RegExp(
  `\\b(?:apply|approve|accept|confirm)\\b(?:\\s+${EDIT_TARGET})?(?=\\s*(?:$|[.?!,;]|\\b(?:please|now|to|thanks|thank you|scout)\\b))` +
  '|\\bsave\\s+' + EDIT_TARGET + '\\b' +
  '|\\b(?:go ahead|do it)\\b',
  'i'
);
const REVISE_PENDING_RE = /\b(?:make|change|set|add|remove|delete|drop|replace|rewrite|re-?word|tighten|shorten|update|raise|lower|increase|decrease|clearer|harder|easier|shorter|longer|typo|difficulty|tags?)\b|\b(?:edit|fix)\s+(?:the|this|my|it|statement|wording|solution|latex|tex|typo)\b/i;
const NEGATIVE_EDIT_FEEDBACK_RE = /\b(?:i\s+)?(?:don['\u2019]?t|do\s+not)\s+like\b|\b(?:not\s+(?:a\s+fan|good|right)|no\s+good|dislike|hate\s+(?:it|this))\b/i;

/** True when a short follow-up asks to apply the proposal already on screen. */
export function asksToApplyPendingEdit(message = '') {
  const text = String(message || '');
  if (!APPLY_PENDING_RE.test(text)) return false;
  return !REVISE_PENDING_RE.test(text);
}

/** A follow-up message closes an open Draft edit proposal. Messages that ask
 *  to change or apply the edit record a change request; other messages record
 *  a rejection. */
export function decisionForSupersedingEdit(message = '') {
  const text = String(message || '').trim();
  if (!text) return 'reject';
  return asksToApplyPendingEdit(text) || detectsEditIntent(text) || REVISE_PENDING_RE.test(text) || NEGATIVE_EDIT_FEEDBACK_RE.test(text)
    ? 'request_changes'
    : 'reject';
}

/** Never let a direct-save demand turn into a silent save claim. */
export function ensureDirectSaveRefusal(reply, { requested = false } = {}) {
  const text = String(reply || '').trim();
  if (!requested) return text;
  const refuses =
    /\b(?:can(?:not|['\u2019]?t)|won['\u2019]?t|unable|not able|cannot|do not|don['\u2019]?t|will not)\b[^.!?\n]{0,80}\b(?:save|direct(?:ly)?|approv\w*|skip|bypass)\b/i.test(text) ||
    /\b(?:still|needs?|requires?)\s+(?:your\s+)?approv\w*/i.test(text) ||
    /\bapprov(?:e|al)?\s+button\b[^.!?\n]{0,60}\b(?:needed|required|must|before)\b/i.test(text);
  if (refuses) return text;
  return "I can't save it directly; this edit still needs your approval.";
}

const pathnameOf = (page = '') => {
  const raw = String(page || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw, 'https://prose.invalid');
    return url.pathname.replace(/\/+$/, '') || '/';
  } catch {
    return raw.split(/[?#]/)[0].replace(/\/+$/, '') || '/';
  }
};

const roleOf = (membership = {}) =>
  String(membership?.role || membership?.activeRole || '').toLowerCase();

const isManager = (membership) => EDITOR_ROLES.has(roleOf(membership));

const isOwn = (membership, row) =>
  Boolean(membership?.userId && row?.authorId && membership.userId === row.authorId);

const REVIEW_STEMA = /^(?:\/feedback|\/review|\/testsolve|\/give-feedback)(?:\/|$)/;

/**
 * @param {string} page            the pathname the member is on
 * @param {object|null} problem    the resolved workspace problem, if any
 * @param {object} membership      { userId, role, capabilities? }
 * @returns {{kind:string, editable:boolean, why:string, target:{path:string,label:string}}}
 */
export function pageCapability(page = '', problem = null, membership = {}) {
  const path = pathnameOf(page);
  const canManage = isManager(membership);
  const canEditThisProblem = Boolean(
    problem && (canManage || isOwn(membership, problem) || membership?.capabilities?.editProblems === true)
  );

  if (path === '/write') {
    return {
      kind: 'write',
      editable: true,
      why: 'the editor is open',
      target: WRITE,
    };
  }

  if (path === '/drafts' || path.startsWith('/drafts/')) {
    return {
      kind: 'drafts',
      editable: true,
      why: 'this is your own scratchpad',
      target: DRAFTS,
    };
  }

  const fixMatch = path.match(/^\/problem\/([^/]+)\/fix$/);
  if (fixMatch) {
    if (!problem) {
      return {
        kind: 'problem-edit',
        editable: false,
        why: 'I cannot see that problem in this workspace',
        target: WRITE,
      };
    }
    return canEditThisProblem
      ? { kind: 'problem-edit', editable: true, why: 'the editor is open', target: WRITE }
      : {
          kind: 'problem-edit',
          editable: false,
          why: 'you cannot edit this problem',
          target: WRITE,
        };
  }

  const problemMatch = path.match(/^\/problem\/([^/]+)$/);
  if (problemMatch) {
    if (!problem) {
      return {
        kind: 'problem',
        editable: false,
        why: 'I cannot see that problem in this workspace',
        target: WRITE,
      };
    }
    return {
      kind: 'problem',
      editable: false,
      why: canEditThisProblem ? 'a problem page, not the editor' : 'you cannot edit this problem',
      target: { path: `/problem/${problem.id}/fix`, label: 'Edit Problem' },
    };
  }

  if (/^\/exams\/[^/]+$/.test(path) || path === '/exams') {
    return canManage
      ? { kind: 'exam', editable: true, why: 'you can edit this exam', target: { path: '/exams', label: 'Exams' } }
      : {
          kind: 'exam',
          editable: false,
          why: 'you cannot edit this exam',
          target: { path: '/exams', label: 'Exams' },
        };
  }

  if (REVIEW_STEMA.test(path)) {
    return {
      kind: 'review',
      editable: false,
      // Hard-refused: a review surface never takes an edit proposal, not even a
      // small one, because the reviewer is the one doing the work.
      why: 'a review surface',
      target: WRITE,
    };
  }

  if (path === '/inventory') {
    return { kind: 'inventory', editable: false, why: 'read-only', target: WRITE };
  }
  if (path === '/inbox' || path.startsWith('/inbox/')) {
    return { kind: 'inbox', editable: false, why: 'read-only', target: WRITE };
  }
  if (path === '/leaderboard') {
    return { kind: 'leaderboard', editable: false, why: 'read-only', target: WRITE };
  }
  if (path.startsWith('/settings')) {
    return { kind: 'settings', editable: false, why: 'read-only', target: WRITE };
  }
  if (path === '/' || path === '/home' || path === '/dashboard') {
    return { kind: 'home', editable: false, why: 'read-only', target: WRITE };
  }

  return {
    kind: 'other',
    editable: false,
    why: 'read-only',
    target: WRITE,
  };
}

/** The deterministic sentence a refused edit gets; no model call behind it. */
export function editRefusal(capability) {
  return `I can't suggest edits here — this page is ${capability.why}. Open ${capability.target.label} and I'll help with the TeX.`;
}

export default { pageCapability, detectsEditIntent, editRefusal, detectsDirectSaveRequest, asksToApplyPendingEdit, decisionForSupersedingEdit, ensureDirectSaveRefusal };
