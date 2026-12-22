/*
 * T6/T9 — CSV import (COMPOSE/GitLab best-effort).
 *
 *   POST /api/import/preview — parse a CSV, return a per-row report (no writes)
 *   POST /api/import/commit  — re-parse and create the VALID rows only
 *
 * Whole-file failures (empty / too large / too many rows) return a clear
 * reject reason. Per-row failures (missing content, missing tags, formula
 * injection) are reported and skipped — the partial import lands what is good.
 */
import express from 'express';
import { sendError, badRequest } from '../lib/apiError.js';
import prisma from '../lib/db.js';
import { assertPlanAllows } from '../lib/billing.js';
import { canAdministerContent } from '../lib/organization.js';
import { forbidden } from '../lib/apiError.js';
import { problemSecureData } from '../lib/secureRecords.js';
import { formatProblemDisplayId, normalizeProblemIdPrefix } from '../lib/problemIds.js';
import { buildImportReport, isFormulaInjection, normalizeImportStage, isValidImportStage } from '../lib/csvImport.js';
import {
  MAX_ATTACHMENT_BYTES,
  attachmentQuotaBytes,
  organizationAttachmentBytes,
  payloadAttachments,
} from '../lib/attachments.js';
import { canonicalStatementHash } from '../lib/problemDuplicates.js';
import { indexProblemSearch } from '../lib/searchIndex.js';
import {
  MAX_SOURCE_BYTES,
  extractPdfText,
  parseProblemIds,
  parseZipProblems,
  splitTexProblems,
} from '../lib/sourceImport.js';

const router = express.Router();

const REJECT_REASONS = {
  empty: 'The file is empty.',
  too_large: 'The file exceeds the 5MB size limit.',
  too_many_rows: 'The file has more than 5000 rows.',
};

/* Compute the org's next display ID once (global_number policy), then assign
   sequentially — avoids O(N²) re-querying during a bulk import. */
const displayIdSequencer = async (organizationId, prefix) => {
  const existing = await prisma.problem.findMany({
    where: { organizationId, displayId: { not: null } },
    select: { displayId: true },
  });
  let max = 0;
  for (const p of existing) {
    const match = String(p.displayId || '').match(new RegExp(`^${prefix}-?(\\d+)$`, 'i'));
    if (match) max = Math.max(max, Number(match[1]));
  }
  return {
    next() {
      max += 1;
      return formatProblemDisplayId(prefix, max, 'global_number');
    },
  };
};

/* ── POST /api/import/preview ─────────────────────────────────────────── */
const previewError = (code, message, statusCode = 400) =>
  Object.assign(new Error(message), { statusCode, code });

const readSourceUpload = (body = {}) => {
  const fileName = String(body.fileName || '').trim();
  const raw = typeof body.fileBase64 === 'string' ? body.fileBase64 : '';
  if (!raw || !fileName) return null;
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  if (!['csv', 'tex', 'zip', 'pdf'].includes(ext)) {
    throw previewError('SOURCE_TYPE_UNSUPPORTED', 'Drop a CSV, TeX, ZIP or PDF file.');
  }
  const buffer = Buffer.from(raw.replace(/^data:[^,]*,/, ''), 'base64');
  if (!buffer.length) throw previewError('EMPTY_FILE', 'That file is empty.');
  if (buffer.length > MAX_SOURCE_BYTES) {
    throw previewError('SOURCE_TOO_LARGE', 'The file exceeds the 5MB limit.');
  }
  return { fileName, ext, buffer };
};

const deriveImportSource = (payload) => {
  const file = String(payload?.sourceFile || '').trim();
  return /\.(tex|zip)$/i.test(file) ? 'tex' : 'csv';
};

const normalizeImportDifficulty = (value) => {
  if (value === undefined || value === null || String(value).trim() === '') return 5;
  const number = Number(value);
  if (!Number.isFinite(number)) return 5;
  return Math.min(10, Math.max(1, Math.round(number)));
};

/* Rebuild a trusted payload for an edited/committed row. The client sends the
   preview row back, so every field that controls storage is revalidated here;
   client flags such as source:'tex' never bypass validation. */
const normalizeCommitRow = (row) => {
  const payload = row?.payload;
  if (!payload || typeof payload !== 'object') return { error: 'Invalid row.' };
  const latex = String(payload.latex || '').trim();
  if (!latex) return { error: 'Missing problem content.' };
  const topics = (Array.isArray(payload.topics) ? payload.topics : [])
    .map((topic) => String(topic || '').trim())
    .filter(Boolean)
    .slice(0, 12);
  if (!topics.length) return { error: 'Missing topics/tags.' };
  const answer = String(payload.answer ?? '').trim();
  const solution = String(payload.solution ?? '').trim();
  const notes = String(payload.notes ?? '').trim();
  const rawStage = payload.stage;
  let stage = 'Idea';
  if (rawStage !== undefined && rawStage !== null && String(rawStage).trim() !== '') {
    stage = normalizeImportStage(rawStage, { fallback: null });
    if (!isValidImportStage(stage)) return { error: `Invalid stage "${String(rawStage).slice(0, 40)}".` };
  }
  for (const [label, value, allowNumericNegative] of [
    ['content', latex, false],
    ['answer', answer, true],
    ['solution', solution, false],
    ['notes', notes, false],
  ]) {
    if (value && isFormulaInjection(value, { allowNumericNegative })) {
      return { error: `"${label}" starts with a formula character (= + - @) and was rejected.` };
    }
  }
  const payloadOut = {
    latex,
    topics,
    difficulty: normalizeImportDifficulty(payload.difficulty ?? payload.quality),
    quality: normalizeImportDifficulty(payload.difficulty ?? payload.quality),
    answer,
    solution,
    notes,
    sourceNotes: String(payload.sourceNotes || '').slice(0, 4000),
    examType: String(payload.examType || 'Numerical Response').trim().slice(0, 80) || 'Numerical Response',
    stage,
  };
  return { payload: payloadOut, source: deriveImportSource(payload) };
};

const sourceRow = (problem, index) => ({
  index,
  valid: Boolean(String(problem.latex || '').trim()),
  errors: String(problem.latex || '').trim() ? [] : ['Missing problem content.'],
  payload: problem,
  latex: problem.latex,
  solution: problem.solution,
  answer: problem.answer,
  notes: problem.notes,
  topics: problem.topics,
  difficulty: problem.difficulty,
  quality: problem.difficulty,
  stage: problem.stage,
  examType: problem.examType,
  source: problem.source,
  sourceFile: problem.sourceFile,
});

const sendCsvReport = (res, report) => {
  if (report.truncated || report.reason) {
    return badRequest(
      res,
      'IMPORT_REJECTED',
      REJECT_REASONS[report.reason] || 'The file could not be imported.'
    );
  }
  const rows = report.rows.map(({ index, payload, errors, valid }) => ({
    index,
    valid,
    errors,
    payload,
    latex: payload.latex,
    solution: payload.solution,
    answer: payload.answer,
    notes: payload.notes,
    topics: payload.topics,
    difficulty: payload.difficulty ?? payload.quality,
    quality: payload.difficulty ?? payload.quality,
    stage: payload.stage,
    examType: payload.examType,
  }));
  return res.json({ rows, validCount: report.validCount, errorCount: report.errorCount });
};

/* A PDF is a paper, not a source of new statements. Read its printed IDs and
   answer from the bank: matched IDs come back in reading order, and anything
   the bank does not have is named rather than invented. */
const sendPdfRebuild = async (req, res, upload) => {
  if (!canAdministerContent(req.activeMembership, req.activeOrganization)) {
    return forbidden(res, 'ADMIN_ACCESS_REQUIRED', 'Admin access required to rebuild a paper.');
  }
  const organization = req.activeOrganization;
  if (!organization) return badRequest(res, 'NO_TEAM_ACCESS', 'No team access.');

  const text = await extractPdfText(upload.buffer);
  const ids = parseProblemIds(text);
  const problems = ids.length
    ? await prisma.problem.findMany({
        where: {
          organizationId: organization.id,
          OR: [{ displayId: { in: ids } }, { displayIdAliases: { hasSome: ids } }],
        },
        select: { id: true, displayId: true, displayIdAliases: true, stage: true, topics: true },
      })
    : [];

  const byId = new Map();
  for (const problem of problems) {
    for (const id of [problem.displayId, ...(problem.displayIdAliases || [])]) {
      if (id) byId.set(String(id).toUpperCase(), problem);
    }
  }

  const matched = [];
  const missing = [];
  for (const id of ids) {
    const problem = byId.get(id);
    if (problem) {
      matched.push({
        id: problem.id,
        displayId: problem.displayId || id,
        stage: problem.stage,
        topics: problem.topics || [],
      });
    } else {
      missing.push(id);
    }
  }

  return res.json({
    rows: [],
    validCount: matched.length,
    errorCount: missing.length,
    rebuild: { total: ids.length, matched, missing },
  });
};

const handlePreview = async (req, res) => {
  try {
    const upload = readSourceUpload(req.body);
    if (upload?.ext === 'csv') {
      return sendCsvReport(res, buildImportReport(upload.buffer.toString('utf8')));
    }
    if (upload?.ext === 'pdf') {
      return await sendPdfRebuild(req, res, upload);
    }
    if (upload) {
      const problems =
        upload.ext === 'zip'
          ? parseZipProblems(upload.buffer)
          : splitTexProblems(upload.buffer.toString('utf8'), { fileName: upload.fileName });
      const rows = problems.map(sourceRow);
      return res.json({
        rows,
        validCount: rows.filter((row) => row.valid).length,
        errorCount: rows.filter((row) => !row.valid).length,
        source: upload.ext,
      });
    }

    const csv = typeof req.body.csv === 'string' ? req.body.csv : typeof req.body.text === 'string' ? req.body.text : '';
    return sendCsvReport(res, buildImportReport(csv));
  } catch (error) {
    if (error.statusCode) {
      return sendError(res, error.statusCode, error.code || 'IMPORT_REJECTED', error.message);
    }
    console.error('Import preview error:', error);
    sendError(res, 500, 'IMPORT_PREVIEW_FAILED', 'Could not preview the file.');
  }
};

router.post('/preview', handlePreview);
router.post('/smart-paste', handlePreview);

/* ── POST /api/import/commit ──────────────────────────────────────────── */
router.post('/commit', async (req, res) => {
  try {
    const organization = req.activeOrganization;
    if (!organization) return badRequest(res, 'NO_TEAM_ACCESS', 'No team access.');
    if (!canAdministerContent(req.activeMembership, req.activeOrganization)) {
      return forbidden(res, 'ADMIN_ACCESS_REQUIRED', 'Admin access required to import problems.');
    }
    const entitlement = await assertPlanAllows(prisma, organization, 'problems');

    let validRows = [];
    let errorCount = 0;
    const invalidRows = [];

    if (Array.isArray(req.body.rows) && req.body.rows.length > 0) {
      // User committed edited in-app rows directly. Revalidate every row here;
      // never trust client source flags, stages, or nested payload fields.
      req.body.rows.forEach((r, i) => {
        const index = r?.index || i + 1;
        if (!r || r.valid === false || r.payload?.valid === false) {
          invalidRows.push({ index, reason: 'Row is not valid.' });
          return;
        }
        const normalized = normalizeCommitRow(r);
        if (normalized.error) {
          invalidRows.push({ index, reason: normalized.error });
          return;
        }
        validRows.push({ index, payload: normalized.payload, source: normalized.source });
      });
      errorCount = req.body.rows.length - validRows.length;
    } else {
      const csv = typeof req.body.csv === 'string' ? req.body.csv : '';
      const report = buildImportReport(csv);
      if (report.truncated || report.reason) {
        return badRequest(
          res,
          'IMPORT_REJECTED',
          REJECT_REASONS[report.reason] || 'The file could not be imported.'
        );
      }
      validRows = report.rows.filter((r) => r.valid);
      errorCount = report.errorCount;
    }

    if (validRows.length === 0) {
      return badRequest(res, 'NO_VALID_ROWS', 'No valid rows to import.');
    }

    const problemLimit = entitlement?.limits?.problems;
    let remainingProblemSlots = Number.isFinite(problemLimit)
      ? Math.max(0, problemLimit - (entitlement?.usage?.problems || 0))
      : null;
    const quotaBytes = attachmentQuotaBytes(organization);
    let usedAttachmentBytes = null;
    let incomingAttachmentBytes = 0;
    const getUsedAttachmentBytes = async () => {
      if (usedAttachmentBytes === null) {
        usedAttachmentBytes = await organizationAttachmentBytes(organization.id);
      }
      return usedAttachmentBytes;
    };

    const seq = await displayIdSequencer(
      organization.id,
      normalizeProblemIdPrefix(organization.problemIdPrefix)
    );
    const created = [];
    const failed = [...invalidRows];

    // A CSV import is exactly where duplicates get in: the same statement
    // pasted twice, or a file that overlaps what is already in the bank. Match
    // on the normalized fingerprint and report the row against the problem it
    // duplicates instead of importing a second copy.
    const knownHashes = new Map(
      (
        await prisma.problem.findMany({
          where: { organizationId: organization.id, canonicalHash: { not: null } },
          select: { canonicalHash: true, displayId: true },
        })
      ).map((row) => [row.canonicalHash, row.displayId])
    );

    for (const { index, payload } of validRows) {
      if (remainingProblemSlots !== null && remainingProblemSlots <= 0) {
        failed.push({ index, reason: 'Plan problem limit reached.' });
        continue;
      }
      const sizes = payloadAttachments([payload.latex, payload.solution, payload.answer, payload.notes]);
      if (sizes.some((bytes) => bytes > MAX_ATTACHMENT_BYTES)) {
        failed.push({ index, reason: 'Each attachment must be 2MB or smaller.' });
        continue;
      }
      const rowAttachmentBytes = sizes.reduce((sum, bytes) => sum + bytes, 0);
      if (rowAttachmentBytes > 0) {
        const used = await getUsedAttachmentBytes();
        if (used + incomingAttachmentBytes + rowAttachmentBytes > quotaBytes) {
          failed.push({ index, reason: 'Attachment storage quota exceeded.' });
          continue;
        }
        incomingAttachmentBytes += rowAttachmentBytes;
      }
      try {
        const canonicalHash = canonicalStatementHash(payload.latex);
        if (canonicalHash && knownHashes.has(canonicalHash)) {
          failed.push({ index, reason: `Duplicate of ${knownHashes.get(canonicalHash)}` });
          continue;
        }
        // A concurrent create can claim the sequencer's next ID; on that exact
        // unique-constraint clash, advance to the following ID and retry rather
        // than failing the whole row.
        let problem;
        for (let attempt = 0; attempt < 5; attempt += 1) {
          const displayId = seq.next();
          try {
            problem = await prisma.problem.create({
              data: {
                displayId,
                organizationId: organization.id,
                authorId: req.userId,
                ...problemSecureData({
                  latex: payload.latex,
                  solution: payload.solution,
                  answer: payload.answer,
                  notes: payload.notes,
                  sourceNotes: payload.sourceNotes,
                }),
                topics: payload.topics,
                difficulty: payload.difficulty ?? payload.quality,
                stage: payload.stage,
                canonicalHash,
                examType: payload.examType,
              },
            });
            break;
          } catch (createError) {
            if (createError?.code !== 'P2002' || attempt === 4) throw createError;
          }
        }
        if (canonicalHash) knownHashes.set(canonicalHash, problem.displayId);
        if (remainingProblemSlots !== null) remainingProblemSlots -= 1;
        await indexProblemSearch(problem.id).catch(() => {});
        created.push({ index, displayId: problem.displayId });
      } catch (error) {
        failed.push({ index, reason: String(error?.message || 'create failed').slice(0, 200) });
      }
    }

    res.json({
      created: created.length,
      skipped: errorCount,
      failed: failed.length,
      createdRows: created,
      failedRows: failed,
    });
  } catch (error) {
    if (error.code === 'PLAN_LIMIT_REACHED') {
      return sendError(res, 402, 'PLAN_LIMIT_REACHED', error.message);
    }
    console.error('Import commit error:', error);
    sendError(res, 500, 'IMPORT_COMMIT_FAILED', 'Could not import problems.');
  }
});

export default router;
