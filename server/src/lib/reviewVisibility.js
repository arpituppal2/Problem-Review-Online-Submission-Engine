/**
 * Blind-review visibility.
 *
 * A problem's solution and answer become readable by its author or by a member
 * who has submitted their own attempt. Other reviewers' work still requires a
 * filed review. Capability
 * flags such as `seeSolutions` never widen this: the plan makes blind review a
 * data rule, so every serializer has to ask this module rather than deciding
 * for itself.
 */

export const isProblemAuthor = (problem, userId) =>
  Boolean(problem && userId && String(problem.authorId) === String(userId));

/**
 * @param {object} args
 * @param {object} args.problem           row with at least `authorId`
 * @param {string} args.userId            the authenticated caller
 * @param {boolean} [args.hasSubmittedReview] the caller has a Feedback row here
 * @param {boolean} [args.hasSubmittedAttempt] the caller has a ReviewAttempt here
 * @returns {boolean}
 */
export const canSeeSolution = ({
  problem,
  userId,
  hasSubmittedReview = false,
  hasSubmittedAttempt = false,
}) => {
  if (!problem || !userId) return false;
  if (isProblemAuthor(problem, userId)) return true;
  return Boolean(hasSubmittedReview || hasSubmittedAttempt);
};

/**
 * Remove every field that would reveal the answer, the solution, or another
 * reviewer's reasoning. Missing keys are fine; callers use the result directly.
 */
export const redactProblem = (
  serialized,
  {
    problem,
    userId,
    hasSubmittedReview = false,
    hasSubmittedAttempt = false,
    // Workspace managers can audit the review thread without receiving the
    // answer or solution. Ordinary reviewers still have to file their own
    // review before reading other reviewers' work.
    canReadReviews = false,
  }
) => {
  if (!serialized) return serialized;
  const next = { ...serialized };
  // Author notes are private to the author even after someone reviews: they
  // often quote the solution, and no reviewer workflow needs them.
  if (!isProblemAuthor(problem, userId)) {
    delete next.notes;
    delete next.sourceNotes;
  }
  if (canSeeSolution({ problem, userId, hasSubmittedReview, hasSubmittedAttempt })) {
    // Seeing the key after an attempt is not permission to read every other
    // reviewer's work. That thread opens only after this reviewer files too.
    if (!hasSubmittedReview && !isProblemAuthor(problem, userId) && !canReadReviews) {
      next.feedbacks = [];
    }
    return next;
  }
  delete next.answer;
  delete next.solution;
  if (Array.isArray(next.feedbacks) && !canReadReviews) next.feedbacks = [];
  next.solutionHidden = true;
  return next;
};

/**
 * Redact an exam payload (detail, candidates, exports) using one submitted-id
 * set. `examAuthorId` is the exam's author, not a problem's author: an exam
 * editor who did not write a slotted problem still sees its solution only when
 * they wrote that problem or reviewed it.
 */
export const redactExamPayload = (
  payload,
  { userId, examAuthorId = null, submittedProblemIds = new Set(), canEditExam = false }
) => {
  if (!payload || typeof payload !== 'object') return payload;
  const redactAssignmentProblem = (problem, assignment) => {
    if (!problem) return problem;
    return redactProblem(problem, {
      problem: { authorId: problem.authorId },
      userId,
      hasSubmittedReview: submittedProblemIds.has(String(problem.id ?? assignment?.problemId)),
    });
  };

  const next = { ...payload };
  // The master LaTeX and legacy slot rows are the PDF source; they can quote
  // solutions and answers. The exam author and anyone with edit rights for the
  // exam receive them so the builder cannot mistake a redacted response for an
  // empty document and overwrite the saved source. Other viewers stay redacted.
  const canReadSource =
    Boolean(canEditExam) ||
    Boolean(examAuthorId && userId && String(examAuthorId) === String(userId));
  if (!canReadSource) {
    delete next.packetConfig;
    delete next.slots;
  }
  if (Array.isArray(next.problems)) {
    next.problems = next.problems.map((problem) => redactAssignmentProblem(problem));
  }
  if (Array.isArray(next.examProblemAssignments)) {
    next.examProblemAssignments = next.examProblemAssignments.map((assignment) => ({
      ...assignment,
      problem: redactAssignmentProblem(assignment.problem, assignment),
      pinnedContent: assignment.pinnedContent
        ?          redactProblem(assignment.pinnedContent, {
            problem: {
              authorId:
                assignment.pinnedContent.authorId ??
                assignment.problem?.authorId ??
                assignment.authorId,
            },
            userId,
            hasSubmittedReview: submittedProblemIds.has(String(assignment.problemId)),
          })
        : assignment.pinnedContent,
    }));
  }
  // Legacy `slots` rows predate `examProblemAssignments`, but they can carry
  // pinned answer/solution text. Keep the source shape for the exam author
  // while applying the same blind-review rule to each slot.
  if (Array.isArray(next.slots)) {
    const byProblemId = new Map(
      (next.examProblemAssignments || []).map((assignment) => [
        String(assignment.problemId),
        assignment,
      ])
    );
    next.slots = next.slots.map((slot) => {
      if (!slot || typeof slot !== 'object') return slot;
      const problemId = String(slot?.problemId || slot?.id || '');
      const assignment = byProblemId.get(problemId);
      const problem = assignment?.problem || slot || {};
      const args = {
        problem: { authorId: problem.authorId ?? slot?.authorId },
        userId,
        hasSubmittedReview: submittedProblemIds.has(problemId),
      };
      const safeSlot = redactProblem(slot, args);
      if (slot?.pinnedContent) {
        safeSlot.pinnedContent = redactProblem(slot.pinnedContent, {
          ...args,
          problem: {
            authorId:
              slot.pinnedContent.authorId ?? problem.authorId ?? slot.authorId,
          },
        });
      }
      return safeSlot;
    });
  }
  return next;
};

/** A list row (search result, inventory row, Scout candidate). */
export const redactProblemRow = (row, { userId, submittedProblemIds = new Set() }) =>
  redactProblem(row, {
    problem: { authorId: row?.authorId },
    userId,
    hasSubmittedReview: submittedProblemIds.has(String(row?.id ?? row?.problemId)),
  });

/** Scout context may be a bare array or `{ problems | candidates | rows }`. */
export const redactScoutContext = (context, args) => {
  if (Array.isArray(context)) return context.map((row) => redactProblemRow(row, args));
  if (!context || typeof context !== 'object') return context;
  const next = { ...context };
  for (const key of ['problems', 'candidates', 'rows']) {
    if (Array.isArray(next[key])) next[key] = next[key].map((row) => redactProblemRow(row, args));
  }
  return next;
};

/** Which of these problems has this user already reviewed? One query. */
export const submittedProblemIds = async (db, problemIds, userId) => {
  const ids = [...new Set((problemIds || []).filter(Boolean).map(String))];
  if (!ids.length || !userId) return new Set();
  const rows = await db.feedback.findMany({
    where: { problemId: { in: ids }, userId },
    select: { problemId: true },
  });
  return new Set(rows.map((row) => String(row.problemId)));
};
