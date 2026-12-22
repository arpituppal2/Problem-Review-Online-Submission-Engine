import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { sendError } from '../lib/apiError.js';
import prisma, { privilegedDb } from '../lib/db.js';
import { authenticate } from '../middleware/auth.js';
import {
  canAdministerContent,
  getCurrentOrganization,
  hasPermission,
} from '../lib/organization.js';
import { uploadProof, downloadProof } from '../lib/storage.js';
import {
  serializeExam,
  serializeExamComment,
  serializeExamsolveOverall,
  serializeExamsolveResponse,
  serializeProblem,
  serializeUser,
  examCommentSecureData,
  examSecureData,
} from '../lib/secureRecords.js';
import { assertPlanAllows, assertPlanAllowsExport } from '../lib/billing.js';
import { cleanArchiveTags } from '../lib/archiveTags.js';
import { searchExamCandidateProblems } from '../lib/scoutSkills.js';
import { redactExamPayload, redactProblemRow, submittedProblemIds } from '../lib/reviewVisibility.js';
import { findProblemByLocator } from '../lib/problemIds.js';
import { checkPinApproval, latestRevisionFor, recordPinException } from '../lib/problemApproval.js';
import { decryptPinnedContent, readEncrypted } from '../lib/security.js';
import { examLeadIds, normalizeLeadIds } from '../lib/examLeads.js';
import {
  closeScoutFindingsForProblems,
  scoutAuditResetFields,
} from '../lib/scoutProblemAudit.js';
import {
  canCommentExam as canCommentExamRecord,
  canEditExam as canEditExamRecord,
  canManageExamAccess,
  canViewExam as canViewExamRecord,
  examViewerAccess,
  normalizeExamAccess,
  serializeExamAccess,
} from '../lib/examAccess.js';

const router = express.Router();

/* ── Custom front page (WS7.9) ──────────────────────────────────────────
   One image/PDF per exam, shown at the top of the compiled printout.
   Bytes live in Supabase Storage (private bucket) with a local-disk
   fallback; the key embeds the org + exam id so the download route can
   org-scope without an extra lookup. */
const FRONT_DIR = path.join(process.cwd(), 'uploads', 'front-pages');
const frontUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
});
const FRONT_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'application/pdf']);
const sanitizeFrontName = (name = 'front') =>
  String(name)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 80) || 'front';

router.post('/:id/front-page', frontUpload.single('file'), async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const exam = await prisma.exam.findFirst({ where: { id: req.params.id, organizationId: organization.id } });
    if (!exam) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found.');
    if (!(await canEdit(req.params.id, req.userId, req.activeMembership))) {
      return sendError(res, 403, 'ONLY_THE_AUTHOR_OR_AN_ADMIN_CAN_EDIT_THIS_EXAM', 'Only the author or an admin can edit this exam.');
    }
    if (!req.file) return sendError(res, 400, 'FILE_REQUIRED', 'Choose an image or PDF for the front page.');
    if (!FRONT_TYPES.has(req.file.mimetype)) {
      return sendError(res, 400, 'FILE_TYPE_REJECTED', 'Only images (PNG, JPEG, WebP) and PDFs are accepted.');
    }
    const fileId = crypto.randomUUID();
    const name = sanitizeFrontName(req.file.originalname);
    const key = path.posix.join('front-pages', organization.id, exam.id, `${fileId}__${name}`);
    const stored = await uploadProof(key, req.file.buffer, req.file.mimetype);
    if (!stored) {
      const dir = path.join(FRONT_DIR, organization.id, exam.id);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${fileId}__${name}`), req.file.buffer);
    }
    const frontPage = { key, name, size: req.file.size, kind: req.file.mimetype };
    await prisma.exam.update({
      where: { id: exam.id },
      data: { frontPage, revision: { increment: 1 }, updatedBy: req.userId },
    });
    res.json({ frontPage });
  } catch (error) {
    console.error('Front-page upload error:', error);
    sendError(res, 500, 'FRONT_PAGE_UPLOAD_FAILED', 'Could not save the front page.');
  }
});

router.delete('/:id/front-page', async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const exam = await prisma.exam.findFirst({ where: { id: req.params.id, organizationId: organization.id } });
    if (!exam) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found.');
    if (!(await canEdit(req.params.id, req.userId, req.activeMembership))) {
      return sendError(res, 403, 'ONLY_THE_AUTHOR_OR_AN_ADMIN_CAN_EDIT_THIS_EXAM', 'Only the author or an admin can edit this exam.');
    }
    await prisma.exam.update({
      where: { id: exam.id },
      data: { frontPage: null, revision: { increment: 1 }, updatedBy: req.userId },
    });
    res.json({ frontPage: null });
  } catch (error) {
    sendError(res, 500, 'FRONT_PAGE_REMOVE_FAILED', 'Could not remove the front page.');
  }
});

router.get('/:id/front-page', async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const exam = await prisma.exam.findFirst({
      where: { id: req.params.id, organizationId: organization.id },
      select: { frontPage: true },
    });
    const fp = exam?.frontPage;
    if (!fp?.key) return sendError(res, 404, 'FRONT_PAGE_NOT_FOUND', 'No front page is set.');
    const key = fp.key;
    const buf = await downloadProof(key);
    if (buf) {
      res.setHeader('Content-Type', fp.kind || 'application/octet-stream');
      return res.send(buf);
    }
    const disk = path.join(FRONT_DIR, organization.id, exam.id, path.basename(key));
    if (fs.existsSync(disk)) {
      res.setHeader('Content-Type', fp.kind || 'application/octet-stream');
      return fs.createReadStream(disk).pipe(res);
    }
    return sendError(res, 404, 'FRONT_PAGE_NOT_FOUND', 'Front page not found.');
  } catch (error) {
    sendError(res, 500, 'FRONT_PAGE_DOWNLOAD_FAILED', 'Could not load the front page.');
  }
});

// ── Collaborative editing: revision claim (Phase 2) ─────────────────────
// Field-edit endpoints claim the monotonic revision atomically before writing;
// lifecycle endpoints check (but do not bump) it. A client that sends its
// last-seen `baseRevision` is rejected with 409 STALE_REVISION when the exam
// has moved past it. Omitting `baseRevision` (legacy client) passes through.
const parseBaseRevision = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const n = parseInt(value, 10);
  return Number.isInteger(n) ? n : NaN;
};

const claimExamRevision = async (examId, userId, baseRevision) => {
  const base = parseBaseRevision(baseRevision);
  if (Number.isNaN(base)) return { ok: false, error: 'INVALID_BASE_REVISION' };
  if (base === null) {
    // Legacy client — no optimistic concurrency; bump + record writer only.
    await prisma.exam.update({
      where: { id: examId },
      data: { revision: { increment: 1 }, updatedBy: userId },
    });
    return { ok: true, revision: null };
  }
  const claimed = await prisma.exam.updateMany({
    where: { id: examId, revision: base },
    data: { revision: { increment: 1 }, updatedBy: userId },
  });
  if (claimed.count === 0) {
    const current = await prisma.exam.findUnique({
      where: { id: examId },
      select: { revision: true },
    });
    return {
      ok: false,
      error: current ? 'STALE_REVISION' : 'EXAM_NOT_FOUND',
      currentRevision: current ? current.revision : null,
    };
  }
  return { ok: true, revision: base + 1 };
};

const checkExamRevision = async (examId, baseRevision) => {
  const base = parseBaseRevision(baseRevision);
  if (Number.isNaN(base)) return { ok: false, error: 'INVALID_BASE_REVISION' };
  if (base === null) return { ok: true };
  const current = await prisma.exam.findUnique({
    where: { id: examId },
    select: { revision: true },
  });
  if (!current) return { ok: false, error: 'EXAM_NOT_FOUND' };
  if (base < current.revision) {
    return { ok: false, error: 'STALE_REVISION', currentRevision: current.revision };
  }
  return { ok: true };
};

// Shared: turn a claim/check failure into the right HTTP response. Returns
// true if an error was sent (caller should stop), false to continue.
const sendRevisionError = (res, result) => {
  if (result.ok) return false;
  if (result.error === 'STALE_REVISION') {
    sendError(
      res,
      409,
      'STALE_REVISION',
      'This exam was edited by someone else. Refresh to see the latest changes before continuing.',
      { currentRevision: result.currentRevision }
    );
    return true;
  }
  if (result.error === 'INVALID_BASE_REVISION') {
    sendError(res, 400, 'INVALID_BASE_REVISION', 'baseRevision must be a whole number.');
    return true;
  }
  if (result.error === 'EXAM_NOT_FOUND') {
    sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');
    return true;
  }
  return false;
};

// ── Exam revision history (Phase 4) ──────────────────────────────────────
// Mirrors ProblemRevision: every content mutation records who changed what, so
// the builder can show a GitHub-style history.
const normField = (v) => {
  if (v === undefined || v === null || v === '') return '';
  if (Array.isArray(v) || typeof v === 'object') return JSON.stringify(v);
  return String(v);
};

const diffFields = (before, after, fields) => {
  const changes = {};
  for (const f of fields) {
    if (after[f] === undefined) continue;
    if (normField(before?.[f]) !== normField(after?.[f])) {
      changes[f] = { old: before?.[f] ?? null, new: after?.[f] ?? null };
    }
  }
  return changes;
};

const slotMap = (assignments) =>
  (assignments || []).map((a) => `${a.sectionIndex}.${a.slotIndex}=${a.problemId}`).sort();

const recordExamRevision = async (examId, userId, changes) => {
  if (!changes || Object.keys(changes).length === 0) return;
  const last = await prisma.examRevision.findFirst({
    where: { examId },
    orderBy: { version: 'desc' },
    select: { version: true },
  });
  // A delta is not a version. Store the complete printable document beside
  // it so History can show the source for ordinary edits and slot moves, not
  // only revisions that happened to include packetConfig.
  const current = await prisma.exam.findUnique({
    where: { id: examId },
    select: {
      name: true,
      nameCiphertext: true,
      competition: true,
      competitionCiphertext: true,
      description: true,
      descriptionCiphertext: true,
      sections: true,
      preamble: true,
      documentKind: true,
      packetConfig: true,
      frontPage: true,
      timeLimit: true,
      lifecycle: true,
    },
  });
  const safe = current ? serializeExam(current) : null;
  const snapshot = safe
    ? {
        name: safe.name,
        competition: safe.competition,
        description: safe.description,
        sections: safe.sections,
        preamble: safe.preamble,
        documentKind: safe.documentKind,
        packetConfig: safe.packetConfig,
        frontPage: safe.frontPage,
        timeLimit: safe.timeLimit,
        lifecycle: safe.lifecycle,
      }
    : null;
  await prisma.examRevision.create({
    data: { examId, userId, changes, snapshot, version: (last?.version ?? 0) + 1 },
  });
};

const examLeadSelect = {
  id: true,
  firstName: true,
  firstNameCiphertext: true,
  lastName: true,
  lastNameCiphertext: true,
  initials: true,
};

/* `leadIds` holds the whole team, but Prisma cannot join an array. Resolve the
   selected users in one read for a page of exams or one detail response, then
   attach them in the same order the leads were chosen. */
const attachExamLeadProfiles = async (records) => {
  const list = Array.isArray(records) ? records : [records];
  const ids = [...new Set(list.flatMap((exam) => (exam ? examLeadIds(exam) : [])))];
  const byId = new Map();
  if (ids.length) {
    const users = await prisma.user.findMany({
      where: { id: { in: ids } },
      select: examLeadSelect,
    });
    users.forEach((user) => byId.set(String(user.id), user));
  }
  const hydrated = list.map((exam) => {
    if (!exam) return exam;
    const leadIds = examLeadIds(exam);
    return {
      ...exam,
      leadIds,
      leads: leadIds.map((leadId) => byId.get(String(leadId))).filter(Boolean),
    };
  });
  return Array.isArray(records) ? hydrated : hydrated[0];
};

const problemInclude = {

  author: {
    select: {
      id: true,
      firstName: true,
      firstNameCiphertext: true,
      lastName: true,
      lastNameCiphertext: true,
      initials: true,
      isAdmin: true,
    },
  },
  examProblemAssignments: {
    include: {
      problem: {
        select: {
          id: true,
          displayId: true,
          displayIdAliases: true,
          authorId: true,
          latex: true,
          latexCiphertext: true,
          solution: true,
          solutionCiphertext: true,
          answer: true,
          answerCiphertext: true,
          difficulty: true,
          topics: true,
          stage: true,
          archiveStatus: true,
          approvedRevisionId: true,
          approvedFeedbackId: true,
          updatedAt: true,
          author: {
            select: {
              id: true,
              firstName: true,
              firstNameCiphertext: true,
              lastName: true,
              lastNameCiphertext: true,
              initials: true,
            },
          },
        },
      },
      pinnedRevision: { select: { id: true, version: true, createdAt: true } },
      // `pinnedContent` is a scalar column, so `include` already returns it.
      // Naming it here is invalid (include takes relations only) and made every
      // exam create/read 500 with a Prisma validation error.
    },
    orderBy: [{ sectionIndex: 'asc' }, { slotIndex: 'asc' }],
  },
  comments: {
    include: {
      user: {
        select: {
          id: true,
          firstName: true,
          firstNameCiphertext: true,
          lastName: true,
          lastNameCiphertext: true,
          initials: true,
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  },
};

/* ── Helpers ───────────────────────────────────────────────────── */

const canEdit = async (testId, userId, activeMembership) => {
  if (!userId) return false;
  const organization = await getCurrentOrganization(prisma, userId);
  if (!organization) return false;
  // Scope the lookup to the caller's active workspace. Checking the exam id
  // alone let an approved member of another workspace edit/read an exam whose
  // id they had seen (for example in a testsolve link).
  const test = await prisma.exam.findFirst({
    where: { id: testId, organizationId: organization.id },
    select: { id: true, authorId: true, organizationId: true, access: true },
  });
  if (!test) return false;
  return canEditExamRecord({ exam: test, userId, membership: activeMembership, organization });
};

const canView = async (testId, userId, activeMembership) => {
  if (!userId) return false;
  const organization = await getCurrentOrganization(prisma, userId);
  if (!organization) return false;
  const test = await prisma.exam.findFirst({
    where: { id: testId, organizationId: organization.id },
    select: { id: true, authorId: true, organizationId: true, access: true },
  });
  if (!test) return false;
  return canViewExamRecord({ exam: test, userId, membership: activeMembership, organization });
};

// Every exam mutation can return the full exam object. Run those responses
// through the same blind-review redaction as GET /exams/:id so a builder
// cannot use an edit/add/restore reply to read solutions they are not allowed
// to see.
const serializeExamForViewer = async (exam, req, organization = null) => {
  const userId = req?.userId || null;
  const payload = serializeExam(await attachExamLeadProfiles(exam));
  if (!payload || typeof payload !== 'object') return payload;
  const org =
    organization ||
    req?.activeOrganization ||
    (userId ? await getCurrentOrganization(prisma, userId) : null);
  const viewerAccess = org
    ? examViewerAccess({
        exam,
        userId,
        membership: req?.activeMembership,
        organization: org,
      })
    : null;
  const problemIds = [
    ...(exam?.examProblemAssignments || []).map((assignment) => assignment.problemId),
    ...(exam?.problems || []).map((problem) => problem?.id),
  ].filter(Boolean);
  const reviewed = await submittedProblemIds(prisma, problemIds, userId);
  return redactExamPayload(payload, {
    userId,
    examAuthorId: exam?.authorId,
    submittedProblemIds: reviewed,
    canEditExam: Boolean(viewerAccess?.canEdit),
  });
};

const isAdmin = (activeMembership) => canAdministerContent(activeMembership);

/* Inviting test-solvers is an edit action. A manager who has only view access
   to a private committee paper must not be able to send it out just because
   they are an admin elsewhere in the workspace. */
const canInviteTestsolversForExam = async (req, organization) => {
  if (await canEdit(req.params.id, req.userId, req.activeMembership)) return true;
  if (normalizeExamAccess(req.examRecord?.access).visibility === 'private') return false;
  return (
    isAdmin(req.activeMembership) ||
    hasPermission(req.activeMembership, organization, 'exams.inviteTestsolvers')
  );
};

/* Every route with an exam id gets the same view gate before it can read or
   mutate anything. A private Power Round is invisible even to a PROSE manager
   who is not on its access list, so an id alone must never be enough. */
router.param('id', async (req, res, next, id) => {
  try {
    if (!req.userId) return next();
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');
    const exam = await prisma.exam.findFirst({
      where: { id, organizationId: organization.id },
      select: { id: true, authorId: true, organizationId: true, access: true },
    });
    if (!exam) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');
    if (
      !canViewExamRecord({
        exam,
        userId: req.userId,
        membership: req.activeMembership,
        organization,
      })
    ) {
      // Deliberately 404: whether a private exam exists is itself secret.
      return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');
    }
    req.examRecord = exam;
    req.examOrganization = organization;
    next();
  } catch (error) {
    console.error('Exam access guard error:', error);
    sendError(res, 500, 'FAILED_TO_CHECK_EXAM_ACCESS', 'Could not check exam access.');
  }
});

const deleteTestWithReviewData = async (testId) => {
  // Clean up all related tables referencing this exam to avoid Postgres foreign key constraint errors
  await prisma.discussionMention.updateMany({ where: { examId: testId }, data: { examId: null } }).catch(() => {});
  await prisma.officialPlacement.updateMany({ where: { examId: testId }, data: { examId: null } }).catch(() => {});
  await prisma.testsolveInvite.deleteMany({ where: { examId: testId } }).catch(() => {});

  // Clean up testsolve sessions and responses
  const sessions = await prisma.testsolveSession.findMany({ where: { examId: testId }, select: { id: true } });
  if (sessions.length > 0) {
    const sIds = sessions.map((s) => s.id);
    await prisma.testsolveProblemResponse.deleteMany({ where: { sessionId: { in: sIds } } }).catch(() => {});
    await prisma.testsolveOverall.deleteMany({ where: { sessionId: { in: sIds } } }).catch(() => {});
    await prisma.testsolveSession.deleteMany({ where: { examId: testId } }).catch(() => {});
  }



  await prisma.examRevision.deleteMany({ where: { examId: testId } }).catch(() => {});
  await prisma.examProblem.deleteMany({ where: { examId: testId } }).catch(() => {});
  await prisma.examComment.deleteMany({ where: { examId: testId } }).catch(() => {});
  await prisma.exam.delete({ where: { id: testId } });
};

/* ── Pin current problem version ───────────────────────────────── */
const pinProblemVersion = async (problemId, requestedRevisionId = null) => {
  const where = requestedRevisionId
    ? { id: String(requestedRevisionId), problemId }
    : { problemId };
  const revision = await prisma.problemRevision.findFirst({
    where,
    ...(requestedRevisionId ? {} : { orderBy: { version: 'desc' } }),
    select: { id: true, version: true, snapshot: true },
  });
  // An explicit request for a revision that does not belong to this problem is
  // a client error, not "pin the latest instead".
  if (requestedRevisionId && !revision) return null;

  const problem = await prisma.problem.findUnique({
    where: { id: problemId },
    select: {
      latex: true,
      latexCiphertext: true,
      solution: true,
      solutionCiphertext: true,
      answer: true,
      answerCiphertext: true,
    },
  });
  // Pin the revision's own content, not the problem's current row. Legacy
  // revisions have no snapshot; those fall back to the live row as before.
  const snapshot =
    revision?.snapshot && typeof revision.snapshot === 'object' ? revision.snapshot : null;
  const pinnedContent = snapshot
    ? {
        latex: snapshot.latex ?? null,
        solution: snapshot.solution ?? null,
        answer: snapshot.answer ?? null,
      }
    : problem
      ? {
          latex: problem.latexCiphertext ?? problem.latex,
          solution: problem.solutionCiphertext ?? problem.solution,
          answer: problem.answerCiphertext ?? problem.answer,
        }
      : null;
  return {
    pinnedRevisionId: revision?.id || null,
    pinnedVersion: revision?.version || null,
    pinnedContent,
  };
};

/* ── Revision-bound pin approval (Phase 3) ─────────────────────── */
// Every path that writes a new pin goes through this: adding a problem,
// replacing the slot set, and re-pinning an existing slot. A legacy Endorsed
// problem is a warning, not a silent blessing; using it needs a recorded
// reason. See docs/v2/APPROVAL-CONTRACT.md.
const authorizePin = async ({ examId, organizationId, problemId, revisionId, body = {}, userId }) => {
  const check = await checkPinApproval(prisma, {
    problemId,
    revisionId,
    allowUnapproved: body?.allowUnapproved === true,
    overrideReason: body?.overrideReason,
  });
  if (!check.ok) return check;
  if (check.approval === 'override' || check.approval === 'legacy-override') {
    let orgId = organizationId;
    if (!orgId) {
      const exam = await prisma.exam.findUnique({
        where: { id: examId },
        select: { organizationId: true },
      });
      orgId = exam?.organizationId;
    }
    await recordPinException(prisma, {
      organizationId: orgId,
      examId,
      problemId,
      revisionId,
      actorId: userId,
      reason: body.overrideReason,
    });
  }
  return check;
};

/* ── Detect version drift ──────────────────────────────────────── */

// 0b (2026-08-16 phase-2 brief): a slot must never reference a problem
// outside the caller's org. pinProblemVersion reads the target problem with
// no org filter and stores its (encrypted) content + answer into the exam,
// so a crafted problemId would leak another org's content and answer key
// through the exam's serialized slots.
const assertProblemsInOrg = async (problemIds, organizationId) => {
  const unique = [...new Set((problemIds || []).filter(Boolean))];
  if (unique.length === 0) return;
  const count = await prisma.problem.count({
    where: { id: { in: unique }, organizationId },
  });
  if (count !== unique.length) {
    const err = new Error('One or more problems do not belong to this workspace.');
    err.code = 'PROBLEM_NOT_IN_WORKSPACE';
    throw err;
  }
};

/* ═══════════════════════════════════════════════════════════════════
   ROUTES
═══════════════════════════════════════════════════════════════════ */

/* ── Create exam ────────────────────────────────────────────────── */
router.post('/', authenticate, async (req, res) => {
  try {
    const {
      name,
      competition,
      description,
      format,
      label,
      sections,
      timeLimit,
      tags,
      documentKind,
      packetConfig,
    } = req.body;
    // Validate before touching the database: a missing name used to fall
    // through to Prisma's NOT NULL violation and surface as a 500, which reads
    // as a server fault rather than "fill in the name".
    if (!name || !String(name).trim()) {
      return sendError(res, 400, 'EXAM_NAME_REQUIRED', 'Exam name is required.');
    }

    const organization = await getCurrentOrganization(prisma, req.userId);
    await assertPlanAllows(prisma, organization, 'exams');

    const examSections = sections || [{ name: '', slotCount: 10 }];

    const test = await prisma.exam.create({
      data: {
        organizationId: organization.id,
        ...examSecureData({ competition: competition || '', name, description: description || null }),
        roundType: format || null,
        roundName: label || null,
        numSets: examSections.length,
        questionsPerSet: examSections[0]?.slotCount || 10,
        estimationSets: 0,
        examTopics: Array.isArray(tags) ? tags : [],
        timeLimit: timeLimit != null && timeLimit !== '' ? parseInt(timeLimit) : null,
        sections: examSections,
        lifecycle: 'Draft',
        authorId: req.userId,
        // New documents are private until the author deliberately shares
        // them. Legacy rows have NULL access and remain workspace-visible.
        access: { visibility: 'private', collaborators: [], teams: [] },
        assets: [],
        externalAttempts: [],
        // C: document kind + packet options (validated — only the three
        // known kinds, and packetConfig is a plain JSON object).
        documentKind: ['exam', 'power_round', 'packet', 'pset'].includes(documentKind) ? documentKind : 'exam',
        packetConfig:
          packetConfig && typeof packetConfig === 'object' && !Array.isArray(packetConfig)
            ? packetConfig
            : null,
      },
      include: problemInclude,
    });
    res.json(await serializeExamForViewer(test, req));
  } catch (error) {
    console.error('Create exam error:', error);
    sendError(res, error.statusCode || 500, 'EXAM_CREATE_FAILED', error.message || 'Failed to create exam');
  }
});

/* ── Export eligibility ─────────────────────────────────────────── */
router.get('/export-eligibility', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    // Return global eligibility (no specific exam needed for this)
    const entitlement = await assertPlanAllowsExport(prisma, organization);
    res.json({
      ok: true,
      plan: entitlement.plan,
      usage: entitlement.usage,
      limits: entitlement.limits,
      watermarkExports: !!entitlement.plan?.features?.watermarkExports,
      acknowledgementRequired: !!entitlement.plan?.features?.acknowledgementRequired,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      ok: false,
      error: error.message || 'Exports are not available.',
      code: error.code || 'EXPORT_BLOCKED',
    });
  }
});

/* ── List exams ─────────────────────────────────────────────────── */
router.get('/', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const tests = await prisma.exam.findMany({
      where: { organizationId: organization.id },
      include: {
        author: {
          select: {
            id: true,
            firstName: true,
            firstNameCiphertext: true,
            lastName: true,
            lastNameCiphertext: true,
            initials: true,
            isAdmin: true,
          },
        },
        lead: { select: examLeadSelect },
        _count: { select: { examProblemAssignments: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    const visibleTests = tests.filter((t) =>
      canViewExamRecord({ exam: t, userId: req.userId, membership: req.activeMembership, organization })
    );
    const hydratedTests = await attachExamLeadProfiles(visibleTests);
    const serialized = hydratedTests.reduce((acc, t) => {
      try {
        const payload = serializeExam(t);
        // A list row is navigation metadata, not the editable source. Do not
        // ship legacy slot content or master packet text to every viewer.
        delete payload.slots;
        delete payload.packetConfig;
        acc.push({
          ...payload,
          access: serializeExamAccess(t),
          viewerAccess: examViewerAccess({
            exam: t,
            userId: req.userId,
            membership: req.activeMembership,
            organization,
          }),
          assignedCount: t._count.examProblemAssignments,
        });
      } catch (serializeError) {
        console.error(`Failed to serialize exam ${t.id}:`, serializeError);
      }
      return acc;
    }, []);
    res.json(serialized);
  } catch (error) {
    console.error('List exams error:', error);
    sendError(res, 500, 'FAILED_TO_FETCH_EXAMS', 'Failed to fetch exams', error);
  }
});

/* ── Exam candidates (active problems for a slot; stage is workflow state) ── */
// Statements are visible; solutions and answers follow the blind-review rule,
// so a reviewer cannot harvest them from the picker.
router.get('/:id/candidates', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const exam = await prisma.exam.findFirst({
      where: { id: req.params.id, organizationId: organization.id },
      select: { id: true, authorId: true },
    });
    if (!exam) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');
    const matches = await searchExamCandidateProblems(prisma, {
      organizationId: organization.id,
      examId: exam.id,
      q: req.query.q,
      tags: req.query.topic,
      stage: req.query.stage,
      serialize: serializeProblem,
      limit: 60,
      viewer: { userId: req.userId },
    });
    const reviewed = await submittedProblemIds(prisma, matches.map((row) => row.id), req.userId);
    res.set('Cache-Control', 'private, no-store');
    return res.json(
      matches.map((row) => redactProblemRow(row, { userId: req.userId, submittedProblemIds: reviewed }))
    );
  } catch (error) {
    console.error('GET /exams/:id/candidates error:', error);
    return sendError(res, 500, 'FAILED_TO_FETCH_CANDIDATES', 'Failed to fetch candidates');
  }
});

/* ── Authorized export records for compiling an exam ──────────────
   The ordinary problem detail endpoint always redacts answers and solutions
   until an explicit reveal. Exam export compilation needs the full records
   for every referenced token, so this exam-scoped read checks exam edit
   rights and workspace ownership before returning only export fields. */
router.post('/:id/export-problems', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const exam = await prisma.exam.findFirst({
      where: { id: req.params.id, organizationId: organization.id },
      select: { id: true, authorId: true, organizationId: true, access: true },
    });
    if (!exam) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');
    if (
      !canEditExamRecord({
        exam,
        userId: req.userId,
        membership: req.activeMembership,
        organization,
      })
    ) {
      return sendError(
        res,
        403,
        'EXAM_EDIT_ACCESS_REQUIRED',
        'Only someone who can edit this exam can export its answer key.'
      );
    }
    const rawCodes = Array.isArray(req.body?.codes) ? req.body.codes : [];
    const codes = [
      ...new Set(rawCodes.map((code) => String(code || '').trim()).filter(Boolean)),
    ].slice(0, 100);
    if (!codes.length) return res.json({ problems: [] });
    const rows = await Promise.all(
      codes.map((code) =>
        findProblemByLocator(prisma, code, {
          where: { organizationId: organization.id },
        })
      )
    );
    const problems = rows.filter(Boolean).map((problem) => {
      const safe = serializeProblem(problem);
      return {
        id: safe.id,
        displayId: safe.displayId,
        displayIdAliases: safe.displayIdAliases,
        recordCode: safe.displayId || safe.id,
        latex: safe.latex,
        solution: safe.solution,
        answer: safe.answer,
        topics: safe.topics,
        difficulty: safe.difficulty,
      };
    });
    res.set('Cache-Control', 'private, no-store');
    return res.json({ problems });
  } catch (error) {
    console.error('POST /exams/:id/export-problems error:', error);
    return sendError(res, 500, 'FAILED_TO_EXPORT_PROBLEMS', 'Failed to load exam export records');
  }
});

/* ── Get single exam ────────────────────────────────────────────── */
router.get('/:id', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const test = await prisma.exam.findFirst({
      where: { id: req.params.id, organizationId: organization.id },
      include: {
        ...problemInclude,
        lead: { select: examLeadSelect },
        examProblemAssignments: {
          include: {
            problem: {
              select: {
                id: true,
                displayId: true,
                displayIdAliases: true,
                authorId: true,
                latex: true,
                latexCiphertext: true,
                solution: true,
                solutionCiphertext: true,
                answer: true,
                answerCiphertext: true,
                difficulty: true,
                topics: true,
                stage: true,
                archiveStatus: true,
                updatedAt: true,
                author: {
                  select: {
                    id: true,
                    firstName: true,
                    firstNameCiphertext: true,
                    lastName: true,
                    lastNameCiphertext: true,
                    initials: true,
                  },
                },
              },
            },
            pinnedRevision: { select: { id: true, version: true, createdAt: true } },
          },
          orderBy: [{ sectionIndex: 'asc' }, { slotIndex: 'asc' }],
        },
      },
    });
    if (!test) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');
    if (!canViewExamRecord({ exam: test, userId: req.userId, membership: req.activeMembership, organization })) {
      return sendError(res, 403, 'EXAM_ACCESS_DENIED', 'You do not have access to this exam.');
    }

    // Duplicate-use warnings: how many OTHER exams reference each problem here.
    const assignedIds = test.examProblemAssignments.map((a) => a.problemId);
    const usageRows = assignedIds.length
      ? await prisma.examProblem.groupBy({
          by: ['problemId'],
          where: {
            problemId: { in: assignedIds },
            exam: { organizationId: organization.id, id: { not: test.id } },
          },
          _count: { _all: true },
        })
      : [];
    const usageByProblemId = Object.fromEntries(usageRows.map((r) => [r.problemId, r._count._all]));

    // Check for version drift on each assignment (one grouped query, not N).
    const latestRevs = assignedIds.length
      ? await prisma.problemRevision.groupBy({
          by: ['problemId'],
          where: { problemId: { in: assignedIds } },
          _max: { version: true },
        })
      : [];
    const latestVersionByProblemId = Object.fromEntries(
      latestRevs.map((r) => [r.problemId, r._max.version])
    );
    const driftMap = {};
    for (const assign of test.examProblemAssignments) {
      const latest = latestVersionByProblemId[assign.problemId];
      driftMap[assign.problemId] =
        latest != null && assign.pinnedVersion !== null ? latest > assign.pinnedVersion : false;
    }

    const serialized = serializeExam(await attachExamLeadProfiles(test));
    const reviewedProblemIds = await submittedProblemIds(
      prisma,
      test.examProblemAssignments.map((assignment) => assignment.problemId),
      req.userId
    );
    const viewerAccess = examViewerAccess({
      exam: test,
      userId: req.userId,
      membership: req.activeMembership,
      organization,
    });
    const safeExam = redactExamPayload(serialized, {
      userId: req.userId,
      examAuthorId: test.authorId,
      submittedProblemIds: reviewedProblemIds,
      canEditExam: Boolean(viewerAccess.canEdit),
    });
    res.set('Cache-Control', 'private, no-store');
    res.json({
      ...safeExam,
      access: serializeExamAccess(test),
      viewerAccess,
      driftMap,
      usageByProblemId,
    });
  } catch (error) {
    console.error('Fetch exam error:', error);
    sendError(res, 500, 'FAILED_TO_FETCH_EXAM', 'Failed to fetch exam');
  }
});

/* ── Update exam config ─────────────────────────────────────────── */
router.put('/:id', authenticate, async (req, res) => {
  try {
    if (!(await canEdit(req.params.id, req.userId, req.activeMembership))) {
      return sendError(
        res,
        403,
        'ONLY_THE_AUTHOR_OR_AN_ADMIN_CAN_EDIT_THIS_EXAM',
        'Only the author or an admin can edit this exam.'
      );
    }
    const {
      baseRevision,
      name,
      competition,
      description,
      format,
      label,
      sections,
      timeLimit,
      tags,
      lifecycle,
      documentKind,
      packetConfig,
      preamble,
    } = req.body;

    const updateData = {
      ...examSecureData({ competition, name, description }),
      roundType: format !== undefined ? format || null : undefined,
      // 3d: pre-exam instructions (exam-level override).
      preamble: preamble !== undefined ? String(preamble || '').slice(0, 4000) : undefined,
      roundName: label !== undefined ? label || null : undefined,
      examTopics: Array.isArray(tags) ? tags : undefined,
      timeLimit:
        timeLimit !== undefined
          ? timeLimit === '' || timeLimit === null
            ? null
            : parseInt(timeLimit)
          : undefined,
      sections: Array.isArray(sections) ? sections : undefined,
      lifecycle: lifecycle !== undefined ? lifecycle : undefined,
      // C: packet / Power Round kind + options.
      documentKind:
        documentKind !== undefined
          ? ['exam', 'power_round', 'packet', 'pset'].includes(documentKind)
            ? documentKind
            : undefined
          : undefined,
      packetConfig:
        packetConfig && typeof packetConfig === 'object' && !Array.isArray(packetConfig)
          ? packetConfig
          : packetConfig === null
            ? null
            : undefined,
    };
    if (Array.isArray(sections)) {
      updateData.numSets = sections.length;
      updateData.questionsPerSet = sections[0]?.slotCount || 10;
    }
    Object.keys(updateData).forEach((k) => updateData[k] === undefined && delete updateData[k]);

    const claim = await claimExamRevision(req.params.id, req.userId, baseRevision);
    if (sendRevisionError(res, claim)) return;

    const before = serializeExam(await prisma.exam.findUnique({ where: { id: req.params.id } }));

    const test = await prisma.exam.update({
      where: { id: req.params.id },
      data: updateData,
      include: problemInclude,
    });

    const changes = diffFields(
      before,
      {
        name: req.body.name,
        competition: req.body.competition,
        description: req.body.description,
        roundType: req.body.format,
        roundName: req.body.label,
        examTopics: req.body.tags,
        sections: req.body.sections,
        timeLimit: req.body.timeLimit,
        documentKind: req.body.documentKind,
        packetConfig: req.body.packetConfig,
        preamble: req.body.preamble,
      },
      [
        'name',
        'competition',
        'description',
        'roundType',
        'roundName',
        'examTopics',
        'sections',
        'timeLimit',
        'documentKind',
        'packetConfig',
        'preamble',
      ]
    );
    await recordExamRevision(req.params.id, req.userId, changes);

    res.json(await serializeExamForViewer(test, req));
  } catch (error) {
    console.error('Update exam error:', error);
    sendError(res, 500, 'FAILED_TO_UPDATE_EXAM', 'Failed to update exam');
  }
});

/* ── Update workspace metadata ──────────────────────────────────── */
// Priority, target date and lead are collaboration properties, not document
// content: any approved member of the workspace may set them. Lifecycle still
// moves through the reviewed transition endpoint below.
const EXAM_PRIORITIES = new Set(['None', 'Low', 'Medium', 'High', 'Urgent']);

router.patch('/:id', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const exam = await prisma.exam.findFirst({
      where: { id: req.params.id, organizationId: organization.id },
      select: { id: true },
    });
    if (!exam) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found.');
    if (!(await canEdit(req.params.id, req.userId, req.activeMembership))) {
      return sendError(
        res,
        403,
        'EXAM_EDIT_ACCESS_REQUIRED',
        'You have view-only access to this exam.'
      );
    }

    const updateData = {};
    const changes = {};

    if (req.body.priority !== undefined) {
      const priority = String(req.body.priority || 'None');
      if (!EXAM_PRIORITIES.has(priority)) {
        return sendError(res, 400, 'INVALID_PRIORITY', 'Priority must be None, Low, Medium, High or Urgent.');
      }
      updateData.priority = priority;
      changes.priority = priority;
    }

    if (req.body.targetDate !== undefined) {
      if (req.body.targetDate === null || req.body.targetDate === '') {
        updateData.targetDate = null;
      } else {
        const target = new Date(req.body.targetDate);
        if (Number.isNaN(target.getTime())) {
          return sendError(res, 400, 'INVALID_TARGET_DATE', 'Target date must be a valid date.');
        }
        updateData.targetDate = target;
      }
    }

    if (req.body.leadIds !== undefined || req.body.leadId !== undefined) {
      if (req.body.leadIds !== undefined && !Array.isArray(req.body.leadIds)) {
        return sendError(res, 400, 'INVALID_LEAD_LIST', 'Send leads as a list of people.');
      }
      const leadIds = normalizeLeadIds(
        req.body.leadIds !== undefined ? req.body.leadIds : req.body.leadId
      );
      if (leadIds.length) {
        const memberships = await prisma.organizationMembership.count({
          where: {
            organizationId: organization.id,
            userId: { in: leadIds },
            status: 'approved',
          },
        });
        if (memberships !== leadIds.length) {
          return sendError(res, 400, 'LEAD_NOT_IN_WORKSPACE', 'Every lead must be an approved member of this workspace.');
        }
      }
      updateData.leadIds = leadIds;
      // Keep the legacy single lead in step with the first person selected.
      updateData.leadId = leadIds[0] || null;
      changes.leadIds = leadIds;
    }

    if (!Object.keys(updateData).length) {
      return sendError(res, 400, 'NO_CHANGES', 'Choose a priority, target date or leads to update.');
    }

    const claim = await claimExamRevision(req.params.id, req.userId, req.body.baseRevision);
    if (sendRevisionError(res, claim)) return;

    const updated = await prisma.exam.update({
      where: { id: req.params.id },
      data: updateData,
      include: { ...problemInclude, lead: { select: examLeadSelect } },
    });

    await recordExamRevision(req.params.id, req.userId, changes);
    res.json(await serializeExamForViewer(updated, req));
  } catch (error) {
    console.error('Update exam metadata error:', error);
    sendError(res, 500, 'FAILED_TO_UPDATE_EXAM_METADATA', 'Could not update exam details.');
  }
});

/* ── Share / revoke exam access ─────────────────────────────────────
   Kept separate from PATCH /:id because it is a security change, not a
   collaboration field: only the author, a manager on a non-private exam, or a
   collaborator with the `manage` role can call it. */
router.patch('/:id/access', authenticate, async (req, res) => {
  try {
    const organization = req.examOrganization || (await getCurrentOrganization(prisma, req.userId));
    const exam = req.examRecord;
    if (!exam) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');
    if (
      !canManageExamAccess({
        exam,
        userId: req.userId,
        membership: req.activeMembership,
        organization,
      })
    ) {
      return sendError(
        res,
        403,
        'EXAM_ACCESS_MANAGEMENT_REQUIRED',
        'Only the exam author or someone with Manage access can change sharing.'
      );
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const visibility = ['workspace', 'staff', 'private'].includes(body.visibility)
      ? body.visibility
      : null;
    if (!visibility) {
      return sendError(res, 400, 'INVALID_EXAM_VISIBILITY', 'Choose workspace, staff, or private visibility.');
    }

    const rawCollaborators = Array.isArray(body.collaborators) ? body.collaborators : [];
    const rawTeams = Array.isArray(body.teams) ? body.teams : [];
    if (rawCollaborators.length > 200 || rawTeams.length > 200) {
      return sendError(res, 400, 'TOO_MANY_ACCESS_GRANTS', 'Share this exam with fewer people or teams.');
    }

    const seenUsers = new Set();
    const collaborators = [];
    for (const entry of rawCollaborators) {
      const userId = String(entry?.userId || '');
      if (!userId || seenUsers.has(userId) || userId === String(exam.authorId)) continue;
      if (!['view', 'comment', 'edit', 'manage'].includes(entry?.role)) {
        return sendError(res, 400, 'INVALID_ACCESS_ROLE', 'Choose view, comment, edit, or manage access.');
      }
      seenUsers.add(userId);
      collaborators.push({ userId, role: entry.role });
    }

    const seenTeams = new Set();
    const teams = [];
    for (const entry of rawTeams) {
      const teamId = String(entry?.teamId || entry?.subteamId || entry?.id || '');
      if (!teamId || seenTeams.has(teamId)) continue;
      if (!['view', 'comment', 'edit', 'manage'].includes(entry?.role)) {
        return sendError(res, 400, 'INVALID_ACCESS_ROLE', 'Choose view, comment, edit, or manage access.');
      }
      seenTeams.add(teamId);
      teams.push({ teamId, role: entry.role });
    }

    if (collaborators.length) {
      const members = await prisma.organizationMembership.findMany({
        where: {
          organizationId: organization.id,
          status: 'approved',
          userId: { in: collaborators.map((entry) => entry.userId) },
        },
        select: { userId: true },
      });
      const allowed = new Set(members.map((entry) => entry.userId));
      if (collaborators.some((entry) => !allowed.has(entry.userId))) {
        return sendError(res, 400, 'ACCESS_USER_NOT_IN_WORKSPACE', 'Everyone you share with must be an approved workspace member.');
      }
    }

    if (teams.length) {
      const found = await prisma.subteam.findMany({
        where: { organizationId: organization.id, id: { in: teams.map((entry) => entry.teamId) } },
        select: { id: true },
      });
      const allowed = new Set(found.map((entry) => entry.id));
      if (teams.some((entry) => !allowed.has(entry.teamId))) {
        return sendError(res, 400, 'ACCESS_TEAM_NOT_IN_WORKSPACE', 'Every team you share with must belong to this workspace.');
      }
    }

    const nextAccess = normalizeExamAccess({ visibility, collaborators, teams });
    const updated = await prisma.exam.update({
      where: { id: exam.id },
      data: { access: nextAccess, revision: { increment: 1 }, updatedBy: req.userId },
      select: { id: true, authorId: true, organizationId: true, access: true, revision: true },
    });
    await recordExamRevision(exam.id, req.userId, {
      access: { old: serializeExamAccess(exam), new: serializeExamAccess(updated) },
    });

    res.set('Cache-Control', 'private, no-store');
    res.json({
      access: serializeExamAccess(updated),
      viewerAccess: examViewerAccess({
        exam: updated,
        userId: req.userId,
        membership: req.activeMembership,
        organization,
      }),
      revision: updated.revision,
    });
  } catch (error) {
    console.error('Update exam access error:', error);
    sendError(res, 500, 'FAILED_TO_UPDATE_EXAM_ACCESS', 'Could not update who can see this exam.');
  }
});

/* ── Update slots (assign problems) ─────────────────────────────── */
router.put('/:id/slots', authenticate, async (req, res) => {
  try {
    if (!(await canEdit(req.params.id, req.userId, req.activeMembership))) {
      return sendError(
        res,
        403,
        'ONLY_THE_AUTHOR_OR_AN_ADMIN_CAN_EDIT_SLOTS',
        'Only the author or an admin can edit slots.'
      );
    }
    const { assignments, baseRevision } = req.body;
    // assignments: [{ problemId, sectionIndex, slotIndex, hintOrder?, hintText?,
    //                dependsOn?, revealDelay? }]
    if (!Array.isArray(assignments)) {
      return sendError(res, 400, 'ASSIGNMENTS_ARRAY_REQUIRED', 'Send the slot assignments as a list.');
    }
    for (const a of assignments) {
      if (
        !a ||
        typeof a !== 'object' ||
        typeof a.problemId !== 'string' ||
        !a.problemId.trim()
      ) {
        return sendError(
          res,
          400,
          'PROBLEM_ID_REQUIRED',
          'Each slot needs a problem id before the paper can be replaced.'
        );
      }
    }

    // C v2: validate the Power Round structure before touching the DB — unique
    // hint orders per exam, dependencies must point at a slot in the same
    // section, and the dependency graph must be acyclic.
    if (assignments && Array.isArray(assignments)) {
      const hintOrders = new Set();
      const bySection = new Map(); // sectionIndex -> Set(slotIndex)
      for (const a of assignments) {
        const ho = a.hintOrder == null ? null : Number(a.hintOrder);
        if (ho != null && !Number.isInteger(ho)) {
          return sendError(res, 400, 'INVALID_HINT_ORDER', 'Hint order must be a whole number.');
        }
        if (ho != null) {
          if (hintOrders.has(ho)) {
            return sendError(
              res,
              400,
              'DUPLICATE_HINT_ORDER',
              'Each hint order must be unique within the exam.'
            );
          }
          hintOrders.add(ho);
        }
        const sectionKey = Number(a.sectionIndex) || 0;
        if (!bySection.has(sectionKey)) bySection.set(sectionKey, new Set());
        bySection.get(sectionKey).add(Number(a.slotIndex) || 0);
      }
      for (const a of assignments) {
        const dep = a.dependsOn == null ? null : Number(a.dependsOn);
        if (dep == null) continue;
        const sectionKey = Number(a.sectionIndex) || 0;
        const peers = bySection.get(sectionKey);
        if (!peers || !peers.has(dep)) {
          return sendError(
            res,
            400,
            'INVALID_DEPENDENCY',
            'A part can only depend on another slot in the same section.'
          );
        }
      }
      // Cycle check: walk each assignment's dependency chain; any revisit of a
      // slotIndex in the chain means a cycle.
      const depBySlot = new Map(); // "section:slot" -> dependsOn
      for (const a of assignments) {
        const key = `${Number(a.sectionIndex) || 0}:${Number(a.slotIndex) || 0}`;
        if (a.dependsOn != null) depBySlot.set(key, Number(a.dependsOn));
      }
      for (const a of assignments) {
        const key = `${Number(a.sectionIndex) || 0}:${Number(a.slotIndex) || 0}`;
        const seen = new Set([key]);
        let next = depBySlot.get(key);
        while (next != null) {
          const nextKey = `${Number(a.sectionIndex) || 0}:${next}`;
          if (seen.has(nextKey)) {
            return sendError(
              res,
              400,
              'DEPENDENCY_CYCLE',
              'Dependencies cannot form a cycle (a part cannot depend, directly or indirectly, on itself).'
            );
          }
          seen.add(nextKey);
          next = depBySlot.get(nextKey);
        }
      }
    }

    // 0b: every assigned problem must belong to this workspace.
    try {
      await assertProblemsInOrg(
        (assignments || []).map((a) => a.problemId),
        req.activeOrganization?.id
      );
    } catch (orgError) {
      return sendError(res, 400, orgError.code, orgError.message);
    }

    const claim = await claimExamRevision(req.params.id, req.userId, baseRevision);
    if (sendRevisionError(res, claim)) return;

    const beforeAssignments = await prisma.examProblem.findMany({
      where: { examId: req.params.id },
      select: {
        sectionIndex: true,
        slotIndex: true,
        problemId: true,
        pinnedRevisionId: true,
        pinnedVersion: true,
        pinnedContent: true,
      },
    });
    const beforeSlots = slotMap(beforeAssignments);
    // A reorder/slot edit must not silently re-pin every problem to its
    // latest revision — that defeats pinning. Only newly added problems
    // get a fresh pin; existing ones keep the version they were pinned at.
    const existingPins = new Map(
      beforeAssignments
        .filter((a) => a.pinnedVersion !== null)
        .map((a) => [
          a.problemId,
          {
            pinnedRevisionId: a.pinnedRevisionId,
            pinnedVersion: a.pinnedVersion,
            pinnedContent: a.pinnedContent,
          },
        ])
    );

    // Authorize every newly pinned problem BEFORE deleting the old slots, so a
    // denied pin leaves the exam unchanged rather than empty.
    const newPins = new Map();
    for (const a of Array.isArray(assignments) ? assignments : []) {
      if (!a?.problemId || existingPins.has(a.problemId) || newPins.has(a.problemId)) continue;
      const pin = await pinProblemVersion(a.problemId, a.revisionId);
      if (!pin) {
        return sendError(res, 400, 'REVISION_NOT_FOUND', 'That revision does not belong to this problem.');
      }
      const gate = await authorizePin({
        examId: req.params.id,
        organizationId: req.activeOrganization?.id,
        problemId: a.problemId,
        revisionId: pin.pinnedRevisionId,
        body: req.body,
        userId: req.userId,
      });
      if (!gate.ok) {
        return sendError(res, gate.status, gate.code, gate.message, gate.details);
      }
      newPins.set(a.problemId, pin);
    }

    // Resolve every pin before deleting anything. A problem without a valid pin
    // must leave the existing paper untouched.
    const resolvedPins = new Map();
    for (const a of assignments) {
      if (resolvedPins.has(a.problemId)) continue;
      const pin =
        existingPins.get(a.problemId) ||
        newPins.get(a.problemId) ||
        (await pinProblemVersion(a.problemId));
      if (!pin) {
        return sendError(res, 400, 'REVISION_NOT_FOUND', 'That revision does not belong to this problem.');
      }
      resolvedPins.set(a.problemId, pin);
    }
    const rowsToCreate = assignments.map((a) => ({
      examId: req.params.id,
      problemId: a.problemId,
      sectionIndex: a.sectionIndex,
      slotIndex: a.slotIndex,
      // C v2: hint release + dependency structure (plain text, optional).
      hintOrder: a.hintOrder == null || a.hintOrder === '' ? null : Number(a.hintOrder),
      hintText: a.hintText == null || String(a.hintText).trim() === '' ? null : String(a.hintText),
      dependsOn: a.dependsOn == null || a.dependsOn === '' ? null : Number(a.dependsOn),
      revealDelay: a.revealDelay == null || a.revealDelay === '' ? null : Number(a.revealDelay),
      ...resolvedPins.get(a.problemId),
    }));

    // Replace the paper in one transaction: a failed create must not leave the
    // exam with its old slots deleted.
    await prisma.$transaction(async (tx) => {
      await tx.examProblem.deleteMany({ where: { examId: req.params.id } });
      for (const data of rowsToCreate) {
        await tx.examProblem.create({ data });
      }
    });

    // Also maintain the old slots field for backward compat
    const exam = await prisma.exam.findUnique({
      where: { id: req.params.id },
      include: problemInclude,
    });

    const afterSlots = slotMap(exam.examProblemAssignments);
    if (JSON.stringify(beforeSlots) !== JSON.stringify(afterSlots)) {
      await recordExamRevision(req.params.id, req.userId, { slots: { old: beforeSlots, new: afterSlots } });
    }

    res.json(await serializeExamForViewer(exam, req));
  } catch (error) {
    console.error('Update slots error:', error);
    sendError(res, 500, 'FAILED_TO_UPDATE_SLOTS', 'Failed to update slots');
  }
});

/* ── Batch reorder problem slots (WS7.6b drag-and-drop PDF reassembly) ── */
router.put('/:id/slots/reorder', authenticate, async (req, res) => {
  try {
    if (!(await canEdit(req.params.id, req.userId, req.activeMembership))) {
      return sendError(
        res,
        403,
        'ONLY_THE_AUTHOR_OR_AN_ADMIN_CAN_EDIT_THIS_EXAM',
        'Only the author or an admin can edit this exam.'
      );
    }
    const { reorders, baseRevision } = req.body;
    if (!Array.isArray(reorders) || !reorders.length) {
      return sendError(res, 400, 'REORDERS_ARRAY_REQUIRED', 'Reorders array is required.');
    }
    const claim = await claimExamRevision(req.params.id, req.userId, baseRevision);
    if (sendRevisionError(res, claim)) return;

    for (const item of reorders) {
      if (item.assignmentId) {
        await prisma.examProblem.updateMany({
          where: { id: item.assignmentId, examId: req.params.id },
          data: {
            sectionIndex: item.sectionIndex,
            slotIndex: item.slotIndex,
          },
        });
      }
    }

    await recordExamRevision(req.params.id, req.userId, {
      reorder: { old: 'custom', new: 'reordered' },
    });

    const updated = await prisma.exam.findUnique({
      where: { id: req.params.id },
      include: problemInclude,
    });
    res.json(await serializeExamForViewer(updated, req));
  } catch (error) {
    console.error('Reorder slots error:', error);
    sendError(res, 500, 'FAILED_TO_REORDER_SLOTS', 'Failed to reorder slots.');
  }
});

/* ── Update a single assignment's packet structure (hints/deps) ── */
router.put('/:id/slots/:assignmentId', authenticate, async (req, res) => {
  try {
    if (!(await canEdit(req.params.id, req.userId, req.activeMembership))) {
      return sendError(
        res,
        403,
        'ONLY_THE_AUTHOR_OR_AN_ADMIN_CAN_EDIT_SLOTS',
        'Only the author or an admin can edit slots.'
      );
    }
    const assignment = await prisma.examProblem.findUnique({
      where: { id: req.params.assignmentId },
      select: {
        id: true,
        examId: true,
        sectionIndex: true,
        slotIndex: true,
        hintOrder: true,
        hintText: true,
        dependsOn: true,
        revealDelay: true,
      },
    });
    if (!assignment || assignment.examId !== req.params.id) {
      return sendError(res, 404, 'ASSIGNMENT_NOT_FOUND', 'Slot not found in this exam.');
    }
    const { baseRevision, hintOrder, hintText, dependsOn, revealDelay } = req.body;
    // Same-section dependency + acyclicity validation for the whole exam.
    const all = await prisma.examProblem.findMany({
      where: { examId: req.params.id },
      select: { id: true, sectionIndex: true, slotIndex: true, hintOrder: true, dependsOn: true },
    });
    const next = all.map((a) =>
      a.id === assignment.id
        ? {
            ...a,
            hintOrder: hintOrder == null || hintOrder === '' ? null : Number(hintOrder),
            dependsOn: dependsOn == null || dependsOn === '' ? null : Number(dependsOn),
          }
        : a
    );
    const hintOrders = new Set();
    for (const a of next) {
      const ho = a.hintOrder;
      if (ho != null && !Number.isInteger(ho)) {
        return sendError(res, 400, 'INVALID_HINT_ORDER', 'Hint order must be a whole number.');
      }
      if (ho != null) {
        if (hintOrders.has(ho)) {
          return sendError(
            res,
            400,
            'DUPLICATE_HINT_ORDER',
            'Each hint order must be unique within the exam.'
          );
        }
        hintOrders.add(ho);
      }
    }
    const bySection = new Map();
    for (const a of next) {
      if (!bySection.has(a.sectionIndex)) bySection.set(a.sectionIndex, new Set());
      bySection.get(a.sectionIndex).add(a.slotIndex);
    }
    const dep = next.find((a) => a.id === assignment.id)?.dependsOn;
    if (dep != null && !bySection.get(assignment.sectionIndex)?.has(dep)) {
      return sendError(
        res,
        400,
        'INVALID_DEPENDENCY',
        'A part can only depend on another slot in the same section.'
      );
    }
    const depBySlot = new Map(
      next.map((a) => [`${a.sectionIndex}:${a.slotIndex}`, a.dependsOn]).filter(([, v]) => v != null)
    );
    const key = `${assignment.sectionIndex}:${assignment.slotIndex}`;
    const seen = new Set([key]);
    let cursor = depBySlot.get(key);
    while (cursor != null) {
      const cursorKey = `${assignment.sectionIndex}:${cursor}`;
      if (seen.has(cursorKey)) {
        return sendError(res, 400, 'DEPENDENCY_CYCLE', 'Dependencies cannot form a cycle.');
      }
      seen.add(cursorKey);
      cursor = depBySlot.get(cursorKey);
    }

    const claim = await claimExamRevision(req.params.id, req.userId, baseRevision);
    if (sendRevisionError(res, claim)) return;

    const updated = await prisma.examProblem.update({
      where: { id: assignment.id },
      data: {
        hintOrder: hintOrder == null || hintOrder === '' ? null : Number(hintOrder),
        hintText: hintText == null || String(hintText).trim() === '' ? null : String(hintText),
        dependsOn: dependsOn == null || dependsOn === '' ? null : Number(dependsOn),
        revealDelay: revealDelay == null || revealDelay === '' ? null : Number(revealDelay),
      },
    });

    await recordExamRevision(req.params.id, req.userId, {
      [`slot ${assignment.sectionIndex}.${assignment.slotIndex}`]: {
        old: {
          hintOrder: assignment.hintOrder,
          hintText: assignment.hintText,
          dependsOn: assignment.dependsOn,
          revealDelay: assignment.revealDelay,
        },
        new: {
          hintOrder: updated.hintOrder,
          hintText: updated.hintText,
          dependsOn: updated.dependsOn,
          revealDelay: updated.revealDelay,
        },
      },
    });

    res.json({ ...updated, hintText: updated.hintText || '' });
  } catch (error) {
    console.error('Update assignment error:', error);
    sendError(res, 500, 'FAILED_TO_UPDATE_ASSIGNMENT', 'Failed to update slot.');
  }
});



/* ── Add single problem to next empty slot ──────────────────────── */
router.post('/:id/problems', authenticate, async (req, res) => {
  try {
    if (!(await canEdit(req.params.id, req.userId, req.activeMembership))) {
      return sendError(
        res,
        403,
        'ONLY_THE_AUTHOR_OR_AN_ADMIN_CAN_EDIT_THIS_EXAM',
        'Only the author or an admin can edit this exam.'
      );
    }
    const { problemId, sectionIndex, slotIndex: requestedSlot, baseRevision } = req.body;
    const exam = await prisma.exam.findUnique({
      where: { id: req.params.id },
      select: { id: true, sections: true, organizationId: true },
    });
    if (!exam) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');

    // 0b: the added problem must belong to this workspace.
    try {
      await assertProblemsInOrg([problemId], req.activeOrganization?.id);
    } catch (orgError) {
      return sendError(res, 400, orgError.code, orgError.message);
    }

    const claim = await claimExamRevision(req.params.id, req.userId, baseRevision);
    if (sendRevisionError(res, claim)) return;

    // Find next empty slot in the given section or use requested slot
    const existing = await prisma.examProblem.findMany({
      where: { examId: req.params.id, sectionIndex: sectionIndex || 0 },
      select: { slotIndex: true },
      orderBy: { slotIndex: 'asc' },
    });
    const usedSlots = new Set(existing.map((e) => e.slotIndex));
    const sections = Array.isArray(exam.sections) ? exam.sections : [{ slotCount: 10 }];
    const section = sections[sectionIndex || 0] || sections[0];
    const slotCount = parseInt(section.slotCount) || 10;
    let targetSlot = requestedSlot !== undefined && requestedSlot !== null ? Number(requestedSlot) : null;
    if (targetSlot === null || usedSlots.has(targetSlot) || targetSlot >= slotCount) {
      let nextSlot = 0;
      while (usedSlots.has(nextSlot) && nextSlot < slotCount) nextSlot++;
      if (nextSlot >= slotCount)
        return sendError(
          res,
          400,
          'ALL_SLOTS_ARE_FILLED_IN_THIS_SECTION',
          'All slots are filled in this section.'
        );
      targetSlot = nextSlot;
    }

    const pin = await pinProblemVersion(problemId, req.body?.revisionId);
    if (!pin) {
      return sendError(res, 400, 'REVISION_NOT_FOUND', 'That revision does not belong to this problem.');
    }
    const gate = await authorizePin({
      examId: req.params.id,
      organizationId: exam.organizationId,
      problemId,
      revisionId: pin.pinnedRevisionId,
      body: req.body,
      userId: req.userId,
    });
    if (!gate.ok) {
      return sendError(res, gate.status, gate.code, gate.message, gate.details);
    }
    await prisma.examProblem.create({
      data: {
        examId: req.params.id,
        problemId,
        sectionIndex: sectionIndex || 0,
        slotIndex: targetSlot,
        ...pin,
      },
    });

    await recordExamRevision(req.params.id, req.userId, {
      [`slot ${sectionIndex || 0}.${targetSlot}`]: { old: null, new: problemId },
    });

    const updated = await prisma.exam.findUnique({
      where: { id: req.params.id },
      include: problemInclude,
    });
    res.json(await serializeExamForViewer(updated, req));
  } catch (error) {
    console.error('Add problem error:', error);
    sendError(res, 500, 'FAILED_TO_ADD_PROBLEM', 'Failed to add problem');
  }
});

/* ── Remove a problem from a slot ───────────────────────────────── */
router.delete('/:id/problems/:assignmentId', authenticate, async (req, res) => {
  try {
    if (!(await canEdit(req.params.id, req.userId, req.activeMembership))) {
      return sendError(
        res,
        403,
        'ONLY_THE_AUTHOR_OR_AN_ADMIN_CAN_EDIT_THIS_EXAM',
        'Only the author or an admin can edit this exam.'
      );
    }
    const claim = await claimExamRevision(req.params.id, req.userId, req.body?.baseRevision);
    if (sendRevisionError(res, claim)) return;

    const assignment = await prisma.examProblem.findFirst({
      where: { id: req.params.assignmentId, examId: req.params.id },
      select: { sectionIndex: true, slotIndex: true, problemId: true },
    });
    if (!assignment) return sendError(res, 404, 'ASSIGNMENT_NOT_FOUND', 'Assignment not found.');

    await prisma.examProblem.delete({ where: { id: req.params.assignmentId } });

    await recordExamRevision(req.params.id, req.userId, {
      [`slot ${assignment?.sectionIndex ?? 0}.${assignment?.slotIndex ?? 0}`]: {
        old: assignment?.problemId ?? null,
        new: null,
      },
    });

    const updated = await prisma.exam.findUnique({
      where: { id: req.params.id },
      include: problemInclude,
    });
    res.json(await serializeExamForViewer(updated, req));
  } catch (error) {
    console.error('Remove problem error:', error);
    sendError(res, 500, 'FAILED_TO_REMOVE_PROBLEM', 'Failed to remove problem');
  }
});

/* ── Lifecycle transitions ──────────────────────────────────────── */
const LIFECYCLE_TRANSITIONS = {
  submitForReview: { from: 'Draft', to: 'Review' },
  approve: { from: 'Review', to: 'Published' },
  reject: { from: 'Review', to: 'Draft' },
  // Unpublish: allow reversing Published back to Draft or Review.
  unpublish: { from: 'Published', to: 'Draft' },
  returnToReview: { from: 'Published', to: 'Review' },
  // No direct Draft -> Published: the only path to Published is
  // submitForReview -> approve by someone other than the author.
  archive: { from: ['Draft', 'Review', 'Published'], to: 'Archived' },
  unarchive: { from: 'Archived', to: 'Draft' },
};

router.post('/:id/lifecycle', authenticate, async (req, res) => {
  try {
    if (!(await canEdit(req.params.id, req.userId, req.activeMembership))) {
      return sendError(
        res,
        403,
        'ONLY_THE_AUTHOR_OR_AN_ADMIN_CAN_CHANGE_LIFECYCLE',
        'Only the author or an admin can change lifecycle.'
      );
    }
    const { action, baseRevision } = req.body;
    const transition = LIFECYCLE_TRANSITIONS[action];
    if (!transition)
      return sendError(res, 400, 'UNKNOWN_LIFECYCLE_ACTION_ACTION', `Unknown lifecycle action: ${action}`);

    const exam = await prisma.exam.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        lifecycle: true,
        authorId: true,
        examProblemAssignments: { select: { id: true, problemId: true } },
      },
    });
    if (!exam) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');

    const revisionCheck = await checkExamRevision(req.params.id, baseRevision);
    if (sendRevisionError(res, revisionCheck)) return;

    const from = transition.from;
    const isValid = Array.isArray(from) ? from.includes(exam.lifecycle) : exam.lifecycle === from;
    if (!isValid) {
      return sendError(
        res,
        400,
        'CANNOT_ACTION_AN_EXAM_IN_EXAM_LIFECYCLE_STATE_MUST_BE_ARRAY_ISARRAY_FROM_FROM_JOIN_OR_FROM',
        `Cannot ${action} an exam in '${exam.lifecycle}' state. Must be '${Array.isArray(from) ? from.join("' or '") : from}'.`
      );
    }

    // The review gate: the author cannot approve their own exam. Review means
    // someone else looked at it — otherwise submitForReview -> approve is
    // theater. The author can still reject (withdraw) their submission.
    if (action === 'approve' && exam.authorId === req.userId) {
      return sendError(
        res,
        403,
        'CANNOT_APPROVE_YOUR_OWN_EXAM',
        'A teammate must review and approve this exam — you cannot approve your own submission.'
      );
    }

    // Validation: check slots filled when submitting/publishing
    if (action === 'submitForReview' && exam.examProblemAssignments.length === 0) {
      return sendError(
        res,
        400,
        'CANNOT_SUBMIT_AN_EXAM_WITH_NO_PROBLEMS_ASSIGNED',
        'Cannot submit an exam with no problems assigned.'
      );
    }

    const problemIds = exam.examProblemAssignments.map((a) => a.problemId).filter(Boolean);

    const updateData = {
      lifecycle: transition.to,
      ...(action === 'approve' ? { publishedAt: new Date() } : {}),
      ...(action === 'reject' || action === 'unarchive' || action === 'unpublish' || action === 'returnToReview'
        ? { publishedAt: null }
        : {}),
    };

    const updated = await prisma.exam.update({
      where: { id: req.params.id },
      data: updateData,
      include: problemInclude,
    });

    // Freeze assigned problems when the exam is published so writers cannot
    // keep editing content already approved for use. Unpublish thaws only
    // problems that are not still "officially used" on another published exam.
    if (action === 'approve' && problemIds.length) {
      await prisma.problem.updateMany({
        where: {
          id: { in: problemIds },
          archiveStatus: { notIn: ['Hall of Fame', 'Archived'] },
        },
        data: { stage: 'Hall of Fame', archiveStatus: 'Officially used' },
      });
    }

    // Publishing is silent today: no inbox note, no activity trail. Tell the
    // exam author it went out and tell every assigned problem's author their
    // work shipped on it. Best-effort — a notification failure must never
    // roll back a publish.
    if (action === 'approve') {
      try {
        const examMeta = await prisma.exam.findUnique({
          where: { id: req.params.id },
          select: { name: true, organizationId: true, authorId: true },
        });
        const orgId = examMeta?.organizationId || null;
        const examName = examMeta?.name || 'An exam';
        const notes = [];
        if (examMeta?.authorId && examMeta.authorId !== req.userId) {
          notes.push({
            userId: examMeta.authorId,
            organizationId: orgId,
            type: 'exam_published',
            title: `Your exam ${examMeta.name || 'exam'} was published`,
            actionPath: `/exams/${req.params.id}`,
            message: `${examName} was approved and published.`,
          });
        }
        if (problemIds.length) {
          const published = await prisma.problem.findMany({
            where: { id: { in: problemIds } },
            select: { id: true, displayId: true, authorId: true },
          });
          for (const p of published) {
            if (!p.authorId || p.authorId === req.userId) continue;
            const label = p.displayId || p.id;
            notes.push({
              userId: p.authorId,
              problemId: p.id,
              organizationId: orgId,
              type: 'problem_published',
              title: `Your problem ${label} was published on ${examMeta?.name || 'an exam'}`,
              actionPath: `/problem/${p.id}`,
              message: `Item ${label} was published on ${examMeta?.name || 'an exam'}.`,
            });
          }
        }
        if (notes.length) await privilegedDb.notification.createMany({ data: notes });
      } catch (notifyErr) {
        console.error('Publish notifications failed:', notifyErr?.message || notifyErr);
      }
    }

    if ((action === 'unpublish' || action === 'returnToReview') && problemIds.length) {
      const stillPublishedElsewhere = await prisma.examProblem.findMany({
        where: {
          problemId: { in: problemIds },
          examId: { not: req.params.id },
          exam: { lifecycle: 'Published' },
        },
        select: { problemId: true },
      });
      const keepFrozen = new Set(stillPublishedElsewhere.map((row) => row.problemId));
      const thawIds = problemIds.filter((id) => !keepFrozen.has(id));
      if (thawIds.length) {
        await prisma.problem.updateMany({
          where: {
            id: { in: thawIds },
            archiveStatus: 'Officially used',
          },
          data: { stage: 'Endorsed', archiveStatus: 'Active', ...scoutAuditResetFields() },
        });
        await closeScoutFindingsForProblems({ db: privilegedDb, problemIds: thawIds });
      }
    }

    await recordExamRevision(req.params.id, req.userId, {
      lifecycle: { old: exam.lifecycle, new: transition.to },
    });

    // Re-fetch so the response includes frozen problem stages after approve.
    const fresh = await prisma.exam.findUnique({
      where: { id: req.params.id },
      include: problemInclude,
    });
    res.json(await serializeExamForViewer(fresh || updated, req));
  } catch (error) {
    console.error('Lifecycle error:', error);
    sendError(res, 500, 'FAILED_TO_UPDATE_LIFECYCLE', 'Failed to update lifecycle');
  }
});

// POST /exams/:id/archive-problems
//
// Archive every problem assigned to this exam with one reason and one set of
// archive tags — the "we ran LAMT 2026, stamp the whole packet Published"
// flow. Problems already out of active work keep their stage and status
// (Hall of Fame stays Hall of Fame) but still receive the reason + tags, so
// the archive carries full provenance either way.
//
// Body: { reason?, archiveStatus?, tags? } — defaults to Published.
router.post('/:id/archive-problems', authenticate, async (req, res) => {
  try {
    if (!(await canEdit(req.params.id, req.userId, req.activeMembership))) {
      return sendError(
        res,
        403,
        'ONLY_THE_AUTHOR_OR_AN_ADMIN_CAN_ARCHIVE_THESE_PROBLEMS',
        'Only the author or an admin can archive these problems.'
      );
    }
    const exam = await prisma.exam.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        organizationId: true,
        examProblemAssignments: { select: { problemId: true } },
      },
    });
    if (!exam) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');

    const { reason, archiveStatus, tags } = req.body || {};
    const archiveTags = cleanArchiveTags(tags);
    const stamp = {
      archiveReason: reason || 'Published',
      archiveTags,
      archivedAt: new Date(),
      archivedById: req.userId,
    };
    const problemIds = [...new Set(
      exam.examProblemAssignments.map((a) => a.problemId).filter(Boolean)
    )];
    if (problemIds.length === 0) return res.json({ archived: 0, tagged: 0, problemIds: [] });

    // Provenance for everything on the packet, including already-frozen
    // Hall of Fame items (their stage/status are left untouched).
    const tagged = await prisma.problem.updateMany({
      where: { id: { in: problemIds } },
      data: stamp,
    });

    // Full archive (stage + status) only for problems still in active work.
    const archived = await prisma.problem.updateMany({
      where: { id: { in: problemIds }, archiveStatus: 'Active' },
      data: { stage: 'Archived', archiveStatus: archiveStatus || 'Published' },
    });

    res.json({ archived: archived.count, tagged: tagged.count, problemIds });
  } catch (error) {
    console.error('Archive exam problems error:', error);
    sendError(res, 500, 'FAILED_TO_ARCHIVE_EXAM_PROBLEMS', 'Failed to archive exam problems');
  }
});

/* ── Search problems for Add Problems modal ─────────────────────── */
router.get('/:id/problems/search', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const { q, tags, stage, minQuality, minDifficulty, difficulty } = req.query;
    const matches = await searchExamCandidateProblems(prisma, {
      organizationId: organization.id,
      examId: req.params.id,
      q,
      tags,
      stage,
      minQuality,
      minDifficulty,
      difficulty,
      serialize: serializeProblem,
    });
    const reviewed = await submittedProblemIds(prisma, matches.map((row) => row.id), req.userId);
    res.set('Cache-Control', 'private, no-store');
    res.json(
      matches.map((row) =>
        redactProblemRow(row, { userId: req.userId, submittedProblemIds: reviewed })
      )
    );
  } catch (error) {
    console.error('Search problems error:', error);
    sendError(res, 500, 'FAILED_TO_SEARCH_PROBLEMS', 'Failed to search problems');
  }
});

/* ── Update a specific slot's pinned version (update to latest) ─── */
router.post('/:id/slots/:assignmentId/update-version', authenticate, async (req, res) => {
  try {
    if (!(await canEdit(req.params.id, req.userId, req.activeMembership))) {
      return sendError(
        res,
        403,
        'ONLY_THE_AUTHOR_OR_AN_ADMIN_CAN_EDIT_THIS_EXAM',
        'Only the author or an admin can edit this exam.'
      );
    }
    const assignment = await prisma.examProblem.findFirst({
      where: { id: req.params.assignmentId, examId: req.params.id },
      select: { id: true, problemId: true },
    });
    if (!assignment) return sendError(res, 404, 'ASSIGNMENT_NOT_FOUND', 'Assignment not found');

    const pin = await pinProblemVersion(assignment.problemId, req.body?.revisionId);
    if (!pin) {
      return sendError(res, 400, 'REVISION_NOT_FOUND', 'That revision does not belong to this problem.');
    }
    const gate = await authorizePin({
      examId: req.params.id,
      organizationId: req.activeOrganization?.id,
      problemId: assignment.problemId,
      revisionId: pin.pinnedRevisionId,
      body: req.body,
      userId: req.userId,
    });
    if (!gate.ok) {
      return sendError(res, gate.status, gate.code, gate.message, gate.details);
    }
    const updated = await prisma.examProblem.update({
      where: { id: req.params.assignmentId },
      data: pin,
    });

    res.json(updated);
  } catch (error) {
    console.error('Update version error:', error);
    sendError(res, 500, 'FAILED_TO_UPDATE_VERSION', 'Failed to update version');
  }
});

/* ── Pin manifest ──────────────────────────────────────────────────
   Readiness is evaluated against the content actually pinned into the slot,
   never the problem's latest row. Editorial only: it names answers/solutions
   as present or missing, never their text. */
router.get('/:id/manifest', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const exam = await prisma.exam.findFirst({
      where: { id: req.params.id, organizationId: organization.id },
      select: {
        id: true,
        name: true,
        lifecycle: true,
        revision: true,
        examProblemAssignments: {
          orderBy: [{ sectionIndex: 'asc' }, { slotIndex: 'asc' }],
          include: {
            problem: {
              select: {
                id: true,
                displayId: true,
                stage: true,
                approvedRevisionId: true,
                approvedRevision: { select: { id: true, version: true } },
              },
            },
            pinnedRevision: { select: { id: true, version: true } },
          },
        },
      },
    });
    if (!exam) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');
    if (!(await canEdit(req.params.id, req.userId, req.activeMembership))) {
      return sendError(res, 403, 'ONLY_THE_AUTHOR_OR_AN_ADMIN_CAN_EDIT_THIS_EXAM', 'Only the author or an admin can edit this exam.');
    }

    const slots = [];
    for (const assignment of exam.examProblemAssignments) {
      const content = decryptPinnedContent(assignment.pinnedContent) || {};
      const latest = await latestRevisionFor(prisma, assignment.problemId);
      const exception = await prisma.examPinException.findFirst({
        where: { examId: exam.id, problemId: assignment.problemId },
        orderBy: { createdAt: 'desc' },
        select: { id: true, reason: true, createdAt: true, actorId: true, revisionId: true },
      });
      const approved =
        assignment.pinnedRevisionId &&
        assignment.problem?.approvedRevisionId &&
        String(assignment.pinnedRevisionId) === String(assignment.problem.approvedRevisionId);
      const legacy =
        !assignment.problem?.approvedRevisionId &&
        ['Endorsed', 'Hall of Fame'].includes(assignment.problem?.stage);
      slots.push({
        assignmentId: assignment.id,
        sectionIndex: assignment.sectionIndex,
        slotIndex: assignment.slotIndex,
        problemId: assignment.problemId,
        displayId: assignment.problem?.displayId ?? null,
        pinnedRevisionId: assignment.pinnedRevisionId ?? null,
        pinnedVersion: assignment.pinnedVersion ?? null,
        latestVersion: latest?.version ?? null,
        approval: {
          state: approved
            ? 'approved'
            : legacy
              ? 'legacy'
              : assignment.problem?.approvedRevisionId
                ? 'superseded'
                : 'unapproved',
          approvedVersion: assignment.problem?.approvedRevision?.version ?? null,
          approvedRevisionId: assignment.problem?.approvedRevisionId ?? null,
        },
        readiness: {
          contentSource: assignment.pinnedContent ? 'pinned' : 'missing',
          missingStatement: !String(content.latex ?? '').trim(),
          missingAnswer: !String(content.answer ?? '').trim(),
          missingSolution: !String(content.solution ?? '').trim(),
        },
        exception: exception
          ? {
              id: exception.id,
              reason: exception.reason,
              createdAt: exception.createdAt,
              actorId: exception.actorId,
              revisionId: exception.revisionId,
            }
          : null,
      });
    }

    res.json({
      exam: { id: exam.id, name: exam.name, lifecycle: exam.lifecycle, revision: exam.revision },
      generatedAt: new Date().toISOString(),
      slots,
      warnings: slots.filter(
        (slot) =>
          slot.approval.state !== 'approved' ||
          slot.readiness.missingStatement ||
          slot.readiness.missingAnswer ||
          slot.readiness.missingSolution ||
          slot.readiness.contentSource === 'missing'
      ).length,
    });
  } catch (error) {
    console.error('Manifest error:', error);
    sendError(res, 500, 'FAILED_TO_READ_MANIFEST', 'Failed to read the pin manifest');
  }
});

/* ── Publish official (Hall of Fame) ────────────────────────────── */
router.post('/:id/publish-official', authenticate, async (req, res) => {
  try {
    if (!(await canEdit(req.params.id, req.userId, req.activeMembership))) {
      return sendError(
        res,
        403,
        'ONLY_THE_AUTHOR_OR_AN_ADMIN_CAN_PUBLISH',
        'Only the author or an admin can publish.'
      );
    }
    const test = await prisma.exam.findUnique({
      where: { id: req.params.id },
      include: {
        examProblemAssignments: {
          include: { problem: { select: { id: true, authorId: true, organizationId: true } } },
        },

      },
    });
    if (!test) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found.');
    if (test.lifecycle !== 'Published') {
      return sendError(
        res,
        400,
        'EXAM_MUST_BE_PUBLISHED_BEFORE_OFFICIAL_PLACEMENT',
        'Approve the exam through the review workflow before placing it in the Hall of Fame.'
      );
    }

    const revisionCheck = await checkExamRevision(req.params.id, req.body?.baseRevision);
    if (sendRevisionError(res, revisionCheck)) return;

    const placements = [];
    for (const assign of test.examProblemAssignments) {
      const problem = assign.problem;
      if (!problem) continue;
      let placement = await prisma.officialPlacement.findFirst({
        where: {
          problemId: problem.id,
          examId: test.id,
          slotLabel: `Slot ${assign.sectionIndex}.${assign.slotIndex + 1}`,
        },
      });
      let created = false;
      if (!placement) {
        placement = await prisma.officialPlacement.create({
          data: {
            organizationId: test.organizationId,
            problemId: problem.id,
            examId: test.id,

            roundName: test.roundName || test.roundType || null,
            slotLabel: `Slot ${assign.sectionIndex}.${assign.slotIndex + 1}`,
            notes: `Published through ${test.name}`,
          },
        });
        created = true;
      }
      placements.push(placement);
      if (created && problem.authorId && problem.organizationId) {
        await prisma.organizationMembership.updateMany({
          where: { userId: problem.authorId, organizationId: problem.organizationId },
          data: { acceptedProblemCount: { increment: 1 } },
        });
      }
      await prisma.problem.update({
        where: { id: problem.id },
        data: { archiveStatus: 'Hall of Fame', stage: 'Hall of Fame' },
      });
    }

    const updated = await prisma.exam.findUnique({
      where: { id: test.id },
      include: problemInclude,
    });

    res.json({ test: await serializeExamForViewer(updated, req), placements });
  } catch (error) {
    console.error('Publish official error:', error);
    sendError(res, 500, 'FAILED_TO_PUBLISH_OFFICIAL', 'Failed to publish official.');
  }
});

/* ── Unpublish official ─────────────────────────────────────────── */
router.post('/:id/unpublish-official', authenticate, async (req, res) => {
  try {
    if (!(await canEdit(req.params.id, req.userId, req.activeMembership))) {
      return sendError(
        res,
        403,
        'ONLY_THE_AUTHOR_OR_AN_ADMIN_CAN_UNPUBLISH',
        'Only the author or an admin can unpublish.'
      );
    }
    const test = await prisma.exam.findUnique({
      where: { id: req.params.id },
      include: { examProblemAssignments: { select: { problemId: true } } },
    });
    if (!test) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found.');

    const revisionCheck = await checkExamRevision(req.params.id, req.body?.baseRevision);
    if (sendRevisionError(res, revisionCheck)) return;

    const problemIds = test.examProblemAssignments.map((a) => a.problemId);
    const placements = await prisma.officialPlacement.findMany({
      where: { examId: test.id, problemId: { in: problemIds } },
    });

    const thawedIds = [];
    for (const placement of placements) {
      const other = await prisma.officialPlacement.count({
        where: { problemId: placement.problemId, examId: { not: test.id } },
      });
      if (other === 0) {
        await prisma.problem.update({
          where: { id: placement.problemId },
          data: { archiveStatus: 'Active', stage: 'Idea', ...scoutAuditResetFields() },
        });
        thawedIds.push(placement.problemId);
      }
      await prisma.officialPlacement.delete({ where: { id: placement.id } });
    }
    await closeScoutFindingsForProblems({ db: privilegedDb, problemIds: thawedIds });

    const updated = await prisma.exam.findUnique({
      where: { id: test.id },
      include: problemInclude,
    });

    res.json({ test: await serializeExamForViewer(updated, req) });
  } catch (error) {
    console.error('Unpublish official error:', error);
    sendError(res, 500, 'FAILED_TO_UNPUBLISH_OFFICIAL', 'Failed to unpublish official.');
  }
});

/* ── Lock the exam ─────────────────────────────────────────────── */
router.post('/:id/lock', authenticate, async (req, res) => {
  try {
    if (!isAdmin(req.activeMembership))
      return sendError(res, 403, 'ADMIN_ACCESS_REQUIRED', 'Admin access required.');
    const { timeLimit } = req.body;
    if (!timeLimit || isNaN(parseInt(timeLimit)) || parseInt(timeLimit) < 1) {
      return sendError(res, 400, 'A_VALID_TIME_LIMIT_IS_REQUIRED', 'A valid time limit is required.');
    }
    // Audit fix: admin-only is not enough — the exam must belong to the
    // caller's org (the app role bypasses RLS, so app-layer scope is enforcement).
    const organization = await getCurrentOrganization(prisma, req.userId);
    const owned = await prisma.exam.findFirst({
      where: { id: req.params.id, organizationId: organization.id },
      select: { id: true },
    });
    if (!owned) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');

    const revisionCheck = await checkExamRevision(owned.id, req.body?.baseRevision);
    if (sendRevisionError(res, revisionCheck)) return;

    const test = await prisma.exam.update({
      where: { id: owned.id },
      data: { isLocked: true, lockedAt: new Date(), timeLimit: parseInt(timeLimit) },
    });
    res.json(await serializeExamForViewer(test, req));
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_LOCK_EXAM', 'Failed to lock exam');
  }
});

/* ── Unlock ─────────────────────────────────────────────────────── */
router.post('/:id/unlock', authenticate, async (req, res) => {
  try {
    if (!isAdmin(req.activeMembership))
      return sendError(res, 403, 'ADMIN_ACCESS_REQUIRED', 'Admin access required.');
    // Audit fix: org-scope the exam before operating (RLS is bypassed by the app role).
    const organization = await getCurrentOrganization(prisma, req.userId);
    const owned = await prisma.exam.findFirst({
      where: { id: req.params.id, organizationId: organization.id },
      select: { id: true },
    });
    if (!owned) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');

    const revisionCheck = await checkExamRevision(owned.id, req.body?.baseRevision);
    if (sendRevisionError(res, revisionCheck)) return;

    const test = await prisma.exam.update({
      where: { id: owned.id },
      data: {
        isLocked: false,
        lockedAt: null,
      },
    });
    res.json(await serializeExamForViewer(test, req));
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_UNLOCK_EXAM', 'Failed to unlock exam');
  }
});

/* ── Delete exam ────────────────────────────────────────────────── */
router.delete('/:id', authenticate, async (req, res) => {
  try {
    if (!(await canEdit(req.params.id, req.userId, req.activeMembership))) {
      return sendError(
        res,
        403,
        'ONLY_THE_AUTHOR_OR_AN_ADMIN_CAN_DELETE',
        'Only the author or an admin can delete.'
      );
    }
    await deleteTestWithReviewData(req.params.id);
    res.json({ success: true });
  } catch (error) {
    console.error(`[exams] Failed to delete exam ${req.params.id}:`, error);
    sendError(res, 500, 'FAILED_TO_DELETE_EXAM', 'Failed to delete exam', error);
  }
});

/* ── Comments ───────────────────────────────────────────────────── */
router.get('/:id/comments', authenticate, async (req, res) => {
  try {
    // Audit fix: scope comments to the caller's org. The app connects as the
    // postgres role (RLS bypassed), so app-layer org checks are the enforcement.
    const organization = await getCurrentOrganization(prisma, req.userId);
    const exam = await prisma.exam.findFirst({
      where: { id: req.params.id, organizationId: organization.id },
      select: { id: true },
    });
    if (!exam) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');
    if (!(await canView(req.params.id, req.userId, req.activeMembership))) {
      return sendError(res, 403, 'EXAM_ACCESS_DENIED', 'You do not have access to this exam.');
    }
    const comments = await prisma.examComment.findMany({
      where: { examId: exam.id },
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            firstNameCiphertext: true,
            lastName: true,
            lastNameCiphertext: true,
            initials: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    res.json(comments.map(serializeExamComment));
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_FETCH_COMMENTS', 'Failed to fetch comments');
  }
});

/* ── Testsolve invites ─────────────────────────────────────────── */
// The invite dialog needs the current password before it offers to change it.
// This is the same permission gate as sending an invite; the password never
// appears on the ordinary exam read.
router.get('/:id/testsolve/config', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const mayInvite = await canInviteTestsolversForExam(req, organization);
    if (!mayInvite) {
      return sendError(res, 403, 'TESTSOLVE_INVITE_ACCESS_REQUIRED', 'You cannot invite test-solvers to this exam.');
    }
    const exam = await prisma.exam.findFirst({
      where: { id: req.params.id, organizationId: organization.id },
      select: {
        id: true,
        timeLimit: true,
        testsolvePassword: true,
        testsolvePasswordCiphertext: true,
      },
    });
    if (!exam) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');
    res.set('Cache-Control', 'private, no-store');
    return res.json({
      password: readEncrypted(exam, 'testsolvePassword', 'testsolvePasswordCiphertext') || '',
      timeLimit: exam.timeLimit || null,
    });
  } catch (error) {
    console.error('Fetch testsolve config error:', error);
    return sendError(res, 500, 'FAILED_TO_FETCH_TESTSOLVE_CONFIG', 'Could not load the test-solve settings.');
  }
});

// Creates the internal invitation rows and puts the exam into the locked,
// active validation state in one transaction-shaped operation. The password
// is set here and sent to each invited member's inbox; it is never returned
// by the ordinary exam serializer.
router.post('/:id/testsolve/invite', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const mayInvite = await canInviteTestsolversForExam(req, organization);
    if (!mayInvite) {
      return sendError(
        res,
        403,
        'TESTSOLVE_INVITE_ACCESS_REQUIRED',
        'Only the exam author, an editor, or a member with edit access and permission can invite test-solvers.'
      );
    }
    const exam = await prisma.exam.findFirst({
      where: { id: req.params.id, organizationId: organization.id },
      select: {
        id: true,
        name: true,
        organizationId: true,
        testsolvePassword: true,
        testsolvePasswordCiphertext: true,
      },
    });
    if (!exam) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');

    const requestedPassword = String(req.body?.password || '').trim();
    if (requestedPassword.length > 64) {
      return sendError(res, 400, 'EXAM_PASSWORD_TOO_LONG', 'Keep the exam password under 64 characters.');
    }

    const rawIds = Array.isArray(req.body?.userIds) ? req.body.userIds : [];
    const userIds = [...new Set(rawIds.map((value) => String(value || '')).filter(Boolean))];
    if (!userIds.length) {
      return sendError(res, 400, 'CHOOSE_AT_LEAST_ONE_TEST_SOLVER', 'Choose at least one test-solver.');
    }
    const timeLimit = parseInt(req.body?.timeLimit, 10);
    if (!Number.isFinite(timeLimit) || timeLimit < 1 || timeLimit > 600) {
      return sendError(res, 400, 'A_VALID_TIME_LIMIT_IS_REQUIRED', 'A valid time limit is required.');
    }

    const memberships = await prisma.organizationMembership.findMany({
      where: { organizationId: organization.id, userId: { in: userIds } },
      select: { userId: true },
    });
    const memberIds = memberships.map((row) => row.userId);
    if (memberIds.length !== userIds.length) {
      return sendError(
        res,
        400,
        'EVERY_TEST_SOLVER_MUST_BE_IN_THIS_WORKSPACE',
        'Every test-solver must be an approved member of this workspace.',
      );
    }

    // A blank password from an older client keeps the current one instead of
    // silently invalidating every solver already holding it.
    const existingPassword =
      readEncrypted(exam, 'testsolvePassword', 'testsolvePasswordCiphertext') || '';
    const password = requestedPassword || existingPassword || String(crypto.randomInt(100000, 1000000));
    const updated = await prisma.exam.update({
      where: { id: exam.id },
      data: {
        ...examSecureData({ testsolvePassword: password }),
        isLocked: true,
        lockedAt: new Date(),
        testsolveStatus: 'active',
        timeLimit,
        testsolveVersion: { increment: 1 },
        revision: { increment: 1 },
        updatedBy: req.userId,
      },
      include: problemInclude,
    });

    await prisma.testsolveInvite.createMany({
      data: memberIds.map((userId) => ({
        organizationId: organization.id,
        examId: exam.id,
        userId,
      })),
      skipDuplicates: true,
    });
    // Re-inviting the same member should put the task back in front of them.
    await prisma.testsolveInvite.updateMany({
      where: { examId: exam.id, organizationId: organization.id, userId: { in: memberIds } },
      data: { acceptedAt: null },
    });

    const inviter = await prisma.user
      .findUnique({
        where: { id: req.userId },
        select: { firstName: true, lastName: true, firstNameCiphertext: true, lastNameCiphertext: true },
      })
      .catch(() => null);
    const inviterName =
      [
        readEncrypted(inviter, 'firstName', 'firstNameCiphertext', inviter?.firstName || ''),
        readEncrypted(inviter, 'lastName', 'lastNameCiphertext', inviter?.lastName || ''),
      ]
        .filter(Boolean)
        .join(' ')
        .trim() || 'A teammate';
    await privilegedDb.notification.createMany({
      data: memberIds
        .filter((userId) => userId !== req.userId)
        .map((userId) => ({
          userId,
          organizationId: organization.id,
          type: 'testsolve_invite',
          title: `${inviterName} invited you to test-solve ${exam.name}`,
          message: `Password: ${password}. Time limit: ${timeLimit} minutes.`,
          actionPath: `/exams/${exam.id}/testsolve`,
        })),
    });

    const invites = await prisma.testsolveInvite.findMany({
      where: { examId: exam.id, userId: { in: memberIds } },
      select: { id: true, userId: true, createdAt: true },
    });

    res.json({
      exam: await serializeExamForViewer(updated, req),
      invites,
      password,
      timeLimit,
    });
  } catch (error) {
    console.error('Create testsolve invites error:', error);
    sendError(res, 500, 'FAILED_TO_CREATE_TESTSOLVE_INVITES', 'Could not create test-solve invites.');
  }
});

/* ── Testsolve sessions ─────────────────────────────────────────── */
router.get('/:id/testsolve/sessions', authenticate, async (req, res) => {
  try {
    if (!isAdmin(req.activeMembership)) {
      return sendError(res, 403, 'ADMIN_ACCESS_REQUIRED', 'Admin access required.');
    }
    const organization = await getCurrentOrganization(prisma, req.userId);
    const exam = await prisma.exam.findFirst({
      where: { id: req.params.id, organizationId: organization.id },
      select: { id: true },
    });
    if (!exam) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');
    const sessions = await prisma.testsolveSession.findMany({
      where: { examId: exam.id },
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            firstNameCiphertext: true,
            lastName: true,
            lastNameCiphertext: true,
            email: true,
            emailCiphertext: true,
            initials: true,
          },
        },
        problemResponses: true,
        overall: true,
      },
      orderBy: { submittedAt: 'desc' },
    });
    res.json(
      sessions.map((session) => ({
        ...session,
        user: serializeUser(session.user),
        problemResponses: (session.problemResponses || []).map(serializeExamsolveResponse),
        overall: serializeExamsolveOverall(session.overall),
      }))
    );
  } catch (error) {
    console.error('Fetch testsolve sessions error:', error);
    sendError(res, 500, 'FAILED_TO_FETCH_SESSIONS', 'Failed to fetch sessions');
  }
});

router.post('/:id/comments', authenticate, async (req, res) => {
  try {
    const { body } = req.body;
    if (!body?.trim()) return sendError(res, 400, 'COMMENT_BODY_IS_REQUIRED', 'Comment body is required.');
    // Audit fix: only members of the exam's org may comment on it.
    const organization = await getCurrentOrganization(prisma, req.userId);
    const exam = await prisma.exam.findFirst({
      where: { id: req.params.id, organizationId: organization.id },
      select: { id: true },
    });
    if (!exam) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');
    if (
      !canCommentExamRecord({
        exam: req.examRecord || exam,
        userId: req.userId,
        membership: req.activeMembership,
        organization,
      })
    ) {
      return sendError(
        res,
        403,
        'EXAM_COMMENT_ACCESS_REQUIRED',
        'You have view-only access to this exam.'
      );
    }
    const comment = await prisma.examComment.create({
      data: { examId: exam.id, userId: req.userId, ...examCommentSecureData(body.trim()) },
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            firstNameCiphertext: true,
            lastName: true,
            lastNameCiphertext: true,
            initials: true,
          },
        },
      },
    });
    res.json(serializeExamComment(comment));
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_POST_COMMENT', 'Failed to post comment');
  }
});

router.delete('/:id/comments/:commentId', authenticate, async (req, res) => {
  try {
    // Audit fix: scope the comment lookup to the exam AND the caller's org
    // (the app role bypasses RLS, so app-layer scoping is the enforcement).
    const organization = await getCurrentOrganization(prisma, req.userId);
    const comment = await prisma.examComment.findFirst({
      where: {
        id: req.params.commentId,
        examId: req.params.id,
        exam: { organizationId: organization.id },
      },
    });
    if (!comment) return sendError(res, 404, 'COMMENT_NOT_FOUND', 'Comment not found');
    const canModerate = canEditExamRecord({
      exam: req.examRecord || {},
      userId: req.userId,
      membership: req.activeMembership,
      organization,
    });
    if (comment.userId !== req.userId && !canModerate) {
      return sendError(res, 403, 'CANNOT_DELETE_THIS_COMMENT', 'Cannot delete this comment.');
    }
    await prisma.examComment.delete({ where: { id: comment.id } });
    res.json({ success: true });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_DELETE_COMMENT', 'Failed to delete comment');
  }
});

/* ── Exam revision history ─────────────────────────────────────── */
router.get('/:id/revisions', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const exam = await prisma.exam.findFirst({
      where: { id: req.params.id, organizationId: organization.id },
      select: { id: true, authorId: true, organizationId: true, access: true },
    });
    if (!exam) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');
    if (!(await canView(req.params.id, req.userId, req.activeMembership))) {
      return sendError(res, 403, 'EXAM_ACCESS_DENIED', 'You do not have access to this exam.');
    }
    const viewerAccess = examViewerAccess({
      exam,
      userId: req.userId,
      membership: req.activeMembership,
      organization,
    });
    const canReadSource = Boolean(viewerAccess.canEdit);
    const redactChanges = (changes) => {
      if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return changes;
      const next = { ...changes };
      delete next.packetConfig;
      delete next.slots;
      return next;
    };

    const revisions = await prisma.examRevision.findMany({
      where: { examId: exam.id },
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            firstNameCiphertext: true,
            lastName: true,
            lastNameCiphertext: true,
            initials: true,
          },
        },
      },
      orderBy: { version: 'desc' },
    });

    res.set('Cache-Control', 'private, no-store');
    res.json(
      revisions.map((rev) => ({
        id: rev.id,
        version: rev.version,
        changes: canReadSource ? rev.changes : redactChanges(rev.changes),
        snapshot: canReadSource
          ? rev.snapshot
          : redactExamPayload(rev.snapshot, {
              userId: req.userId,
              examAuthorId: exam.authorId,
              canEditExam: false,
            }),
        createdAt: rev.createdAt,
        user: serializeUser(rev.user),
      }))
    );
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_FETCH_REVISIONS', 'Failed to fetch revisions', error);
  }
});

/* Restore a revision: write back the `old` side of every content field it
   changed. Slots carry pins and drift of their own, so a revision that only
   moved problems is reported instead of half-applied. */
const RESTORABLE_EXAM_FIELDS = new Set([
  'name',
  'competition',
  'description',
  'roundType',
  'roundName',
  'examTopics',
  'sections',
  'timeLimit',
  'documentKind',
  'packetConfig',
  'frontPage',
  'preamble',
  'targetDate',
  'priority',
  'lifecycle',
]);

router.post('/:id/revisions/:version/restore', authenticate, async (req, res) => {
  try {
    if (!(await canEdit(req.params.id, req.userId, req.activeMembership))) {
      return sendError(res, 403, 'NOT_AUTHORIZED', 'Only the author or an admin can restore this exam.');
    }
    const version = Number(req.params.version);
    if (!Number.isInteger(version) || version < 1) {
      return sendError(res, 400, 'INVALID_VERSION', 'version must be a positive whole number.');
    }
    const revision = await prisma.examRevision.findFirst({
      where: { examId: req.params.id, version },
      select: { id: true, changes: true, snapshot: true },
    });
    if (!revision) return sendError(res, 404, 'REVISION_NOT_FOUND', 'Revision not found');

    const changes = revision.changes && typeof revision.changes === 'object' ? revision.changes : {};
    const snapshot =
      revision.snapshot && typeof revision.snapshot === 'object' && !Array.isArray(revision.snapshot)
        ? revision.snapshot
        : null;
    const data = {};
    if (snapshot) {
      // A stored snapshot is the complete state at that version. Restoring
      // "this version" must reproduce it, not undo only the last delta (which
      // would silently land on the version before it). Older revisions without
      // a snapshot keep the legacy delta fallback below.
      for (const field of RESTORABLE_EXAM_FIELDS) {
        if (snapshot[field] !== undefined) data[field] = snapshot[field];
      }
    } else {
      for (const [field, delta] of Object.entries(changes)) {
        if (!RESTORABLE_EXAM_FIELDS.has(field)) continue;
        if (!delta || typeof delta !== 'object' || !('old' in delta)) continue;
        data[field] = delta.old;
      }
    }
    const secure = {};
    for (const field of ['name', 'competition', 'description']) {
      if (data[field] === undefined) continue;
      // These three live encrypted; writing the plain column would bypass the
      // envelope the read path expects.
      if (typeof examSecureData === 'function') {
        Object.assign(secure, examSecureData({ [field]: data[field] }));
      } else {
        secure[field] = data[field];
      }
      delete data[field];
    }
    Object.assign(data, secure);
    if (!Object.keys(data).length) {
      return sendError(
        res,
        400,
        'NOTHING_TO_RESTORE',
        'That revision only changed assigned problems. Restore those from the paper’s slots instead.'
      );
    }

    const before = await prisma.exam.findUnique({ where: { id: req.params.id } });
    if (!before) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');
    const beforeSerialized = serializeExam(before);
    const updated = await prisma.exam.update({
      where: { id: req.params.id },
      data,
      include: problemInclude,
    });

    const afterSerialized = serializeExam(updated);
    const restoredChanges = {};
    for (const field of RESTORABLE_EXAM_FIELDS) {
      const oldValue = beforeSerialized?.[field] ?? null;
      // Record the plaintext being restored, never the encrypted placeholder
      // `examSecureData` writes into the name/competition/description columns.
      const nextValue = afterSerialized?.[field] ?? null;
      if (normField(oldValue) !== normField(nextValue)) {
        restoredChanges[field] = { old: oldValue, new: nextValue };
      }
    }
    await recordExamRevision(req.params.id, req.userId, restoredChanges);
    res.json(await serializeExamForViewer(updated, req));
  } catch (error) {
    console.error('Restore exam revision error:', error);
    sendError(res, 500, 'FAILED_TO_RESTORE_REVISION', 'Failed to restore revision', error);
  }
});

/* ── Shortlist (star problems for an exam) ──────────────────────── */
router.post('/:id/shortlist', authenticate, async (req, res) => {
  try {
    if (!(await canEdit(req.params.id, req.userId, req.activeMembership))) {
      return sendError(
        res,
        403,
        'ONLY_THE_AUTHOR_OR_AN_ADMIN_CAN_EDIT_THIS_EXAM',
        'Only the author or an admin can edit this exam.'
      );
    }
    const { problemId } = req.body;
    if (!problemId) return sendError(res, 400, 'PROBLEM_ID_REQUIRED', 'problemId is required.');

    const claim = await claimExamRevision(req.params.id, req.userId, req.body?.baseRevision);
    if (sendRevisionError(res, claim)) return;

    const exam = await prisma.exam.findUnique({
      where: { id: req.params.id },
      select: { shortlistedProblemIds: true },
    });
    if (!exam) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');

    if (exam.shortlistedProblemIds.includes(problemId)) {
      const current = await prisma.exam.findUnique({ where: { id: req.params.id }, include: problemInclude });
      return res.json(await serializeExamForViewer(current, req));
    }

    const updated = await prisma.exam.update({
      where: { id: req.params.id },
      data: { shortlistedProblemIds: { push: problemId } },
      include: problemInclude,
    });
    await recordExamRevision(req.params.id, req.userId, {
      shortlist: { old: exam.shortlistedProblemIds, new: updated.shortlistedProblemIds },
    });
    res.json(await serializeExamForViewer(updated, req));
  } catch (error) {
    console.error('Shortlist add error:', error);
    sendError(res, 500, 'FAILED_TO_SHORTLIST_PROBLEM', 'Failed to shortlist problem');
  }
});

router.delete('/:id/shortlist/:problemId', authenticate, async (req, res) => {
  try {
    if (!(await canEdit(req.params.id, req.userId, req.activeMembership))) {
      return sendError(
        res,
        403,
        'ONLY_THE_AUTHOR_OR_AN_ADMIN_CAN_EDIT_THIS_EXAM',
        'Only the author or an admin can edit this exam.'
      );
    }
    const claim = await claimExamRevision(req.params.id, req.userId, req.body?.baseRevision);
    if (sendRevisionError(res, claim)) return;

    const exam = await prisma.exam.findUnique({
      where: { id: req.params.id },
      select: { shortlistedProblemIds: true },
    });
    if (!exam) return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found');

    const updated = await prisma.exam.update({
      where: { id: req.params.id },
      data: {
        shortlistedProblemIds: exam.shortlistedProblemIds.filter((pid) => pid !== req.params.problemId),
      },
      include: problemInclude,
    });
    await recordExamRevision(req.params.id, req.userId, {
      shortlist: { old: exam.shortlistedProblemIds, new: updated.shortlistedProblemIds },
    });
    res.json(await serializeExamForViewer(updated, req));
  } catch (error) {
    console.error('Shortlist remove error:', error);
    sendError(res, 500, 'FAILED_TO_UNSHORTLIST_PROBLEM', 'Failed to remove problem from shortlist');
  }
});

export default router;
