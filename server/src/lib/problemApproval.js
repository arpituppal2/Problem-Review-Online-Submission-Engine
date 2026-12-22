import { decryptValue } from './security.js';

// docs/v2/APPROVAL-CONTRACT.md. The pointer pair is the only "current
// approval" state; everything else is derived from the endorsement row.

export const LEGACY_APPROVED_STAGES = new Set(['Endorsed', 'Hall of Fame']);

export const isLegacyApprovedStage = (stage) => LEGACY_APPROVED_STAGES.has(stage);

export const latestRevisionFor = (db, problemId) =>
  db.problemRevision.findFirst({
    where: { problemId },
    orderBy: { version: 'desc' },
    select: { id: true, version: true },
  });

const actorName = (user) => {
  if (!user) return null;
  const first = decryptValue(user.firstNameCiphertext, user.firstName || '');
  const last = decryptValue(user.lastNameCiphertext, user.lastName || '');
  const name = [first, last].filter(Boolean).join(' ').trim();
  return name || user.initials || null;
};

export const approvalProjection = ({ problem, latest = null }) => {
  const feedback = problem?.approvedFeedback || null;
  const revision = problem?.approvedRevision || null;
  const legacy = !problem?.approvedRevisionId && isLegacyApprovedStage(problem?.stage);

  if (!problem?.approvedRevisionId) {
    return {
      revisionId: null,
      version: null,
      isCurrent: false,
      actor: null,
      decidedAt: null,
      decision: null,
      rationale: null,
      amendedAt: null,
      legacy,
    };
  }

  return {
    revisionId: problem.approvedRevisionId,
    version: revision?.version ?? null,
    isCurrent: Boolean(latest && String(problem.approvedRevisionId) === String(latest.id)),
    actor: feedback?.user
      ? { id: feedback.user.id, name: actorName(feedback.user) }
      : null,
    decidedAt: feedback?.createdAt ?? null,
    decision: 'endorsed',
    rationale: feedback
      ? decryptValue(feedback.feedbackCiphertext, feedback.feedback || '')
      : null,
    amendedAt: feedback?.editedAt ?? null,
    legacy,
  };
};

// Endorsing an older revision is history, not a current approval.
export const applyEndorsementApproval = async (db, { problemId, feedbackId, revisionId }) => {
  if (!problemId || !feedbackId || !revisionId) return null;
  const latest = await latestRevisionFor(db, problemId);
  if (!latest || String(latest.id) !== String(revisionId)) return null;
  await db.problem.update({
    where: { id: problemId },
    data: { approvedRevisionId: latest.id, approvedFeedbackId: feedbackId },
  });
  return latest;
};

// Amend/withdraw clears the pointer pair only when the row being changed is
// still the one the problem points at. Editing another reviewer's endorsement,
// or withdrawing one that was superseded, must never move the approval to a
// different row or revision.
export const clearApprovalForFeedback = async (db, { problemId, feedbackId }) => {
  if (!problemId || !feedbackId) return 0;
  const { count } = await db.problem.updateMany({
    where: { id: problemId, approvedFeedbackId: feedbackId },
    data: { approvedRevisionId: null, approvedFeedbackId: null },
  });
  return count;
};

// Phase 3 gate. Returns a structured denial; the caller decides how to
// respond. `recordException` is only called for a reasoned override.
export const checkPinApproval = async (
  db,
  { problemId, revisionId, allowUnapproved = false, overrideReason = '' }
) => {
  const problem = await db.problem.findUnique({
    where: { id: problemId },
    select: {
      id: true,
      stage: true,
      approvedRevisionId: true,
      approvedFeedbackId: true,
    },
  });
  if (!problem) {
    return { ok: false, status: 404, code: 'ITEM_NOT_FOUND', message: 'Problem not found.' };
  }
  if (problem.approvedRevisionId && String(problem.approvedRevisionId) === String(revisionId)) {
    return { ok: true, approval: 'revision', problem };
  }

  const legacy = !problem.approvedRevisionId && isLegacyApprovedStage(problem.stage);
  const reason = String(overrideReason || '').trim();
  const details = {
    problemId,
    revisionId: revisionId || null,
    approvedRevisionId: problem.approvedRevisionId || null,
    state: legacy ? 'legacy' : problem.approvedRevisionId ? 'superseded' : 'unapproved',
  };

  if (!allowUnapproved) {
    return {
      ok: false,
      status: 409,
      code: 'APPROVAL_REQUIRED',
      message: legacy
        ? 'This problem was endorsed before revision tracking. Review the pinned revision or record an override.'
        : 'The pinned revision is not approved. Ask for an endorsement or record an override.',
      details,
    };
  }
  if (!reason) {
    return {
      ok: false,
      status: 400,
      code: 'OVERRIDE_REASON_REQUIRED',
      message: 'Give a reason before pinning an unapproved revision.',
      details,
    };
  }
  return { ok: true, approval: legacy ? 'legacy-override' : 'override', problem, overrideReason: reason, details };
};

export const recordPinException = async (
  db,
  { organizationId, examId, problemId, revisionId, actorId, reason }
) =>
  db.examPinException.create({
    data: {
      organizationId,
      examId,
      problemId,
      revisionId: revisionId || null,
      actorId,
      reason: String(reason).trim(),
    },
  });
