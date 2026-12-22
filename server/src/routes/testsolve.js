import express from 'express';
import { sendError } from '../lib/apiError.js';
import prisma from '../lib/db.js';
import { authenticate } from '../middleware/auth.js';
import { canAdministerContent, getCurrentOrganization } from '../lib/organization.js';
import { canEditExam, canViewExam } from '../lib/examAccess.js';
import {
  serializeProblem,
  serializeExam,
  serializeExamsolveOverall,
  serializeExamsolveResponse,
  testsolveOverallSecureData,
  testsolveResponseSecureData,
} from '../lib/secureRecords.js';
import { pinnedOrLive, readEncrypted } from '../lib/security.js';

const router = express.Router();

const parseOptionalInt = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
};

const parseOptionalTimeMinutes = (value) => {
  const parsed = parseOptionalInt(value);
  if (parsed === null) return null;
  return Math.max(0, Math.min(1440, parsed));
};

/* ── Build ordered problem list ──────────────────────────────────── */
const buildOrderedProblems = (assignments) => {
  if (!assignments || assignments.length === 0) return [];
  return assignments.map((a) => {
    const latex =
      pinnedOrLive(a.pinnedContent, a.problem || {}, 'latex', 'latexCiphertext') || '';
    return {
      slotIndex: a.slotIndex,
      sectionIndex: a.sectionIndex,
      problemId: a.problemId,
      latex,
      assignmentId: a.id,
      pinnedVersion: a.pinnedVersion,
      pinnedRevisionId: a.pinnedRevisionId,
    };
  });
};

/* ── Build slot labels from sections ────────────────────────────── */
const buildSlotLabels = (test) => {
  const sections = Array.isArray(test.sections) && test.sections.length > 0 ? test.sections : null;

  if (!sections) {
    // Fallback to old numSets/questionsPerSet
    const numSets = parseInt(test.numSets || 1, 10);
    const qps = parseInt(test.questionsPerSet || 10, 10);
    const estSets = parseInt(test.estimationSets || 0, 10);
    return (index) => {
      const normalCount = numSets * qps;
      if (index >= normalCount) {
        return estSets === 1 ? 'Extra' : `Extra ${index - normalCount + 1}`;
      }
      return numSets <= 1 ? `Q${index + 1}` : `S${Math.floor(index / qps) + 1}.${(index % qps) + 1}`;
    };
  }

  // Build labels from sections
  const labelMap = {};
  let globalIdx = 0;
  sections.forEach((sec) => {
    const count = parseInt(sec.slotCount) || 1;
    for (let i = 0; i < count; i++) {
      labelMap[globalIdx] = sec.name ? `${sec.name} ${i + 1}` : `Q${globalIdx + 1}`;
      globalIdx++;
    }
  });

  return (index) => labelMap[index] || `Q${index + 1}`;
};

/* ── Delete with review data ────────────────────────────────────── */
const deleteTestWithReviewData = async (examId) => {
  const sessions = await prisma.testsolveSession.findMany({
    where: { examId },
    select: { id: true },
  });
  const sessionIds = sessions.map((s) => s.id);
  const operations = [
    sessionIds.length
      ? prisma.testsolveProblemResponse.deleteMany({ where: { sessionId: { in: sessionIds } } })
      : null,
    sessionIds.length
      ? prisma.testsolveOverall.deleteMany({ where: { sessionId: { in: sessionIds } } })
      : null,
    prisma.testsolveSession.deleteMany({ where: { examId } }),
    prisma.officialPlacement.updateMany({ where: { examId }, data: { examId: null } }),
    prisma.examProblem.deleteMany({ where: { examId } }),
    prisma.examComment.deleteMany({ where: { examId } }),
    prisma.exam.delete({ where: { id: examId } }),
  ].filter(Boolean);
  await prisma.$transaction(operations);
};

/* ═══════════════════════════════════════════════════════════════════
   ROUTES
═══════════════════════════════════════════════════════════════════ */

/* ── GET /invitations ───────────────────────────────────────────── */
// The invitation prompt reads the same rows the exam's handoff created. Only
// the invitee's current organization is visible, and a password is returned
// only to the person who was invited.
router.get('/invitations', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const invites = await prisma.testsolveInvite.findMany({
      where: {
        organizationId: organization.id,
        userId: req.userId,
        acceptedAt: null,
        exam: {
          organizationId: organization.id,
          isLocked: true,
          testsolveStatus: 'active',
        },
      },
      select: {
        id: true,
        createdAt: true,
        exam: {
          select: {
            id: true,
            name: true,
            nameCiphertext: true,
            timeLimit: true,
            testsolvePassword: true,
            testsolvePasswordCiphertext: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });
    res.set('Cache-Control', 'private, no-store');
    res.json(
      invites.map((invite) => ({
        id: invite.id,
        examId: invite.exam.id,
        examName: readEncrypted(invite.exam, 'name', 'nameCiphertext') || 'Test-solve',
        timeLimit: invite.exam.timeLimit || 60,
        password: readEncrypted(invite.exam, 'testsolvePassword', 'testsolvePasswordCiphertext') || '',
        createdAt: invite.createdAt,
      }))
    );
  } catch (error) {
    console.error('Fetch testsolve invitations error:', error);
    sendError(res, 500, 'FAILED_TO_FETCH_TESTSOLVE_INVITATIONS', 'Could not load test-solve invitations.');
  }
});

/* ── GET /available ─────────────────────────────────────────────── */
router.get('/available', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const tests = await prisma.exam.findMany({
      where: {
        organizationId: organization.id,
        testsolveStatus: 'active',
        isLocked: true,
        // Testsolve is an internal invitation stage, not a workspace-wide
        // directory. A guessed exam ID/password is not an invitation.
        testsolveInvites: { some: { organizationId: organization.id, userId: req.userId } },
      },
      select: {
        id: true,
        name: true,
        nameCiphertext: true,
        competition: true,
        competitionCiphertext: true,
        description: true,
        descriptionCiphertext: true,
        roundType: true,
        roundName: true,
        timeLimit: true,
        testsolveVersion: true,
        sections: true,
        numSets: true,
        questionsPerSet: true,
        estimationSets: true,
        authorId: true,
        _count: { select: { examProblemAssignments: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json(tests.map(serializeExam));
  } catch (error) {
    console.error('Fetch available sets error:', error);
    sendError(res, 500, 'FAILED_TO_FETCH_AVAILABLE_SETS', 'Failed to fetch available sets');
  }
});

/* ── POST /start ────────────────────────────────────────────────── */
router.post('/start', authenticate, async (req, res) => {
  try {
    const { examId, password, solverName } = req.body;
    if (!examId || !password)
      return sendError(res, 400, 'SET_AND_PASSWORD_ARE_REQUIRED', 'Set and password are required.');
    if (!solverName || !solverName.trim())
      return sendError(res, 400, 'YOUR_NAME_IS_REQUIRED', 'Your name is required.');
    const cleanSolverName = solverName.trim();

    const test = await prisma.exam.findUnique({
      where: { id: examId },
      include: {
        examProblemAssignments: {
          include: {
            problem: { select: { id: true, latex: true, latexCiphertext: true } },
          },
          orderBy: [{ sectionIndex: 'asc' }, { slotIndex: 'asc' }],
        },
      },
    });
    if (!test) return sendError(res, 404, 'SET_NOT_FOUND', 'Set not found.');

    const organization = await getCurrentOrganization(prisma, req.userId);
    if (test.organizationId !== organization.id) {
      return sendError(res, 404, 'SET_NOT_FOUND', 'Set not found.');
    }
    const invite = await prisma.testsolveInvite.findFirst({
      where: { examId: test.id, organizationId: organization.id, userId: req.userId },
      select: { id: true },
    });
    if (!invite)
      return sendError(
        res,
        403,
        'TESTSOLVE_INVITE_REQUIRED',
        'Open the invitation from Notifications to testsolve this set.'
      );
    if (!test.isLocked)
      return sendError(
        res,
        400,
        'THIS_SET_IS_NOT_CURRENTLY_LOCKED_FOR_VALIDATION',
        'This set is not currently locked for validation.'
      );
    if (test.testsolveStatus !== 'active')
      return sendError(
        res,
        400,
        'VALIDATION_IS_NOT_CURRENTLY_ACTIVE_FOR_THIS_SET',
        'Validation is not currently active for this set.'
      );

    const safeTest = serializeExam(test, { includeTestsolvePassword: true });
    if (safeTest.testsolvePassword !== password)
      return sendError(res, 401, 'INCORRECT_PASSWORD', 'Incorrect password.');

    // Opening the paper accepts the invitation, so the prompt can stop
    // asking. The Dashboard task remains until a submitted session exists.
    await prisma.testsolveInvite.updateMany({
      where: { examId, organizationId: organization.id, userId: req.userId, acceptedAt: null },
      data: { acceptedAt: new Date() },
    });

    // Find or create session
    let session = await prisma.testsolveSession.findFirst({
      where: {
        examId,
        userId: req.userId,
        solverName: cleanSolverName,
        examVersion: test.testsolveVersion,
        submittedAt: null,
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!session) {
      session = await prisma.testsolveSession.create({
        data: { examId, userId: req.userId, solverName: cleanSolverName, examVersion: test.testsolveVersion },
      });
    }

    // Build ordered problem list from pre-fetched examProblemAssignments
    const orderedProblems = buildOrderedProblems(test.examProblemAssignments);
    const getSlotLabel = buildSlotLabels(test);

    res.json({
      sessionId: session.id,
      solverName: cleanSolverName,
      examId: test.id,
      problems: orderedProblems.map((p) => ({
        ...p,
        label: getSlotLabel(p.slotIndex),
      })),
      timeLimit: test.timeLimit,
      startedAt: session.createdAt,
      testName: safeTest.name,
      description: safeTest.description,
      slotLabels: orderedProblems.map((_, i) => getSlotLabel(i)),
    });
  } catch (error) {
    console.error('Start validation session error:', error);
    sendError(res, 500, 'FAILED_TO_START_VALIDATION_SESSION', 'Failed to start validation session');
  }
});

/* ── GET /session/:sessionId ───────────────────────────────────── */
// A local draft is not proof of continuing access to its exam. Recheck the
// current workspace, invitation and exam version before returning statements.
router.get('/session/:sessionId', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const session = await prisma.testsolveSession.findFirst({
      where: { id: req.params.sessionId, userId: req.userId, exam: { organizationId: organization.id } },
      include: {
        exam: {
          include: {
            examProblemAssignments: {
              include: { problem: { select: { id: true, latex: true, latexCiphertext: true } } },
              orderBy: [{ sectionIndex: 'asc' }, { slotIndex: 'asc' }],
            },
          },
        },
      },
    });
    if (!session) return sendError(res, 404, 'SESSION_NOT_FOUND', 'Session not found.');
    const test = session.exam;
    const invite = await prisma.testsolveInvite.findFirst({
      where: { examId: test.id, organizationId: organization.id, userId: req.userId },
      select: { id: true },
    });
    if (!invite) return sendError(res, 403, 'TESTSOLVE_INVITE_REQUIRED', 'An active invitation is required.');
    if (session.submittedAt || !test.isLocked || test.testsolveStatus !== 'active' || session.examVersion !== test.testsolveVersion) {
      return sendError(res, 409, 'SESSION_UNAVAILABLE', 'This test-solve session is no longer active.');
    }
    const safeTest = serializeExam(test);
    const problems = buildOrderedProblems(test.examProblemAssignments);
    const getSlotLabel = buildSlotLabels(test);
    res.set('Cache-Control', 'private, no-store');
    return res.json({
      sessionId: session.id, examId: test.id, solverName: session.solverName,
      problems: problems.map((problem, index) => ({ ...problem, label: getSlotLabel(index) })),
      timeLimit: test.timeLimit, startedAt: session.createdAt,
      testName: safeTest.name, description: safeTest.description,
    });
  } catch (error) {
    console.error('Resume validation session error:', error);
    return sendError(res, 500, 'FAILED_TO_RESUME_VALIDATION_SESSION', 'Failed to resume validation session');
  }
});

/* ── POST /session/:sessionId/submit ────────────────────────────── */
router.post('/session/:sessionId/submit', authenticate, async (req, res) => {
  try {
    const { responses, overall } = req.body;
    const session = await prisma.testsolveSession.findUnique({
      where: { id: req.params.sessionId },
      include: {
        exam: {
          select: {
            id: true,
            organizationId: true,
            isLocked: true,
            testsolveStatus: true,
            testsolveVersion: true,
            examProblemAssignments: {
              select: { problemId: true, slotIndex: true, sectionIndex: true },
              orderBy: [{ sectionIndex: 'asc' }, { slotIndex: 'asc' }],
            },
          },
        },
      },
    });
    if (!session) return sendError(res, 404, 'SESSION_NOT_FOUND', 'Session not found.');
    if (session.userId !== req.userId) return sendError(res, 403, 'NOT_YOUR_SESSION', 'Not your session.');

    const organization = await getCurrentOrganization(prisma, req.userId);
    if (session.exam?.organizationId !== organization.id) {
      return sendError(res, 404, 'SESSION_NOT_FOUND', 'Session not found.');
    }
    const invite = await prisma.testsolveInvite.findFirst({
      where: { examId: session.exam.id, organizationId: organization.id, userId: req.userId },
      select: { id: true },
    });
    if (!invite) return sendError(res, 403, 'TESTSOLVE_INVITE_REQUIRED', 'An active invitation is required.');
    if (!session.exam.isLocked || session.exam.testsolveStatus !== 'active' || session.examVersion !== session.exam.testsolveVersion) {
      return sendError(res, 409, 'SESSION_UNAVAILABLE', 'This test-solve session is no longer active.');
    }

    const assignments = session.exam?.examProblemAssignments || [];
    if (!Array.isArray(responses) || responses.length !== assignments.length) {
      return sendError(res, 400, 'INVALID_RESPONSES', 'Submit one response for each problem.');
    }
    const used = new Set();
    const normalizedResponses = [];
    for (const a of assignments) {
      const matches = responses.map((response, index) => ({ response, index })).filter(({ response }) =>
        response && Number(response.slotIndex) === a.slotIndex &&
        (response.sectionIndex == null || Number(response.sectionIndex) === a.sectionIndex) &&
        (response.problemId == null || response.problemId === a.problemId)
      );
      if (matches.length !== 1 || used.has(matches[0].index)) {
        return sendError(res, 400, 'INVALID_RESPONSES', 'Responses must identify each problem unambiguously.');
      }
      const { response: r, index } = matches[0];
      used.add(index);
      normalizedResponses.push({
        sessionId: req.params.sessionId,
        problemId: a.problemId,
        slotIndex: a.slotIndex,
        ...testsolveResponseSecureData({ answer: r.answer || '', workArea: r.workArea || '', comment: r.comment || '' }),
        issueTags: Array.isArray(r.issueTags) ? r.issueTags : [],
        flagged: !!r.flagged,
        timeMinutes: parseOptionalTimeMinutes(r.timeMinutes),
      });
    }

    const overallData = overall ? {
      ...testsolveOverallSecureData({
        generalComments: overall.generalComments || '',
        difficultyNotes: overall.difficultyNotes || '',
        techniqueNotes: overall.techniqueNotes || '',
        reworkNotes: overall.reworkNotes || '',
      }),
      finalRating: overall.finalRating || 'needs_work',
    } : null;

    const saved = await prisma.$transaction(async (tx) => {
      // Claim the still-open session first. Concurrent submits cannot overwrite it.
      const claim = await tx.testsolveSession.updateMany({
        where: { id: req.params.sessionId, userId: req.userId, submittedAt: null },
        data: { submittedAt: new Date() },
      });
      if (claim.count !== 1) return false;
      await tx.testsolveProblemResponse.deleteMany({ where: { sessionId: req.params.sessionId } });
      if (normalizedResponses.length) await tx.testsolveProblemResponse.createMany({ data: normalizedResponses });
      if (overallData) {
        await tx.testsolveOverall.upsert({
          where: { sessionId: req.params.sessionId },
          create: { sessionId: req.params.sessionId, ...overallData },
          update: overallData,
        });
      }
      return true;
    });
    if (!saved) return sendError(res, 409, 'SESSION_ALREADY_SUBMITTED', 'This test-solve has already been submitted.');
    res.json({ ok: true });
  } catch (error) {
    console.error('Submit validation session error:', error);
    sendError(res, 500, 'FAILED_TO_SUBMIT_VALIDATION_SESSION', 'Failed to submit validation session');
  }
});

/* ── GET /results/:examId ───────────────────────────────────────── */
router.get('/results/:examId', authenticate, async (req, res) => {
  try {
    const { examId } = req.params;

    const test = await prisma.exam.findUnique({
      where: { id: examId },
      include: {
        examProblemAssignments: {
          include: {
            problem: { select: { id: true, latex: true, latexCiphertext: true } },
          },
          orderBy: [{ sectionIndex: 'asc' }, { slotIndex: 'asc' }],
        },
      },
    });
    if (!test) return sendError(res, 404, 'SET_NOT_FOUND', 'Set not found.');

    const organization = await getCurrentOrganization(prisma, req.userId);
    if (test.organizationId && test.organizationId !== organization.id) {
      return sendError(res, 404, 'SET_NOT_FOUND', 'Set not found.');
    }
    if (!canViewExam({ exam: test, userId: req.userId, membership: req.activeMembership, organization })) {
      return sendError(res, 404, 'SET_NOT_FOUND', 'Set not found.');
    }

    // Build ordered slots from examProblemAssignments
    let orderedSlots = buildOrderedProblems(test.examProblemAssignments);
    if (orderedSlots.length === 0) {
      // Fallback for old slots data
      const slots = Array.isArray(test.slots) ? test.slots : [];
      const problemIds = slots.map((s) => s?.problemId).filter(Boolean);
      const problems =
        problemIds.length > 0
          ? await prisma.problem.findMany({
              where: { id: { in: problemIds } },
              select: { id: true, latex: true, latexCiphertext: true },
            })
          : [];
      const problemMap = {};
      problems.forEach((p) => {
        problemMap[p.id] = serializeProblem(p);
      });
      orderedSlots = slots.map((s, i) => ({
        slotIndex: i,
        sectionIndex: 0,
        problemId: s?.problemId || null,
        latex: s?.problemId ? problemMap[s.problemId]?.latex || null : null,
      }));
    }

    // Fetch sessions
    const sessions = await prisma.testsolveSession.findMany({
      where: { examId },
      orderBy: { createdAt: 'desc' },
      include: {
        problemResponses: { orderBy: { slotIndex: 'asc' } },
        overall: true,
      },
    });

    const getSlotLabel = buildSlotLabels(test);
    // Results are shown to exam authors who may not be allowed to see other
    // authors' solutions. The exam source fields can contain the master LaTeX
    // and legacy slot payloads, so they do not belong in this response.
    const safeTest = serializeExam(test);
    delete safeTest.slots;
    delete safeTest.packetConfig;
    if (Array.isArray(safeTest.examProblemAssignments)) {
      safeTest.examProblemAssignments = safeTest.examProblemAssignments.map((assignment) => {
        const problem = assignment.problem ? { ...assignment.problem } : assignment.problem;
        if (problem) {
          delete problem.solution;
          delete problem.answer;
          delete problem.notes;
          delete problem.sourceNotes;
        }
        return { ...assignment, problem, pinnedContent: undefined };
      });
    }

    res.json({
      test: safeTest,
      sessions: sessions.map((s) => ({
        ...s,
        overall: serializeExamsolveOverall(s.overall),
        problemResponses: s.problemResponses.map(serializeExamsolveResponse),
        responses: s.problemResponses.map(serializeExamsolveResponse),
      })),
      slots: orderedSlots.map((s, i) => ({ ...s, label: getSlotLabel(i) })),
    });
  } catch (error) {
    console.error('Fetch validation results error:', error);
    sendError(res, 500, 'FAILED_TO_FETCH_RESULTS', 'Failed to fetch results');
  }
});

/* ── DELETE /tests/:examId ──────────────────────────────────────── */
router.delete('/tests/:examId', authenticate, async (req, res) => {
  try {
    const { examId } = req.params;
    const test = await prisma.exam.findUnique({
      where: { id: examId },
      select: { id: true, organizationId: true, authorId: true, access: true },
    });
    if (!test) return sendError(res, 404, 'SET_NOT_FOUND', 'Set not found.');
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (test.organizationId && test.organizationId !== organization.id) {
      return sendError(res, 404, 'SET_NOT_FOUND', 'Set not found.');
    }
    if (!canEditExam({ exam: test, userId: req.userId, membership: req.activeMembership, organization })) {
      return sendError(
        res,
        403,
        'ONLY_THE_AUTHOR_OR_AN_EDITOR_CAN_DELETE_THIS_SET',
        'Only the author or someone with edit access can delete this set.'
      );
    }
    await deleteTestWithReviewData(examId);
    res.json({ success: true });
  } catch (error) {
    console.error('Delete set from validation error:', error);
    sendError(res, 500, 'FAILED_TO_DELETE_SET', 'Failed to delete set.');
  }
});

/* ── DELETE /session/:sessionId ─────────────────────────────────── */
router.delete('/session/:sessionId', authenticate, async (req, res) => {
  try {
    if (!canAdministerContent(req.activeMembership)) return sendError(res, 403, 'ADMIN_ONLY', 'Admin only.');
    const organization = await getCurrentOrganization(prisma, req.userId);
    const session = await prisma.testsolveSession.findFirst({
      where: { id: req.params.sessionId, exam: { organizationId: organization.id } },
    });
    if (!session) return sendError(res, 404, 'SESSION_NOT_FOUND', 'Session not found.');
    await prisma.testsolveProblemResponse.deleteMany({ where: { sessionId: req.params.sessionId } });
    await prisma.testsolveOverall.deleteMany({ where: { sessionId: req.params.sessionId } });
    await prisma.testsolveSession.delete({ where: { id: req.params.sessionId } });
    res.json({ ok: true });
  } catch (error) {
    console.error('Delete validation session error:', error);
    sendError(res, 500, 'FAILED_TO_DELETE_SESSION', 'Failed to delete session');
  }
});

export default router;
