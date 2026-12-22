/**
 * Deterministic answers about *who* and *where*.
 *
 * "Who am I", "what org is this", "what problem is this" and "which exam am I
 * editing" are questions about the session, not about mathematics. The model has
 * no account row and no scoped context beyond what the turn already resolved, so
 * asking it is how a workspace name, a role or a problem code gets invented. The
 * answers below are built from the same server-resolved values the rest of the
 * turn uses — `identity` (the authenticated membership and its workspace) and
 * `ctx` (the scoped context `scopeScoutContext` returned) — and nothing else.
 *
 * When a value is not in view the answer says so. There is no guessing and no
 * placeholder id: a wrong code is worse than "I don't have that in view".
 *
 * Every branch runs before the model, next to the refusals, so none of these
 * questions costs a provider call.
 */

const INTENTS = [
  [
    'who',
    /\b(?:who\s+am\s+i|who'?s\s+(?:this|asking)|what'?s\s+my\s+name|what\s+is\s+my\s+name|what'?s\s+my\s+role|what\s+is\s+my\s+role|which\s+account\s+am\s+i|what\s+account\s+am\s+i\s+(?:in|signed\s+in\s+(?:to|as)))\b/i,
  ],
  [
    'org',
    /\b(?:(?:what|which)\s+(?:org|organi[sz]ation|workspace|team)\s+(?:is\s+this|are\s+we\s+in|am\s+i\s+in|are\s+we\s+signed\s+in\s+to)|(?:what|which)\s+(?:org|organi[sz]ation|workspace)\s+am\s+i\s+(?:in|signed\s+in\s+to)|(?:what|which)\s+(?:org|organi[sz]ation|workspace)\s+are\s+we\s+(?:in|signed\s+in\s+to))\b/i,
  ],
  [
    'problem',
    /\b(?:what|which)\s+problem\s+(?:is\s+this|is\s+in\s+view|is\s+open|am\s+i\s+(?:looking\s+at|editing|viewing|reviewing|on))\b/i,
  ],
  [
    'exam',
    /\b(?:what|which)\s+(?:exam|paper|booklet)\s+(?:is\s+this|am\s+i\s+(?:editing|building|looking\s+at|on))\b/i,
  ],
  [
    'draft',
    /\b(?:what|which)\s+draft\s+(?:is\s+this|am\s+i\s+(?:editing|working\s+on))\b/i,
  ],
];

/** The kind of identity question this is, or null. */
export function detectIdentityIntent(message) {
  const text = String(message || '');
  for (const [kind, pattern] of INTENTS) {
    if (pattern.test(text)) return kind;
  }
  return null;
}

const ROLE_LABELS = Object.freeze({
  owner: 'Owner',
  admin: 'Admin',
  director: 'Director',
  manager: 'Manager',
  'prose_manager': 'Manager',
  member: 'Member',
  reviewer: 'Reviewer',
  writer: 'Writer',
});

const roleLabel = (role) => ROLE_LABELS[String(role || '').toLowerCase()] || '';

/** "an Admin", "a Member" — an unlabelled role contributes nothing. */
const withArticle = (label) => (label ? `${/^[aeiou]/i.test(label) ? 'an' : 'a'} ${label}` : '');

const oneLine = (value, max = 120) =>
  String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/**
 * The display name for this session, read only when the question needs it.
 * `db` is passed in so the module has no import cycle with the route.
 */
export async function displayNameFor(db, identity) {
  if (identity?.name) return String(identity.name);
  if (!identity?.userId || typeof db?.user?.findUnique !== 'function') return '';
  const row = await db.user.findUnique({
    where: { id: identity.userId },
    select: { firstName: true, lastName: true },
  });
  return [row?.firstName, row?.lastName].filter(Boolean).join(' ').trim();
}

/**
 * The answer for one identity question.
 *
 * Returns `{ kind, reply, allowedIds }`. `allowedIds` is the one id the answer
 * is allowed to name (the problem in view); nothing else is ever printed, so a
 * fabricated code cannot survive the egress check.
 */
export function identityAnswer(kind, { identity, ctx = {}, name = '' } = {}) {
  const who = identity || {};
  const workspace = oneLine(who.workspace, 80);
  const role = withArticle(roleLabel(who.role));
  const named = oneLine(name, 80);

  if (kind === 'who') {
    if (named && workspace) {
      return {
        kind,
        reply: `You're ${named}${role ? `, ${role}` : ''}, signed in to ${workspace}.`,
        allowedIds: [],
      };
    }
    if (named) return { kind, reply: `You're ${named}, signed in to this workspace.`, allowedIds: [] };
    if (workspace) {
      return {
        kind,
        reply: `I don't have your name in view, but you're signed in to ${workspace}${role ? ` as ${role}` : ''}.`,
        allowedIds: [],
      };
    }
    return { kind, reply: "I don't have your account in view.", allowedIds: [] };
  }

  if (kind === 'org') {
    if (workspace) {
      return {
        kind,
        reply: `This workspace is ${workspace}${role ? `, and you're signed in as ${role}` : ''}.`,
        allowedIds: [],
      };
    }
    return { kind, reply: "I don't have a workspace in view.", allowedIds: [] };
  }

  if (kind === 'problem') {
    const problem = ctx?.problem;
    if (problem?.displayId) {
      const meta = [problem.stage, problem.eloRating ? `~${Math.round(problem.eloRating)} Elo` : '']
        .filter(Boolean)
        .join(', ');
      const statement = oneLine(problem.latex, 120);
      return {
        kind,
        reply: `This is ${problem.displayId}${meta ? ` — ${meta}` : ''}${statement ? `: “${statement}”` : '.'}`,
        allowedIds: [String(problem.id)],
      };
    }
    if (problem?.id) {
      return {
        kind,
        reply: "There's a problem in view, but I don't have its code. Open it from the inventory to see the code.",
        allowedIds: [String(problem.id)],
      };
    }
    return { kind, reply: "I don't have a problem in view. Open one, or give me its code (like NW-0002).", allowedIds: [] };
  }

  if (kind === 'exam') {
    const exam = ctx?.exam;
    const examName = oneLine(exam?.name || exam?.title, 80);
    if (examName) return { kind, reply: `This is ${examName}.`, allowedIds: [] };
    if (exam?.examId) {
      return { kind, reply: "I can see an exam editor is open, but I don't have its name in view.", allowedIds: [] };
    }
    return { kind, reply: "I don't have an exam in view.", allowedIds: [] };
  }

  if (kind === 'draft') {
    const latex = oneLine(ctx?.draft?.latex, 120);
    if (latex) return { kind, reply: `You have an unsaved draft in the editor: “${latex}”`, allowedIds: [] };
    return { kind, reply: "I don't have a draft in view. Open Drafts or start one in the editor.", allowedIds: [] };
  }

  return null;
}

export default { detectIdentityIntent, identityAnswer, displayNameFor };
