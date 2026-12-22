/**
 * Reported SCOUT turns.
 *
 * A report is a log entry, never an action. It cannot approve a proposal, move
 * a rating, or touch review/attempt state: this module only reads the caller's
 * own persisted turn and inserts one row for owner review.
 *
 * The turn is recorded by the Scout route with the message and reply the user
 * already saw, the page kind, the problem id resolved by the server, and the
 * names of the tool/proposal events in that turn. No hidden prompt, system
 * message, context payload, history or another user's data is stored.
 */

import { sanitizeTimeline } from './scoutTimeline.js';
import { normalizeScoutQuestions } from './scoutQuestions.js';

export const SCOUT_REPORT_REASONS = Object.freeze([
  'incorrect',
  'unsafe',
  'off-topic',
  'other',
]);

export const SCOUT_REPORT_NOTE_MAX = 500;
export const SCOUT_REPORT_HOURLY_LIMIT = 10;
export const SCOUT_TURN_MAX_AGE_DAYS = 30;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export class ScoutReportError extends Error {
  constructor(status, code, message, { retryAfterSec = 0 } = {}) {
    super(message);
    this.name = 'ScoutReportError';
    this.status = status;
    this.code = code;
    this.retryAfterSec = retryAfterSec;
  }
}

const token = (value, max) => {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text ? text.slice(0, max) : null;
};

/** The page category, not the full path: a report should not carry URLs. */
export function pageKindFromPath(page) {
  const first = String(page || '')
    .replace(/^\/+/, '')
    .split(/[/?#]/)[0]
    .toLowerCase();
  const known = new Set([
    'dashboard',
    'inventory',
    'write',
    'drafts',
    'scratchpad',
    'review',
    'feedback',
    'testsolve',
    'exams',
    'problem',
    'settings',
    'inbox',
    'archive',
    'leaderboard',
  ]);
  return known.has(first) ? first : 'unknown';
}

/**
 * Only event names survive: never proposal bodies, patches, replies or context.
 * The dock displays the reply; the owner needs to know what kind of turn it was.
 */
export function turnEvents({ skill, proposal, action, refusal, sources, suggestions, timeline } = {}) {
  // The proposal payload is what makes a card usable after a reload: a memory,
  // an instruction, a filter, a figure, a patch or a draft is worth storing
  // with the turn as long as it stays small. A draft needs more room because
  // its statement and solution are what make Open in Write usable after a
  // reload; other large proposals keep only their type and offer Copy instead
  // of an Accept.
  const PAYLOAD_TYPES = new Set([
    'memory',
    'instructions',
    'inventory-filter',
    'saved-view',
    'tikz',
    'draft',
    'draft-problem',
    'problem-edit',
    'source-patch',
    'questions',
  ]);
  let payload = null;
  if (proposal && PAYLOAD_TYPES.has(proposal.type)) {
    const editFields = ['statement', 'answer', 'solution', 'tags', 'difficulty'];
    const normalizedQuestions = proposal.type === 'questions' ? normalizeScoutQuestions(proposal.questions) : null;
    let proposalJson;
    if (proposal.type === 'problem-edit') {
      // The card must survive a reload: keep the proposed fields and only the
      // matching before-values the word diff needs. Other proposal types keep
      // their compact shared projection below.
      const fields = {};
      const before = {};
      for (const field of editFields) {
        const next = proposal.fields?.[field];
        if (next === undefined || next === null) continue;
        fields[field] = next;
        if (proposal.before && proposal.before[field] !== undefined) {
          const value = proposal.before[field];
          before[field] = typeof value === 'string' ? value.slice(0, 6000) : value;
        }
      }
      const rationale = proposal.rationale ? String(proposal.rationale).slice(0, 500) : '';
      proposalJson = {
        type: 'problem-edit',
        fields,
        before,
        ...(rationale ? { rationale } : {}),
      };
      // The proposed fields are what Approve applies, so never drop the whole
      // card when a very long original draft pushes the diff data over budget.
      // Keep the fields and drop only the optional before-values instead.
      if (JSON.stringify(proposalJson).length > 32000) {
        proposalJson = {
          type: 'problem-edit',
          fields,
          before: {},
          beforeTruncated: true,
          ...(rationale ? { rationale } : {}),
        };
      }
      const targetPage = String(proposal.target?.page || '').split(/[?#]/)[0];
      if (/^\/(?:write|drafts|problem\/[^/]+\/fix)(?:\/|$)/.test(targetPage)) {
        proposalJson.target = { page: targetPage };
      }
    } else {
      proposalJson = {
        type: proposal.type,
        kind: proposal.kind,
        key: proposal.key,
        value: proposal.value,
        text: proposal.text,
        name: proposal.name,
        summary: proposal.summary,
        filters: proposal.filters,
        label: proposal.label,
        code: proposal.code,
        statement: proposal.statement,
        solution: proposal.solution,
        answer: proposal.answer,
        topic: proposal.topic,
        difficulty: proposal.difficulty,
        patches: proposal.patches,
        explanation: proposal.explanation,
        questions: normalizedQuestions?.ok ? normalizedQuestions.questions : undefined,
      };
    }
    const json = JSON.stringify(proposalJson);
    const editLimit = 40000;
    const payloadLimit = proposal.type === 'problem-edit'
      ? editLimit
      : ['draft', 'draft-problem'].includes(proposal.type)
        ? 14000
        : proposal.type === 'questions'
          ? 8000
          : 1500;
    if (json.length <= payloadLimit) payload = proposalJson;
  }
  const keptSources = (Array.isArray(sources) ? sources : [])
    .map((row) => ({
      label: token(row?.label, 40),
      title: token(row?.title, 160),
      snippet: token(row?.snippet, 200),
      // Same-origin paths only: a stored trace must never become an open
      // redirect. Problem, inventory and review destinations are produced here.
      path: /^(?:\/(?:problem|inventory|review)|https?:\/\/)/.test(String(row?.path || '')) ? token(row.path, 200) : '',
    }))
    .filter((row) => row.label || row.title);
  const keptSuggestions = (Array.isArray(suggestions) ? suggestions : [])
    .slice(0, 3)
    .map((row) => ({ label: token(row?.label, 80), message: token(row?.message, 300) }))
    .filter((row) => row.label && row.message);
  // The ordered text/tool timeline is what lets a reload show the reply between
  // the tool calls that produced it. Inputs are compacted to display fields only.
  const keptTimeline = sanitizeTimeline(timeline);
  // A navigation action is the chip that makes a refusal actionable. Keep its
  // same-origin destination with the turn so a reload does not lose the only
  // way forward. Never store an absolute, protocol-relative or backslash path.
  const rawActionPath = token(action?.path, 200);
  const unsafePath =
    !rawActionPath ||
    rawActionPath.includes('\\') ||
    [...rawActionPath].some((char) => char.charCodeAt(0) < 32);
  const actionPath =
    action?.type === 'navigate' && /^\/(?!\/)/.test(rawActionPath || '') && !unsafePath
      ? rawActionPath
      : null;
  return {
    skill: token(skill, 32),
    proposal: token(proposal?.type, 40),
    action: token(action?.type, 40),
    refusal: token(refusal, 40),
    ...(actionPath ? { actionPath } : {}),
    ...(actionPath && token(action?.label, 80) ? { actionLabel: token(action.label, 80) } : {}),
    ...(keptSources.length ? { sources: keptSources } : {}),
    ...(keptSuggestions.length ? { followUps: keptSuggestions } : {}),
    ...(keptTimeline.length ? { timeline: keptTimeline } : {}),
    ...(payload ? { payload } : {}),
  };
}

export function validateScoutReportInput(body = {}) {
  const turnId = token(body?.turnId, 64);
  if (!turnId) {
    return {
      ok: false,
      code: 'SCOUT_REPORT_TURN_REQUIRED',
      message: 'A reported turn is required.',
    };
  }

  const rawReason = body?.reason;
  const reason = rawReason == null || rawReason === ''
    ? null
    : String(rawReason).trim().toLowerCase();
  if (reason && !SCOUT_REPORT_REASONS.includes(reason)) {
    return {
      ok: false,
      code: 'SCOUT_REPORT_REASON_INVALID',
      message: 'Choose one of the listed report reasons.',
    };
  }

  const rawNote = body?.note;
  if (rawNote != null && typeof rawNote !== 'string') {
    return {
      ok: false,
      code: 'SCOUT_REPORT_NOTE_INVALID',
      message: 'The note must be text.',
    };
  }
  const note = typeof rawNote === 'string' ? rawNote.trim() : '';
  if (note.length > SCOUT_REPORT_NOTE_MAX) {
    return {
      ok: false,
      code: 'SCOUT_REPORT_NOTE_TOO_LONG',
      message: `Keep the note to ${SCOUT_REPORT_NOTE_MAX} characters or fewer.`,
    };
  }

  return { ok: true, value: { turnId, reason, note } };
}

const clip = (value, max) => String(value ?? '').slice(0, max);

/**
 * Record one completed turn. The route calls this after the reply is built and
 * before the response leaves, so the client can report exactly that turn.
 */
export async function recordScoutTurn(
  db,
  {
    userId,
    organizationId,
    problemId = null,
    pageKind = 'unknown',
    message = '',
    reply = '',
    refusalCode = null,
    events = null,
  } = {}
) {
  if (!db?.scoutTurn?.create || !userId || !organizationId) return null;
  const row = await db.scoutTurn.create({
    data: {
      userId: String(userId),
      organizationId: String(organizationId),
      problemId: problemId ? String(problemId) : null,
      pageKind: token(pageKind, 32) || 'unknown',
      message: clip(message, 4000),
      reply: clip(reply, 4000),
      refusalCode: token(refusalCode, 40),
      events: events && typeof events === 'object' && !Array.isArray(events) ? events : {},
    },
  });
  return row?.id ? String(row.id) : null;
}

/**
 * Persist a report for one of the caller's own turns.
 *
 * Ownership and age are checked server-side: a turn id from another user, or an
 * id that never existed, is indistinguishable from a missing row, and a turn
 * older than the 30-day conversation retention is gone rather than reportable.
 * The hourly count is per user *and* workspace, so reporting cannot be used to
 * flood the log from a single account.
 */
export async function createScoutReport(
  db,
  { userId, organizationId, turnId, reason = null, note = '', now = new Date() } = {}
) {
  if (!db?.scoutTurn?.findFirst || !db?.scoutReport?.create) {
    throw new ScoutReportError(500, 'SCOUT_REPORT_UNAVAILABLE', 'Reporting is unavailable.');
  }

  const turn = await db.scoutTurn.findFirst({
    where: { id: String(turnId), userId: String(userId), organizationId: String(organizationId) },
  });
  if (!turn) {
    throw new ScoutReportError(
      404,
      'SCOUT_TURN_NOT_FOUND',
      'That reply is not in your history, so it cannot be reported.'
    );
  }

  const createdAt = new Date(turn.createdAt).getTime();
  if (!Number.isFinite(createdAt) || createdAt > now.getTime() + 60 * 1000) {
    throw new ScoutReportError(404, 'SCOUT_TURN_NOT_FOUND', 'That reply is not in your history.');
  }
  if (now.getTime() - createdAt > SCOUT_TURN_MAX_AGE_DAYS * DAY_MS) {
    throw new ScoutReportError(
      410,
      'SCOUT_TURN_EXPIRED',
      'That reply is older than the saved history and can no longer be reported.'
    );
  }

  const recent = await db.scoutReport.count({
    where: {
      userId: String(userId),
      organizationId: String(organizationId),
      createdAt: { gte: new Date(now.getTime() - HOUR_MS) },
    },
  });
  if (Number(recent) >= SCOUT_REPORT_HOURLY_LIMIT) {
    throw new ScoutReportError(
      429,
      'SCOUT_REPORT_RATE_LIMITED',
      `You can send ${SCOUT_REPORT_HOURLY_LIMIT} reports an hour. Try again later.`,
      { retryAfterSec: 3600 }
    );
  }

  const duplicate = await db.scoutReport.findFirst({
    where: { turnId: String(turn.id), userId: String(userId) },
  });
  if (duplicate) {
    throw new ScoutReportError(409, 'SCOUT_REPORT_DUPLICATE', 'This reply has already been reported.');
  }

  try {
    return await db.scoutReport.create({
      data: {
        turnId: String(turn.id),
        userId: String(userId),
        organizationId: String(organizationId),
        // Snapshot what the user saw. The turn row itself is never mutated.
        problemId: turn.problemId ? String(turn.problemId) : null,
        pageKind: token(turn.pageKind, 32) || 'unknown',
        message: clip(turn.message, 4000),
        reply: clip(turn.reply, 4000),
        refusalCode: token(turn.refusalCode, 40),
        events:
          turn.events && typeof turn.events === 'object' && !Array.isArray(turn.events)
            ? turn.events
            : {},
        reason: reason || null,
        note: note || null,
      },
    });
  } catch (error) {
    // Two reports racing on the same turn: the unique (turnId, userId) index
    // decides, and the loser is told it was already reported.
    if (error?.code === 'P2002') {
      throw new ScoutReportError(409, 'SCOUT_REPORT_DUPLICATE', 'This reply has already been reported.');
    }
    throw error;
  }
}

export default {
  SCOUT_REPORT_REASONS,
  SCOUT_REPORT_NOTE_MAX,
  SCOUT_REPORT_HOURLY_LIMIT,
  SCOUT_TURN_MAX_AGE_DAYS,
  ScoutReportError,
  pageKindFromPath,
  turnEvents,
  validateScoutReportInput,
  recordScoutTurn,
  createScoutReport,
};
