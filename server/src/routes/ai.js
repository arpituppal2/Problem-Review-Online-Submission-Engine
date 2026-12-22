import express from 'express';
import {
  executeScout,
  buildScoutChatMessages,
  ScoutHttpError,
  SCOUT_MAX_MESSAGE,
  isReviewLocked,
} from '../lib/scoutSkills.js';
import { SCOUT_MESSAGE_TOO_LONG_ERROR } from '../lib/scoutMessageLimits.js';
import {
  authenticate,
  authenticateDeferredRls,
  enterRlsContext,
  requireWorkspaceAccess,
} from '../middleware/auth.js';
import { reserveAiSlot } from '../lib/aiBudget.js';
import { normalizeScoutAttachments } from '../lib/scoutAttachments.js';
import { aiRateLimiter } from '../middleware/aiRateLimiter.js';
import { sanitizeAiOutput, scanInboundTOS, stripVendorHeaders } from '../middleware/aiSecurityGuard.js';
import { buildSkepticPrompt, isTrivialMathematicalContent } from '../lib/prompts/skepticEditor.js';
import { callNvidiaNim } from '../lib/nvidiaNimClient.js';
import { buildScoutSignals } from '../lib/scoutTools.js';
import { sourceUrlFrames } from '../lib/scoutSourceFrames.js';
import prisma, { privilegedDb } from '../lib/db.js';
import { getCurrentOrganization } from '../lib/organization.js';
import * as organizationLib from '../lib/organization.js';
import { sendError } from '../lib/apiError.js';
import { readEncrypted } from '../lib/security.js';
import { buildAuthorDossier } from '../lib/authorMemory.js';
import { logAiPromptInteraction } from '../lib/aiAuditLogger.js';
import { enqueueScoutCleanup } from '../lib/jobs.js';
import { saveScoutTurn } from '../lib/scoutConversations.js';
import {
  SCOUT_MEMORY_LIMITS,
  readScoutMemory,
  validateScoutMemoryInput,
  writeScoutMemory,
} from '../lib/scoutMemory.js';
import {
  SCOUT_CAPS,
  ScoutThreadError,
  appendTurnMessages,
  createThread,
  deleteThread,
  enforceThreadCap,
  getThread,
  listThreads,
  patchThread,
  planTurnRevision,
  replaceTurnMessages,
  removeTurnMessages,
  shapeMessage,
  shapeThread,
  titleFromMessage,
  generateScoutTitle,
} from '../lib/scoutThreads.js';
import {
  compactThread,
  contextAfterRevision,
  messagesAfterSummary,
  shouldCompact,
  withScoutSummary,
} from '../lib/scoutCompaction.js';
import {
  INSTRUCTIONS_MAX,
  ScoutMemoryError,
  deleteMemory,
  listMemories,
  memoryPromptLines,
  patchMemory,
  readScoutSettings,
  shapeMemory,
  upsertMemory,
  validateScoutSettings,
  writeScoutSettings,
} from '../lib/scoutMemories.js';
import {
  ScoutReportError,
  createScoutReport,
  recordScoutTurn,
  turnEvents,
  validateScoutReportInput,
} from '../lib/scoutReports.js';
import { normalizeScoutAnswers } from '../lib/scoutQuestions.js';
import { applyStrike, checkUserSuspension } from '../lib/aiAbuseTracker.js';
import { redactScoutContext, submittedProblemIds } from '../lib/reviewVisibility.js';
import { pendingEditProposalFromMessages, restoreScoutTurnContext, scopeScoutContext, scoutContextSnapshot } from '../lib/scoutContext.js';
import { publicScoutDailyBrief, scoutDailyBriefChatContext } from '../lib/scoutDailyBrief.js';
import { prepareEditProposalContext } from '../lib/scoutEditProposals.js';
import { scoutAccountOptedIn } from '../lib/v2/capabilities.js';
import { scoutFairShare } from '../lib/scoutFairShare.js';

/** Phase 5 — replies are paragraphs, not essays; one verbose turn must not
 * spend the thread's whole context or the shared minute's headroom. */
const SCOUT_MAX_TOKENS = 16384;

const router = express.Router();

const BUDGET_ERROR_CODES = new Set(['AI_BUSY', 'AI_COOLDOWN', 'AI_COOLING_DOWN', 'AI_RATE_LIMITED']);

/**
 * Internal signal that the per-user admission check already answered the
 * request (429 with Retry-After, or a suspension). The catch block sees the
 * sent headers and stops; nothing is written twice.
 */
class ScoutAdmissionSent extends Error {
  constructor() {
    super('Scout admission already answered the request.');
    this.code = 'SCOUT_ADMISSION_SENT';
  }
}

const sendBudgetError = (res, err) => {
  const retryAfterSec = Math.max(1, Math.ceil(Number(err.retryAfterMs || 1000) / 1000));
  res.set('Retry-After', String(retryAfterSec));
  return sendError(res, 503, err.code, err.message || 'The model is at capacity. Try again shortly.');
};

/**
 * Hold a model slot before opening the request-wide RLS transaction. A turn
 * that never reaches the model (refusal, capability answer, tool-only reply)
 * releases the reservation when the response finishes, returning the token.
 */
const reserveScoutSlot = async (req, res, next) => {
  try {
    const reservation = await reserveAiSlot();
    req.aiReservation = reservation;
    const releaseIfUnused = () => reservation.release();
    res.once('finish', releaseIfUnused);
    res.once('close', releaseIfUnused);
    return next();
  } catch (err) {
    if (BUDGET_ERROR_CODES.has(err.code)) return sendBudgetError(res, err);
    return next(err);
  }
};

/**
 * Scout's only off switch is the member's own account preference. Workspace,
 * platform and role controls do not disable it. Reports are a Scout path too,
 * so they go through the same gate as a chat turn; there is no disabled-but-
 * still-writable surface.
 */
const scoutDisabledFor = async (req) => {
  const account = await prisma.user.findUnique({
    where: { id: req.userId },
    select: { preferences: true },
  });
  const preferences =
    account?.preferences && typeof account.preferences === 'object' && !Array.isArray(account.preferences)
      ? account.preferences
      : {};
  return !scoutAccountOptedIn(preferences);
};

/**
 * GET /api/ai/abuse-status
 * Returns current user's AI suspension and strike status.
 */
router.get('/abuse-status', authenticate, (req, res) => {
  const userId = req.userId || req.user?.id;
  const status = checkUserSuspension(userId);
  return res.json({
    success: true,
    ...status,
  });
});

/**
 * POST /api/ai/analyze-problem
 * Multi-tenant safe, strict 3 RPM, anti-sycophant problem critique & tag proposal.
 */
router.post(
  '/analyze-problem',
  authenticate,
  requireWorkspaceAccess(['write', 'inventory', 'feedback']),
  aiRateLimiter,
  stripVendorHeaders,
  async (req, res) => {
    const startTime = Date.now();
    try {
      const { latex, solution, notes, problemId } = req.body;

      if (!latex && !problemId) {
        return sendError(res, 400, 'LATEX_REQUIRED', 'Problem statement LaTeX or problemId is required.');
      }

      const organization = await getCurrentOrganization(prisma, req.userId);
      if (!organization) {
        return sendError(res, 404, 'ORGANIZATION_NOT_FOUND', 'Active workspace not found.');
      }
      let activeLatex = latex || '';
      let activeSolution = solution || '';
      let activeNotes = notes || '';
      let problemDisplayId = null;

      // Multi-tenant Iron Wall: If problemId is provided, strictly bound to organizationId
      if (problemId) {
        const problem = await prisma.problem.findFirst({
          where: {
            id: problemId,
            organizationId: organization.id,
          },
          select: { id: true, displayId: true, latex: true, solution: true, notes: true },
        });

        if (!problem) {
          return sendError(res, 404, 'PROBLEM_NOT_FOUND', 'Problem not found in this organization.');
        }

        activeLatex = activeLatex || problem.latex || '';
        activeSolution = activeSolution || problem.solution || '';
        activeNotes = activeNotes || problem.notes || '';
        problemDisplayId = problem.displayId || null;
      }

      // Pre-screen inbound content for 18+/NSFW/TOS violations
      const combinedInput = `${activeLatex} ${activeSolution} ${activeNotes}`;
      const tosVerdict = scanInboundTOS(combinedInput);
      if (tosVerdict.violated) {
        const strikeResult = applyStrike(req.userId);
        await logAiPromptInteraction({
          organizationId: organization.id,
          userId: req.userId,
          endpoint: 'analyze-problem',
          promptSummary: activeLatex.slice(0, 150),
          problemId: problemId || null,
          problemDisplayId,
          status: 'tos_violation',
          strikeInfo: strikeResult,
          verdictSummary: 'Blocked: Content violated tournament terms of service (18+ or explicit content).',
          ipAddress: req.ip,
        }).catch(() => {});

        return sendError(
          res,
          400,
          'TOS_VIOLATION',
          `Content flagged for violation of tournament terms of service (explicit or 18+ content). AI access has been suspended for ${strikeResult.durationLabel} (Strike ${strikeResult.strike}).`
        );
      }

      // Contextual Memory: Pull author's prior drafts, topics, and reviewer feedback
      const { dossierText } = await buildAuthorDossier({
        prisma,
        organizationId: organization.id,
        authorId: req.userId,
        excludeProblemId: problemId,
      });

      const messages = buildSkepticPrompt({
        latex: activeLatex,
        solution: activeSolution,
        notes: activeNotes,
        authorDossier: dossierText,
      });

      const response = await callNvidiaNim({
        messages,
        allowedIds: problemId ? [problemId] : [],
      });

function extractJsonFromLlmOutput(rawText = '') {
  if (!rawText || typeof rawText !== 'string') return null;
  const text = rawText.trim();
  // 1. Direct JSON parse
  try {
    return JSON.parse(text);
  } catch {}

  // 2. Markdown code block
  const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (codeBlockMatch && codeBlockMatch[1]) {
    try {
      return JSON.parse(codeBlockMatch[1].trim());
    } catch {}
  }

  // 3. Substring matching between first { and last }
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(text.slice(firstBrace, lastBrace + 1));
    } catch {}
  }

  return null;
}

      const analysis = extractJsonFromLlmOutput(response.content) || {
        tags: ['Olympiad'],
        tropeAlert: 'None',
        edgeCases: ['Verify all edge cases explicitly'],
        provisionalElo: 1600,
        verdict: response.content || 'Analysis generated.',
      };

      const isTrivial = isTrivialMathematicalContent(activeLatex, activeSolution) || analysis.isTrivial;

      const normalized = {
        tags: Array.isArray(analysis.tags) ? analysis.tags.filter((t) => typeof t === 'string' && t.trim()).slice(0, 8) : [],
        tropeAlert: isTrivial
          ? 'Trivial Arithmetic: Ineligible for competition rating'
          : (typeof analysis.tropeAlert === 'string' ? analysis.tropeAlert : 'None'),
        edgeCases: Array.isArray(analysis.edgeCases) ? analysis.edgeCases.filter((c) => typeof c === 'string' && c.trim()) : [],
        provisionalElo: isTrivial || analysis.provisionalElo == null
          ? null
          : (Number.isFinite(analysis.provisionalElo) && analysis.provisionalElo >= 1100 ? Math.round(analysis.provisionalElo) : null),
        isTrivial: !!isTrivial,
        verdict: isTrivial
          ? 'Trivial arithmetic identity with no competitive tournament content. Ineligible for tournament ELO rating.'
          : (typeof analysis.verdict === 'string' ? analysis.verdict : ''),
        authorTrajectory: typeof analysis.authorTrajectory === 'string' ? analysis.authorTrajectory : '',
      };

      // Persist suggestedTags if analyzing an existing problem in this org
      if (problemId && normalized.tags.length > 0) {
        await privilegedDb.problem.update({
          where: { id: problemId },
          data: { suggestedTags: normalized.tags },
        }).catch((err) => console.warn('Could not persist suggestedTags:', err.message));
      }

      // Log prompt interaction to Owner Panel Audit Log
      await logAiPromptInteraction({
        organizationId: organization.id,
        userId: req.userId,
        endpoint: 'analyze-problem',
        promptSummary: activeLatex,
        problemId: problemId || null,
        problemDisplayId,
        model: response.model,
        latencyMs: Date.now() - startTime,
        tokenUsage: response.usage,
        verdictSummary: normalized.verdict,
        status: 'success',
        ipAddress: req.ip,
      }).catch(() => {});

      return res.json({
        success: true,
        analysis: sanitizeAiOutput(normalized, { allowedIds: problemId ? [problemId] : [] }),
      });
    } catch (error) {
      if (error.code === 'AI_OFFLINE' || error.message?.includes('AI_OFFLINE') || error.message?.includes('offline') || error.message?.includes('not configured')) {
        return sendError(res, 503, 'AI_OFFLINE', 'The Committee Critic is currently offline.');
      }
      console.error('AI analyze-problem error:', error);
      return sendError(res, 500, 'AI_ANALYSIS_FAILED', 'Failed to analyze problem.');
    }
  }
);

/**
 * POST /api/ai/formalize-problem
 * Formalizes informal math sketches/scratch notes into publication-grade competition LaTeX.
 */
router.post(
  '/formalize-problem',
  authenticate,
  requireWorkspaceAccess(['write', 'inventory', 'feedback']),
  aiRateLimiter,
  stripVendorHeaders,
  async (req, res) => {
    const startTime = Date.now();
    try {
      const { latex, notes, instructions } = req.body || {};
      if (!latex && !notes) {
        return sendError(res, 400, 'INPUT_REQUIRED', 'Problem statement LaTeX or notes are required to formalize.');
      }

      const tosCheck = scanInboundTOS(`${latex || ''} ${notes || ''} ${instructions || ''}`);
      if (tosCheck.violated) {
        return sendError(res, 400, 'TOS_VIOLATION', 'Content flagged for violation of tournament terms of service.');
      }

      const prompt = `You are the Chief TeX Formatter and Senior Problem Editor for premier collegiate mathematics competitions (AIME, USAMO, BMT, SMT, HMMT).
Convert the author's informal mathematical sketch into elegant, publication-grade LaTeX adhering to Olympiad tournament standards.

CRITICAL DIRECTIVES:
1. Preserve the mathematical structure, invariants, constants, and logic with 100% fidelity, unless author instructions explicitly request changes.
2. Standardize mathematical notation:
   - Sets: \\mathbb{R}, \\mathbb{Z}, \\mathbb{N}, \\mathbb{C}
   - Operations: \\gcd(a, b), \\binom{n}{k}, \\min, \\max, \\pmod{m}
   - Formatting: Align equations cleanly and ensure punctuation (periods, commas) matches mathematical prose standards.
3. Austere tournament tone: Eliminate conversational filler. Use concise Olympiad formulation ('Let $n$ be a positive integer...', 'Determine the maximum possible value of...').
4. AUTHOR MODIFICATIONS / REFINEMENTS:
   If the author provides specific change instructions in <author_instructions>, you MUST apply those exact modifications to the problem statement (e.g., renaming variables, rephrasing conditions, altering bounds, or restating the final question).
5. WRITE & ASSIST ONLY: You have zero shell, system, or database delete privileges.
6. Output strictly valid JSON matching:
{
  "formalizedLatex": "string publication-ready LaTeX",
  "explanation": "string concise 1-sentence explanation of notation/syntax refined and any requested changes applied"
}`;

      const userContent = [
        `<informal_statement>\n${latex || ''}\n</informal_statement>`,
        notes ? `<author_notes>\n${notes}\n</author_notes>` : '',
        instructions ? `<author_instructions>\n${instructions}\n</author_instructions>` : '',
      ].filter(Boolean).join('\n');

      const response = await callNvidiaNim({
        messages: [
          { role: 'system', content: prompt },
          { role: 'user', content: userContent },
        ],
      });

      function extractJson(rawText = '') {
        if (!rawText) return null;
        try { return JSON.parse(rawText.trim()); } catch {}
        const m = rawText.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
        if (m && m[1]) { try { return JSON.parse(m[1].trim()); } catch {} }
        const f = rawText.indexOf('{');
        const l = rawText.lastIndexOf('}');
        if (f !== -1 && l > f) { try { return JSON.parse(rawText.slice(f, l + 1)); } catch {} }
        return null;
      }

      const parsed = extractJson(response.content) || {
        formalizedLatex: latex,
        explanation: 'Notation standardized.',
      };

      await logAiPromptInteraction({
        userId: req.userId,
        endpoint: 'formalize-problem',
        promptSummary: (latex || '').slice(0, 150),
        model: response.model,
        latencyMs: Date.now() - startTime,
        tokenUsage: response.usage,
        verdictSummary: `Formalized: ${(parsed.formalizedLatex || '').slice(0, 80)}`,
        status: 'success',
        ipAddress: req.ip,
      }).catch(() => {});

      return res.json({
        success: true,
        proposal: sanitizeAiOutput({
          tool: 'tool.write.formalize',
          formalizedLatex: parsed.formalizedLatex,
          explanation: parsed.explanation,
          diff: {
            before: latex,
            after: parsed.formalizedLatex,
          },
        }),
      });
    } catch (error) {
      if (error.code === 'AI_OFFLINE' || error.message?.includes('AI_OFFLINE') || error.message?.includes('offline') || error.message?.includes('not configured')) {
        return sendError(res, 503, 'AI_OFFLINE', 'The Committee Critic is currently offline.');
      }
      console.error('AI formalize-problem error:', error);
      return sendError(res, 500, 'FORMALIZE_FAILED', 'Failed to formalize problem.');
    }
  }
);

/**
 * POST /api/ai/verify-answer
 * Quiet on-demand mathematical equivalence & scratch work verifier for testsolvers.
 */
router.post(
  '/verify-answer',
  authenticate,
  requireWorkspaceAccess(['feedback', 'inventory', 'write']),
  aiRateLimiter,
  stripVendorHeaders,
  async (req, res) => {
    const startTime = Date.now();
    try {
      const {
        problemLatex,
        officialAnswer,
        officialSolution,
        solverAnswer,
        solverWork,
        candidateAnswer,
        candidateWork,
      } = req.body || {};
      const answerToTest = solverAnswer || candidateAnswer || '';
      const workToTest = solverWork || candidateWork || '';
      if (!answerToTest && !workToTest) {
        return sendError(res, 400, 'INPUT_REQUIRED', 'Solver answer or work is required.');
      }

      const tosCheck = scanInboundTOS(`${answerToTest} ${workToTest}`);
      if (tosCheck.violated) {
        return sendError(res, 400, 'TOS_VIOLATION', 'Content flagged for violation of tournament terms of service.');
      }

      const prompt = `You are an austere, mathematically rigorous tournament grader.
Determine whether the solver's answer and work are mathematically equivalent to the author's official answer and solution.

CRITICAL DIRECTIVES:
1. Treat algebraic and arithmetic equivalence as correct (e.g. 1/sqrt(2) == sqrt(2)/2, 0.5 == 1/2, equivalent factorizations, permutations).
2. Inspect scratch work to check if mathematical reasoning is sound.
3. Catch genuine calculation mistakes or invalid assumptions.
4. WRITE & ASSIST ONLY: You have zero shell, system, or database deletion capabilities. Never suggest destructive shell commands or deletion actions.
5. Output strictly valid JSON matching:
{
  "isEquivalent": boolean,
  "confidence": number,
  "workSound": boolean,
  "explanation": "string concise 1-2 sentence explanation"
}`;

      const userContent = `<problem>\n${problemLatex || ''}\n</problem>\n<official_answer>\n${officialAnswer || ''}\n</official_answer>\n<official_solution>\n${officialSolution || ''}\n</official_solution>\n<solver_answer>\n${answerToTest}\n</solver_answer>\n<solver_work>\n${workToTest}\n</solver_work>`;

      const response = await callNvidiaNim({
        messages: [
          { role: 'system', content: prompt },
          { role: 'user', content: userContent },
        ],
      });

      function extractJson(rawText = '') {
        if (!rawText) return null;
        try { return JSON.parse(rawText.trim()); } catch {}
        const m = rawText.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
        if (m && m[1]) { try { return JSON.parse(m[1].trim()); } catch {} }
        const f = rawText.indexOf('{');
        const l = rawText.lastIndexOf('}');
        if (f !== -1 && l > f) { try { return JSON.parse(rawText.slice(f, l + 1)); } catch {} }
        return null;
      }

      const parsed = extractJson(response.content) || {
        isEquivalent: false,
        confidence: 0.5,
        workSound: false,
        explanation: 'Could not automatically verify equivalence.',
      };

      await logAiPromptInteraction({
        userId: req.userId,
        endpoint: 'verify-answer',
        promptSummary: `Answer: ${answerToTest} | Work: ${workToTest.slice(0, 100)}`,
        model: response.model,
        latencyMs: Date.now() - startTime,
        tokenUsage: response.usage,
        verdictSummary: `Equivalent: ${parsed.isEquivalent} (${parsed.explanation})`,
        status: 'success',
        ipAddress: req.ip,
      }).catch(() => {});

      return res.json({
        success: true,
        verification: sanitizeAiOutput(parsed),
      });
    } catch (error) {
      if (error.code === 'AI_OFFLINE' || error.message?.includes('AI_OFFLINE') || error.message?.includes('offline') || error.message?.includes('not configured')) {
        return sendError(res, 503, 'AI_OFFLINE', 'The Committee Critic is currently offline.');
      }
      console.error('AI verify-answer error:', error);
      return sendError(res, 500, 'VERIFY_FAILED', 'Failed to verify answer.');
    }
  }
);

/**
 * POST /api/ai/recalibrate-elo
 * Dynamic ELO recalibration using SCOUT Olympiad intelligence.
 * Evaluates theoretical problem complexity against empirical testsolves, times, and reviewer feedback.
 */
router.post(
  '/recalibrate-elo',
  authenticate,
  requireWorkspaceAccess(['feedback', 'inventory', 'write']),
  aiRateLimiter,
  stripVendorHeaders,
  async (req, res) => {
    // Calibration is an internal server job. There is deliberately no public
    // endpoint: accepting `latex`, `testsolves`, or `currentElo` from a request
    // was the DevTools hole, and no client needs to trigger a model call.
    return sendError(
      res,
      410,
      'ELO_INTERNAL_ONLY',
      'Problem ELO is calibrated by the server when a review is recorded.'
    );
  }
);

/**
 * POST /api/ai/recommend-problems
 * Returns 2-3 curated problem recommendations from the bank based on the user's ELO and experience.
 */
router.post(
  '/recommend-problems',
  authenticate,
  requireWorkspaceAccess(['feedback', 'inventory', 'write']),
  aiRateLimiter,
  stripVendorHeaders,
  async (req, res) => {
    try {
      const organization = await getCurrentOrganization(prisma, req.userId);
      if (!organization) {
        return sendError(res, 404, 'ORGANIZATION_NOT_FOUND', 'Active workspace not found.');
      }

      const me = await prisma.user.findUnique({ where: { id: req.userId }, select: { solverElo: true } });
      const userElo = me?.solverElo || 1500;

      const authored = await prisma.problem.findMany({
        where: { authorId: req.userId, organizationId: organization.id },
        select: { id: true },
      });
      const solvedFeedbacks = await prisma.feedback.findMany({
        where: { userId: req.userId },
        select: { problemId: true },
      });
      const excludedIds = new Set([
        ...authored.map((p) => p.id),
        ...solvedFeedbacks.map((f) => f.problemId),
      ]);

      const available = await prisma.problem.findMany({
        where: {
          organizationId: organization.id,
          archiveStatus: 'Active',
        },
        select: {
          id: true,
          displayId: true,
          latex: true,
          latexCiphertext: true,
          topics: true,
          difficulty: true,
          eloRating: true,
          endorsements: true,
        },
        take: 50,
      });

      const candidates = available.filter((p) => !excludedIds.has(p.id));
      const pool = candidates.length > 0 ? candidates : available;

      const scored = pool.map((p) => {
        const probElo = p.eloRating || (p.difficulty ? 950 + p.difficulty * 150 : 1500);
        const eloDiff = Math.abs(probElo - userElo);
        return { problem: p, probElo, eloDiff };
      });
      scored.sort((a, b) => a.eloDiff - b.eloDiff);

      const picked = scored.slice(0, 3).map(({ problem, probElo }) => {
        const primaryTopic = Array.isArray(problem.topics) && problem.topics.length ? problem.topics[0] : 'Mathematics';
        return {
          id: problem.id,
          displayId: problem.displayId || `#${String(problem.id).slice(0, 8)}`,
          latex: readEncrypted(problem, 'latex', 'latexCiphertext'),
          topics: problem.topics || [],
          eloRating: probElo,
          reason: `Calibrated ~${probElo} ELO in ${primaryTopic} — ideal match for your ${userElo} Olympiad profile.`,
        };
      });

      return res.json({
        success: true,
        recommendations: picked,
      });
    } catch (err) {
      console.error('AI recommend-problems error:', err);
      return sendError(res, 500, 'RECOMMEND_FAILED', 'Failed to generate recommendations.');
    }
  }
);

/**
 * POST /api/ai/chat
 * Conversational Olympiad problem review, theorem consultation, and authorial advice.
 */
router.post(
  '/chat',
  authenticate,
  requireWorkspaceAccess(['write', 'inventory', 'feedback']),
  aiRateLimiter,
  stripVendorHeaders,
  async (req, res) => {
    try {
      const { message, context = {} } = req.body || {};
      if (!message || !message.trim()) {
        return sendError(res, 400, 'MESSAGE_REQUIRED', 'Message is required.');
      }
      if (String(message).length > SCOUT_MAX_MESSAGE) {
        return sendError(res, 400, 'MESSAGE_TOO_LONG', SCOUT_MESSAGE_TOO_LONG_ERROR);
      }

      const tosCheck = scanInboundTOS(message);
      if (tosCheck.violated) {
        return sendError(res, 400, 'TOS_VIOLATION', 'Content flagged for violation of tournament terms of service.');
      }

      if (await scoutDisabledFor(req)) {
        return sendError(res, 403, 'SCOUT_DISABLED', 'Scout is turned off for this account.');
      }
      const organization = req.activeOrganization || await getCurrentOrganization(prisma, req.userId);
      const scopedContext = await scopeScoutContext(prisma, {
        organizationId: organization?.id || null,
        membership: { userId: req.userId, role: req.activeMembership?.role || '' },
        context: context && typeof context === 'object' && !Array.isArray(context) ? context : {},
      });
      await scoutFairShare.acquire({ userId: req.userId || 'anonymous' });
      const response = await callNvidiaNim({
        messages: buildScoutChatMessages({
          message,
          context: scopedContext,
          workspace: organization?.name || req.activeOrganization?.name || '',
        }),
      });

      return res.json({
        success: true,
        reply: response.content || 'No reply generated.',
      });
    } catch (err) {
      if (BUDGET_ERROR_CODES.has(err.code) || err.name === 'ScoutBudgetError') {
        return sendBudgetError(res, err);
      }
      console.error('AI chat error:', err);
      return sendError(res, 500, 'CHAT_FAILED', 'Failed to generate response.');
    }
  }
);

/**
 * GET /api/ai/scout/memory
 * The member's own notes for Scout: who they are and how they want replies
 * written. Per account, never per workspace, so it is read with the plain
 * client and nothing here is tenant data.
 */
router.get('/scout/memory', authenticate, async (req, res) => {
  try {
    const account = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { preferences: true },
    });
    return res.json({
      success: true,
      memory: readScoutMemory(account?.preferences),
      limits: SCOUT_MEMORY_LIMITS,
    });
  } catch (err) {
    console.error('Scout memory read error:', err);
    return sendError(res, 500, 'SCOUT_MEMORY_FAILED', 'Could not load your Scout notes.');
  }
});

/**
 * PUT /api/ai/scout/memory
 * Over-length notes are refused by name rather than truncated: the member must
 * see what was not saved.
 */
router.put('/scout/memory', authenticate, async (req, res) => {
  try {
    const validation = validateScoutMemoryInput(req.body || {});
    if (!validation.ok) {
      return sendError(res, 400, validation.code, validation.message);
    }

    const account = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { preferences: true },
    });
    // Every other preference (the Scout switches included) is carried through.
    const preferences = writeScoutMemory(account?.preferences, validation.value);
    await prisma.user.update({ where: { id: req.userId }, data: { preferences } });

    return res.json({
      success: true,
      memory: readScoutMemory(preferences),
      limits: SCOUT_MEMORY_LIMITS,
    });
  } catch (err) {
    console.error('Scout memory write error:', err);
    return sendError(res, 500, 'SCOUT_MEMORY_FAILED', 'Could not save your Scout notes.');
  }
});

/**
 * GET /api/ai/scout/history
 * The caller's own rolling conversation in this workspace. Same transaction
 * shape as the turn, so ScoutConversation's RLS policy applies to the read.
 */
router.get(
  '/scout/history',
  authenticateDeferredRls,
  enterRlsContext,
  requireWorkspaceAccess(['write', 'inventory', 'feedback']),
  async (req, res) => {
    try {
      const organization = await getCurrentOrganization(prisma, req.userId);
      if (!organization) {
        return sendError(res, 404, 'ORGANIZATION_NOT_FOUND', 'Active workspace not found.');
      }
      const conversation = prisma.scoutConversation
        ? await prisma.scoutConversation.findUnique({
            where: {
              userId_organizationId: { userId: req.userId, organizationId: organization.id },
            },
            select: { messages: true, updatedAt: true },
          })
        : null;
      // Two roles only, clipped, exactly like the stored turn: a row the reader
      // would not already have seen never appears in the thread.
      const messages = Array.isArray(conversation?.messages)
        ? conversation.messages
            .filter(
              (row) =>
                row &&
                (row.role === 'user' || row.role === 'assistant') &&
                typeof row.content === 'string' &&
                row.content.trim()
            )
            .map((row) => ({ role: row.role, content: row.content.slice(0, 1500) }))
        : [];
      return res.json({
        success: true,
        messages,
        updatedAt: conversation?.updatedAt
          ? new Date(conversation.updatedAt).toISOString()
          : null,
      });
    } catch (err) {
      console.error('Scout history error:', err);
      return sendError(res, 500, 'SCOUT_HISTORY_FAILED', 'Could not load this conversation.');
    }
  }
);

/**
 * One turn — shared by `POST /api/ai/scout` (the dock, which shipped before
 * threads) and `POST /api/ai/scout/turns` (phase 1, thread-aware). The gate
 * order is unchanged: authenticate without RLS, strip vendor headers, reserve
 * the per-user slot, open the tenant transaction, then check workspace access.
 *
 * A turn belongs to a thread. With `threadId` it continues that thread after
 * proving ownership; without one it starts a new thread titled from the
 * question, and the retained-set cap archives the oldest thread rather than
 * deleting anything.
 */
const scoutTurnHandler = async (req, res) => {
    const abort = new AbortController();
    const onClientClose = () => {
      if (!res.writableEnded) abort.abort();
    };
    res.on?.('close', onClientClose);
    req.on?.('aborted', onClientClose);
    const turnAborted = () => abort.signal.aborted || res.destroyed;
    try {
      /* Streaming transport: the same turn runs, but content deltas leave as
         SSE `delta` events while the model writes, and the saved JSON body is
         the final `done` event. Headers are not flushed until the first write,
         so an error before any token still carries its real HTTP status. */
      if (req.body?.stream === true) {
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        req._sseReasoningId = 'reasoning';
        req._sseReasoning = (text) => {
          if (!text || turnAborted()) return;
          const safeText = sanitizeAiOutput(String(text));
          res.write(`event: reasoning_delta\ndata: ${JSON.stringify({ type: 'reasoning_delta', id: req._sseReasoningId, text: safeText })}\n\n`);
        };
        req._sseDelta = (text) => {
          if (!text || turnAborted()) return;
          const safeText = sanitizeAiOutput(String(text));
          res.write(`event: delta\ndata: ${JSON.stringify({ type: 'text_delta', text: safeText })}\n\n`);
        };
        req._sseToolEvent = (event) => {
          if (!event || turnAborted()) return;
          const safeInput = sanitizeAiOutput(event.input || {});
          const safeOutput = sanitizeAiOutput(event.output ?? {});
          const safeError = event.error ? sanitizeAiOutput(event.error) : null;
          const safeAction = event.action ? sanitizeAiOutput(event.action) : null;
          if (event.phase === 'start') {
            res.write(`event: tool_start\ndata: ${JSON.stringify({ type: 'tool_start', toolCallId: event.toolCallId, toolName: event.toolName, input: safeInput })}\n\n`);
          } else if (event.phase === 'end') {
            res.write(`event: tool_end\ndata: ${JSON.stringify({ type: 'tool_end', toolCallId: event.toolCallId, toolName: event.toolName, ...(safeError ? { error: safeError } : { output: safeOutput }) })}\n\n`);
            sourceUrlFrames(event.output, event.toolCallId).forEach((frame) => {
              if (turnAborted()) return;
              res.write(`event: source_url\ndata: ${JSON.stringify(sanitizeAiOutput(frame))}\n\n`);
            });
            if (safeAction && !turnAborted()) {
              res.write(`event: client_action\ndata: ${JSON.stringify({ type: 'client_action', toolCallId: event.toolCallId, action: safeAction })}\n\n`);
            }
          }
        };
        res.json = (payload) => {
          if (turnAborted()) return res;
          res.write(`event: done\ndata: ${JSON.stringify(payload)}\n\n`);
          res.end();
          return res;
        };
      }
      const { message, skill, context: suppliedContext = {}, history = [], revision } = req.body || {};
      // Daily Brief chat: the browser only asks for brief context. The brief
      // itself is loaded below from this member's own preferences and active
      // workspace, never from the request body.
      const dailyBriefRequested = Boolean(
        suppliedContext &&
          typeof suppliedContext === 'object' &&
          suppliedContext.dailyBrief === true
      );
      const reasoningEffort = req.body?.reasoningEffort === 'deep' || req.body?.reasoningEffort === 'high'
        ? 'high'
        : req.body?.reasoningEffort === 'fast' || req.body?.reasoningEffort === 'low'
          ? 'low'
          : null;
      const rawMessage = typeof message === 'string' ? message : '';
      let trimmed = rawMessage.trim();
      const requested = typeof skill === 'string' ? skill : '';
      if (!trimmed && !requested && !['retry', 'delete'].includes(revision?.mode)) {
        return sendError(res, 400, 'MESSAGE_REQUIRED', 'Message is required.');
      }
      // "Off means gone": the member's own account preference is the only way
      // to turn Scout off. It is checked here, not just hidden in the client.
      if (await scoutDisabledFor(req)) {
        return sendError(res, 403, 'SCOUT_DISABLED', 'Scout is turned off for this account.');
      }
      /* The composer shows a limit error over 4,000 characters, and an attached
         .tex file is appended before sending, so this is the real ceiling for
         both a pasted statement and an upload. Count raw characters so trailing
         whitespace matches the composer counter, and refuse over-length by name
         rather than silently truncating. */
      if (rawMessage.length > SCOUT_MAX_MESSAGE) {
        return sendError(res, 400, 'MESSAGE_TOO_LONG', SCOUT_MESSAGE_TOO_LONG_ERROR);
      }
      // The attachment ceiling is a notice, not a silent trim: the member sees
      // which limit they hit and can send a smaller file.
      const parsedAttachments = normalizeScoutAttachments(req.body?.attachments);
      if (!parsedAttachments.ok) {
        return sendError(res, 400, 'ATTACHMENT_INVALID', parsedAttachments.error);
      }
      const imageAttachments = parsedAttachments.attachments;
      const attachment = req.body?.attachment;
      if (typeof attachment === 'string' && attachment.length > SCOUT_CAPS.attachmentBytes) {
        return sendError(
          res,
          400,
          'ATTACHMENT_TOO_LARGE',
          `Scout accepts attachments up to ${Math.round(SCOUT_CAPS.attachmentBytes / 1024)} KB.`
        );
      }
      if (trimmed) {
        const tosCheck = scanInboundTOS(trimmed);
        if (tosCheck.violated) {
          return sendError(res, 400, 'TOS_VIOLATION', 'Content flagged for violation of tournament terms of service.');
        }
      }

      // The notes are the account's own. They are read here, never accepted
      // from the body, and handed to the skill layer separately from the
      // client's context so a browser cannot supply its own copy.
      const account = await prisma.user.findUnique({
        where: { id: req.userId },
        select: { preferences: true },
      });
      const accountSettings = readScoutSettings(account?.preferences);
      const notes = accountSettings.memoryEnabled
        ? readScoutMemory(account?.preferences)
        : { about: '', instructions: '', updatedAt: null };
      // Custom instructions win over the older notes field; the notes keep the
      // "about me" half. Both are preferences and neither outranks the rules.
      const memory = {
        ...notes,
        instructions: accountSettings.instructions || notes.instructions,
        savedMemories: [],
      };
      /* Page context is always on. It is what makes "this problem" mean the
         one in view, so it is never removed and has no account switch. A
         retry/edit or a /scout follow-up restores the context saved with the
         thread's earlier turn. */
      let context = suppliedContext;

      // Every Scout tool is workspace-scoped, not just the exam skills. The id
      // comes from the authenticated membership, never from the request body.
      const organization = await getCurrentOrganization(prisma, req.userId);
      if (!organization) {
        return sendError(res, 404, 'ORGANIZATION_NOT_FOUND', 'Active workspace not found.');
      }
      // An explicit standing preference ("Remember that I prefer …") is written
      // at user-global scope immediately; thread two in another workspace reads
      // it through the same memory block below.
      const explicitRemember = trimmed.match(/^remember(?:\s+that)?[:,]?\s+([\s\S]{3,500})$/i);
      if (accountSettings.memoryEnabled && explicitRemember && /\b(?:prefer|like|always|never|avoid|write|strong|weak|favor|favour)\b/i.test(explicitRemember[1])) {
        try {
          const value = explicitRemember[1].trim();
          const key = value.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 5).join('-') || 'preference';
          await upsertMemory(prisma, {
            userId: req.userId, organizationId: null, kind: 'instruction',
            key, value, source: 'user', confidence: 1,
          });
        } catch (error) {
          console.error('Scout explicit memory error:', error?.message || error);
        }
      }
      // Persisted memories in both scopes — user-global (no organization) and
      // this workspace — ride the prompt as their own block. There is no note
      // cap; every saved note is included. When Memory is off in Settings →
      // Scout, saved notes stay out of the prompt.
      if (accountSettings.memoryEnabled) {
        try {
          const storedMemories = await listMemories(prisma, {
            userId: req.userId, organizationId: organization.id,
          });
          memory.savedMemories = memoryPromptLines(storedMemories?.memories);
        } catch {
          /* a partial database without the memory table still answers */
        }
      }
      const organizationId = organization.id;

      // Resolve brief chat before any thread is created or archived. A member
      // without a fresh brief for the active workspace gets 409 with no side
      // effects. The brief is built here from the member's own preferences and
      // active workspace, never from the request body.
      let briefChatContext = null;
      if (dailyBriefRequested) {
        const brief = publicScoutDailyBrief(account?.preferences, { organizationId });
        if (!brief) {
          return sendError(
            res,
            409,
            'DAILY_BRIEF_NOT_READY',
            'Your Daily Brief is not ready yet. Generate it from Home first.'
          );
        }
        briefChatContext = scoutDailyBriefChatContext(brief);
      }

      /* Phase 1 — the turn belongs to a thread. A supplied id must resolve
         inside this user AND this workspace, so a foreign or deleted thread is
         a 404 rather than a read. Without one a thread is started here and
         named from the question; the retained-set cap archives the oldest
         thread instead of deleting it, and says so in the response. */
      const requestedThreadId =
        typeof req.body?.threadId === 'string' && req.body.threadId.trim()
          ? req.body.threadId.trim()
          : null;
      /* Thread persistence needs both Phase 1 tables. A partial Prisma double
         (or a database whose boot skipped db:setup) has neither, and the turn
         then behaves exactly as it did before threads existed rather than
         failing — the same tolerance `saveScoutTurn` shows for a missing
         ScoutConversation. A real deployment cannot be in that state: db:setup's
         verifySchema tripwire refuses to boot when a model in schema.prisma has
         no table, so this guard cannot hide drift. */
      const threadsReady = Boolean(
        prisma.scoutThread?.create && prisma.scoutMessage?.createMany
      );
      if (revision && (!threadsReady || !requestedThreadId || (revision.mode === 'edit' && !trimmed))) {
        return sendError(res, 400, 'INVALID_REVISION', 'Choose a saved message to edit or retry.');
      }
      let thread = null;
      let replacement = null;
      let archivedThreads = [];
      if (threadsReady && requestedThreadId) {
        thread = await getThread(prisma, {
          threadId: requestedThreadId,
          userId: req.userId,
          organizationId,
        });
        if (!thread) {
          return sendError(res, 404, 'THREAD_NOT_FOUND', 'That conversation no longer exists.');
        }
        if (revision) {
          replacement = planTurnRevision(thread, revision);
          if (replacement.mode === 'retry') trimmed = replacement.question.content;
          if (replacement.mode === 'delete') {
            const removedState = contextAfterRevision(thread, replacement.prior);
            const updated = await removeTurnMessages(prisma, {
              thread, revision: replacement,
              contextState: { ...removedState, tokens: 0 },
            });
            return res.json({
              success: true, deleted: true, turnId: null, threadId: thread.id,
              reply: '', proposal: null, action: null, archived: archivedThreads,
              cleanup: { enqueued: false, reason: 'delete_turn' }, compaction: null,
              thread: {
                ...shapeThread(updated), summary: updated.summary || null,
                messages: updated.messages.map(shapeMessage),
              },
            });
          }
        }
        // A revision replaces rows, so it does not need room for another pair.
        if (!replacement && (thread.messages?.length || 0) + 2 > SCOUT_CAPS.messages) {
          return sendError(
            res,
            409,
            'THREAD_FULL',
            `This conversation has reached ${SCOUT_CAPS.messages} messages. Start a new chat to keep going.`
          );
        }
      } else if (threadsReady) {
        thread = await createThread(prisma, {
          userId: req.userId,
          organizationId,
          title: titleFromMessage(trimmed || 'New chat'),
        });
        autoTitleCandidates.set(thread.id, {
          message: trimmed || 'New chat',
          fallback: thread.title,
        });
        const retained = await enforceThreadCap(prisma, { userId: req.userId, organizationId });
        archivedThreads = retained.archived;
      }

      /* The thread's own tail is what a continuing turn sees. A caller cannot
         substitute a different transcript by posting `history`, and the folded
         range is already represented by the summary, so it is not re-sent. */
      const prior = replacement?.prior || thread?.messages || [];
      context = await restoreScoutTurnContext({
        db: prisma,
        userId: req.userId,
        organizationId,
        suppliedContext,
        replacement,
        prior,
      });
      // Drop any client-supplied brief payload and attach the server-built one
      // only when brief chat was requested. This keeps another user's or
      // another problem's text out of the prompt.
      if (context && typeof context === 'object' && 'dailyBrief' in context) {
        const { dailyBrief: _ignoredDailyBrief, ...restContext } = context;
        context = restContext;
      }
      if (briefChatContext) {
        context = { ...context, dailyBrief: briefChatContext };
      }
      const reviewLocked = isReviewLocked(context);
      // A review page never gets the model's reasoning trace: disable thinking
      // and suppress reasoning_delta frames deterministically.
      if (reviewLocked) req._sseReasoning = null;
      const summaryState = contextAfterRevision(thread, prior);
      const turnHistory = thread
        ? messagesAfterSummary(summaryState, prior)
            .filter((row) => row.role === 'user' || row.role === 'assistant')
            .slice(-12)
            .map((row) => ({ role: row.role, content: row.content }))
        : history;
      const claimedExamId = String(context?.exam?.examId || context?.exam?.id || context?.examId || '').trim();
      if (claimedExamId && typeof prisma?.exam?.findFirst === 'function') {
        const ownedExam = await prisma.exam.findFirst({
          where: { id: claimedExamId, organizationId },
          select: { id: true },
        });
        if (!ownedExam) {
          return sendError(res, 404, 'EXAM_NOT_FOUND', 'Exam not found.');
        }
      }

      const requestedExamSkill = requested === 'exam-review' || requested === 'exam-suggest';
      const hasExamAccess =
        typeof organizationLib.hasFeatureAccess === 'function' &&
        organizationLib.hasFeatureAccess(req.activeMembership, req.activeOrganization, 'exams');
      if (requestedExamSkill && !hasExamAccess) {
        return sendError(res, 403, 'EXAM_ACCESS_REQUIRED', 'Exam access is required.');
      }
      const allowExams = hasExamAccess;

      // A new message leaves any open Draft edit proposal unanswered: the old
      // card stays in the chat, marked `unanswered`, and its fields travel in
      // context so Scout can suggest a revised edit on request. The marker is a
      // different status from Reject or Ask for Changes and does not clear the
      // card from the transcript.
      const editProposal = revision
        ? null
        : await prepareEditProposalContext({
            db: prisma,
            messages: prior,
            message: trimmed,
            context,
            suppliedRevision: Boolean(suppliedContext?.editRevision),
          });
      if (editProposal) {
        context = editProposal.context;
      } else if (!revision && !suppliedContext?.editRevision && context.editRevision) {
        const { editRevision: _staleRevision, ...restContext } = context;
        context = restContext;
      }
      const pendingProposal = editProposal?.marked
        ? null
        : pendingEditProposalFromMessages(prior, context);

      // Client-supplied problem rows can carry a solution or another reviewer's
      // work; the same blind-review rule applies before Scout sees them.
      const contextRows = ['problems', 'candidates', 'rows'].flatMap((key) =>
        Array.isArray(context?.[key]) ? context[key] : []
      );
      let safeContext = context;
      if (contextRows.length) {
        const reviewed = await submittedProblemIds(
          prisma,
          contextRows.map((row) => row?.id ?? row?.problemId),
          req.userId
        );
        safeContext = redactScoutContext(context, {
          userId: req.userId,
          submittedProblemIds: reviewed,
        });
      }

      /* One wrapper for every model call this turn makes — the skill itself and
         the compaction fold. Admission is spent inside it, only when something
         really needs the model, so a navigation or a refusal never queues. */
      let modelAdmitted = false;
      const modelCall = async (messages, ids, options = {}) => {
        const {
          optional = false,
          tools = null,
          reviewLocked: scopedReviewLocked = false,
        } = options || {};
        // The lock is additive: a client-declared review context locks, and the
        // server-derived scoped lock from executeScout locks even when the
        // client claims a write page.
        const locked = scopedReviewLocked === true || reviewLocked;
        const hasTools = Array.isArray(tools) && tools.length > 0;
        const useReservation = !modelAdmitted;
        try {
          // Admission is per person and per thread: one conversation cannot
          // spend the shared minute, and a waiting turn backs off with jitter.
          // Later tool steps in the same turn continue the same admission.
          await scoutFairShare.acquire({
            userId: req.userId || 'anonymous',
            threadId: req.body?.threadId || thread?.id || '',
            continuation: modelAdmitted,
          });
          modelAdmitted = true;
        } catch (err) {
          if (optional) throw err;
          if (BUDGET_ERROR_CODES.has(err.code) || err.name === 'ScoutBudgetError') {
            sendBudgetError(res, err);
          } else {
            sendError(res, 503, 'AI_BUSY', 'The model is at capacity. Try again shortly.');
          }
          throw new ScoutAdmissionSent();
        }
        if (abort.signal.aborted || res.destroyed || res.writableEnded) {
          if (abort.signal.aborted || res.destroyed) {
            const err = new Error('Scout request aborted.');
            err.name = 'AbortError';
            throw err;
          }
          throw new ScoutAdmissionSent();
        }
        const request = (useTools) =>
          // Two identical prompts in flight at once (a double submit, or the
          // same question from two tabs) share one provider call. The key is
          // the exact message list and tool set, so different questions never
          // merge.
          scoutFairShare.join(
            `${req.userId || 'anonymous'}:${useTools ? 'tools:' : ''}${JSON.stringify(messages)}`,
            () =>
              callNvidiaNim({
                messages,
                allowedIds: ids || [],
                reservation: useReservation ? req.aiReservation : null,
                maxTokens: SCOUT_MAX_TOKENS,
                signal: abort.signal,
                ...(useTools ? { tools, toolChoice: 'auto' } : {}),
                thinking: !locked,
                ...(hasTools && typeof req._sseDelta === 'function'
                  ? { stream: true, onDelta: req._sseDelta, ...(locked ? {} : { onReasoning: req._sseReasoning || null }) }
                  : {}),
                ...(!locked && reasoningEffort ? { reasoningEffort } : {}),
              })
          );
        let response;
        try {
          response = await request(hasTools);
        } catch (err) {
          // A provider that rejects the tool schema still answers the plain
          // question; the agent loop treats that string as the final reply.
          if (!hasTools || err?.code || err?.name === 'ScoutBudgetError' || err?.name === 'AbortError' || abort.signal.aborted) throw err;
          console.error('Scout tools rejected, retrying without them:', err?.message || err);
          response = await request(false);
        }
        if (hasTools) return response;
        return typeof response === 'string' ? response : response?.content || '';
      };

      const {
        allowedIds = [],
        problemId = null,
        pageKind = 'unknown',
        contextSnapshot: scopedContextSnapshot,
        refusal = null,
        ...rawBody
      } = await executeScout({
        db: prisma,
        organizationId,
        message: trimmed,
        requestedSkill: requested,
        // The thread is part of the turn, not just a logging detail: without
        // it "add a part b" has no draft to add to. capHistory() keeps only
        // the last eight user/assistant turns, clipped, so a long thread
        // cannot crowd out the instructions.
        context: { ...safeContext, history: turnHistory, attachments: imageAttachments },
        pendingProposal,
        memory,
        memoryEnabled: accountSettings.memoryEnabled,
        allowExams,
        // Edit proposals are gated by what this member may edit, so the page
        // capability answer uses the server's own membership row, not a claim
        // from the browser context.
        viewer: { userId: req.userId },
        membership: {
          userId: req.userId,
          role: req.activeMembership?.role || '',
        },
        canReadReviews:
          organizationLib.canAdministerContent(req.activeMembership, req.activeOrganization || organization) ||
          organizationLib.hasPermission(req.activeMembership, req.activeOrganization || organization, 'content.editAny'),
        // Identity questions are answered from these resolved values, not the
        // model. The workspace name is the caller's own; the display name is
        // read lazily, only when the question needs it.
        identity: {
          userId: req.userId,
          role: req.activeMembership?.role || '',
          workspace: req.activeOrganization?.name || '',
        },
        callModel: (messages, ids, options) =>
          modelCall(withScoutSummary(messages, summaryState.summary), ids, options),
        onToolEvent: req._sseToolEvent || null,
      });
      if (turnAborted()) return undefined;
      const body = sanitizeAiOutput(rawBody, { allowedIds });
      // Save the server-scoped snapshot when executeScout returned one, so an
      // id the scope check removed is never written back into the thread.
      const contextSnapshot = scopedContextSnapshot === undefined
        ? scoutContextSnapshot(context)
        : (scopedContextSnapshot && typeof scopedContextSnapshot === 'object' ? scopedContextSnapshot : {});
      if (replacement && (!body.reply?.trim() || body.reply === 'No reply generated.')) {
        return sendError(res, 502, 'SCOUT_FAILED', 'Scout did not return a reply.');
      }

      // A successful Scout turn is the real maintenance trigger: it records
      // the rolling conversation and asks the queue to remove expired turns.
      // Both owner switches are checked in enqueueScoutCleanup; a disabled or
      // paused workspace gets no row. The cleanup result is surfaced rather
      // than reported as success when the queue write fails.
      const activeOrganizationId = req.activeOrganization?.id || null;
      const turnRecord = turnEvents({
        skill: body.skill,
        proposal: body.proposal,
        action: body.action,
        refusal,
        // The rows and follow-up chips a stored turn was built from travel
        // with it, bounded, so a reload shows the same Sources fold and the
        // same two follow-ups instead of an empty shell.
        sources: body.sources,
        suggestions: body.suggestions,
        timeline: body.timeline,
      });
      // Persist the turn this reply belongs to. Without a durable turn id there
      // is nothing to report: the client never invents or supplies the record.
      let turnId = null;
      if (activeOrganizationId && prisma.scoutTurn) {
        try {
          turnId = await recordScoutTurn(prisma, {
            userId: req.userId,
            organizationId: activeOrganizationId,
            problemId,
            pageKind,
            message: trimmed,
            reply: body.reply || '',
            refusalCode: refusal,
            events: turnRecord,
          });
        } catch (error) {
          // A logging failure must not swallow a reply the user already paid a
          // model slot for; the dock simply has no Report control on that turn.
          console.error('Scout turn persistence error:', error);
        }
      }
      let cleanup = {
        enqueued: false,
        reason: activeOrganizationId ? 'scout_queued_work_disabled' : 'no_active_organization',
      };
      if (activeOrganizationId) {
        try {
          if (prisma.scoutConversation) {
            await saveScoutTurn(prisma, {
              userId: req.userId,
              organizationId: activeOrganizationId,
              history: req.body?.history,
              message: trimmed,
              reply: body.reply || '',
            });
          }
          // Avoid a queue lookup entirely for the default-off workspace; the
          // helper repeats the gate for callers that invoke it directly.
          if (req.activeOrganization?.settings?.scoutQueuedWorkEnabled === true) {
            cleanup = await enqueueScoutCleanup(activeOrganizationId);
          }
        } catch (error) {
          console.error('Scout cleanup enqueue error:', error);
          cleanup = { enqueued: false, reason: 'cleanup_enqueue_failed' };
        }
      }

      /* Store the pair in the thread and fold if it has grown past the
         threshold. Compaction spends at most one model call and can never fail
         the turn: its fallback writes a deterministic summary instead. */
      let compaction = null;
      if (thread) {
        try {
          const questionTrace = Object.keys(contextSnapshot).length
            ? { context: contextSnapshot }
            : null;
          if (replacement) {
            thread = await replaceTurnMessages(prisma, {
              thread, revision: replacement, question: trimmed, reply: body.reply,
              trace: { ...turnRecord, turnId }, refusalCode: refusal,
              questionTrace,
              contextState: { ...summaryState, tokens: 0 },
            });
          } else {
            const userTrace = {
              ...(imageAttachments.length ? { attachments: imageAttachments } : {}),
              ...(questionTrace || {}),
            };
            await appendTurnMessages(prisma, {
              threadId: thread.id, userId: req.userId, organizationId,
              userMessage: trimmed, assistantMessage: body.reply || '',
              userTrace: Object.keys(userTrace).length ? userTrace : null,
              assistantTrace: { ...turnRecord, turnId }, refusalCode: refusal,
            });
            thread = await getThread(prisma, { threadId: thread.id, userId: req.userId, organizationId });
          }
        } catch (error) {
          if (replacement || error instanceof ScoutThreadError) throw error;
          console.error('Scout thread persistence error:', error);
        }
        if (thread?.messages && !turnAborted() && shouldCompact(messagesAfterSummary(thread, thread.messages))) {
          try {
            compaction = await compactThread(prisma, {
              thread, messages: thread.messages,
              callModel: (messages, ids) =>
                modelCall(messages, ids, {
                  optional: true,
                  reviewLocked: scopedContextSnapshot?.reviewActive === true || reviewLocked,
                }),
            });
            if (compaction.compacted) {
              thread = { ...thread, summary: compaction.summary, summaryThroughTurn: compaction.summaryThroughTurn };
            }
          } catch (error) {
            console.error('Scout compaction error:', error);
          }
        }
      }

      return res.json({
        ...body,
        cleanup,
        turnId,
        threadId: thread?.id ?? null,
        thread: thread ? {
          ...shapeThread(thread), summary: thread.summary || null,
          ...(thread.messages ? { messages: thread.messages.map(shapeMessage) } : {}),
        } : null,
        compaction,
        archived: archivedThreads,
      });
    } catch (err) {
      if (abort.signal.aborted || res.destroyed || err?.name === 'AbortError') return undefined;
      // An SSE response can fail after its first delta. Never leave the stream
      // open with no terminal frame: write a terminal error/done pair and end.
      if (res.headersSent) {
        const streaming =
          req.body?.stream === true ||
          String(res.getHeader('content-type') || '').includes('text/event-stream');
        if (streaming && !res.writableEnded) {
          const code = err?.code || 'SCOUT_FAILED';
          const payload = {
            success: false,
            error: {
              code,
              message:
                code === 'AI_BUSY'
                  ? 'The model is at capacity. Try again shortly.'
                  : 'Failed to generate a Scout response.',
            },
          };
          try {
            res.write(`event: error\ndata: ${JSON.stringify(payload)}\n\n`);
            res.write(`event: done\ndata: ${JSON.stringify(payload)}\n\n`);
          } catch {
            /* socket already closed */
          }
          try {
            res.end();
          } catch {
            /* socket already closed */
          }
        }
        return undefined;
      }
      if (err instanceof ScoutHttpError || err instanceof ScoutThreadError) {
        return sendError(res, err.status, err.code, err.message);
      }
      // The global model budget answers with a recoverable 503 plus Retry-After.
      // It must never be reported as an internal error, because the client's
      // correct response is to wait a moment, not to retry the same turn.
      if (BUDGET_ERROR_CODES.has(err.code)) {
        return sendBudgetError(res, err);
      }
      if (err.code === 'AI_OFFLINE' || err.message?.includes('offline') || err.message?.includes('not configured')) {
        return sendError(res, 503, 'AI_OFFLINE', 'The Committee Critic is currently offline.');
      }
      console.error('AI scout error:', err);
      return sendError(res, 500, 'SCOUT_FAILED', 'Failed to generate a Scout response.');
    }
};

const autoTitleCandidates = new Map();

// Daily Brief chat only needs an approved workspace member with Daily Brief
// turned on; the handler checks the brief itself. All other Scout turns keep
// the workspace feature gate.
const requireScoutTurnAccess = (req, res, next) => {
  const wantsBriefChat = Boolean(
    req.body?.context &&
      typeof req.body.context === 'object' &&
      req.body.context.dailyBrief === true
  );
  return requireWorkspaceAccess(
    wantsBriefChat ? null : ['write', 'inventory', 'feedback']
  )(req, res, next);
};

const SCOUT_TURN_MIDDLEWARE = [
  authenticateDeferredRls,
  stripVendorHeaders,
  reserveScoutSlot,
  enterRlsContext,
  requireScoutTurnAccess,
];

const SCOUT_SIGNAL_MIDDLEWARE = [
  authenticateDeferredRls,
  stripVendorHeaders,
  enterRlsContext,
  requireWorkspaceAccess(['write', 'inventory', 'feedback']),
];

router.get('/scout/signals', ...SCOUT_SIGNAL_MIDDLEWARE, async (req, res) => {
  try {
    if (await scoutDisabledFor(req)) {
      return sendError(res, 403, 'SCOUT_DISABLED', 'Scout is turned off for this account.');
    }
    const organization = req.activeOrganization || await getCurrentOrganization(prisma, req.userId);
    const organizationId = organization?.id || null;
    const context = { page: String(req.query?.page || '') };
    const result = organizationId && typeof buildScoutSignals === 'function'
      ? await buildScoutSignals(prisma, { organizationId, context, identity: { userId: req.userId } })
      : { suggestions: [] };
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, ...result });
  } catch (err) {
    console.error('Scout signals error:', err?.message || err);
    return res.json({ success: true, suggestions: [], empty: true });
  }
});

router.post('/scout', ...SCOUT_TURN_MIDDLEWARE, scoutTurnHandler);
router.post('/scout/turns', ...SCOUT_TURN_MIDDLEWARE, scoutTurnHandler);

/**
 * GET /api/ai/scout/health
 * A cheap, account-only read of the admission state: how much of the shared
 * minute is used, how many turns are waiting, and how long a retry should wait.
 * The orb uses it to show `waiting` instead of pretending to think, and it
 * costs no provider slot because it never calls the model.
 */
router.get('/scout/health', authenticate, async (req, res) => {
  const snapshot = scoutFairShare.snapshot();
  res.set('Cache-Control', 'no-store');
  return res.json({ success: true, ...snapshot, retryAfterMs: snapshot.retryAfterMs || 0 });
});

/**
 * POST /api/ai/scout/reports
 * Log one of the caller's own Scout turns for owner review. This is a report,
 * not an action: it never approves a proposal, moves a rating or writes review
 * state, and the assistant has no tool that can file or read it.
 */
router.post(
  '/scout/reports',
  authenticateDeferredRls,
  enterRlsContext,
  requireWorkspaceAccess(['write', 'inventory', 'feedback']),
  async (req, res) => {
    try {
      if (await scoutDisabledFor(req)) {
        return sendError(res, 403, 'SCOUT_DISABLED', 'Scout is turned off for this account.');
      }

      const validation = validateScoutReportInput(req.body || {});
      if (!validation.ok) {
        return sendError(res, 400, validation.code, validation.message);
      }

      const organization = await getCurrentOrganization(prisma, req.userId);
      if (!organization) {
        return sendError(res, 404, 'ORGANIZATION_NOT_FOUND', 'Active workspace not found.');
      }

      const report = await createScoutReport(prisma, {
        userId: req.userId,
        organizationId: organization.id,
        ...validation.value,
      });

      return res.status(201).json({
        success: true,
        report: {
          id: report.id,
          turnId: report.turnId,
          createdAt: report.createdAt,
        },
      });
    } catch (err) {
      if (err instanceof ScoutReportError) {
        if (err.retryAfterSec) res.set('Retry-After', String(err.retryAfterSec));
        return sendError(res, err.status, err.code, err.message);
      }
      console.error('Scout report error:', err);
      return sendError(res, 500, 'SCOUT_REPORT_FAILED', 'Could not save this report.');
    }
  }
);

/* ── Phase 1: threads ───────────────────────────────────────────────────────
 * Every route here resolves the workspace from the authenticated membership and
 * filters by BOTH user and organization. A thread id that belongs to someone
 * else answers 404, exactly like one that never existed. Mutations are covered
 * by the same-origin CSRF guard mounted in front of every /api route. */
const SCOUT_THREAD_MIDDLEWARE = [
  authenticateDeferredRls,
  enterRlsContext,
  requireWorkspaceAccess(['write', 'inventory', 'feedback']),
];

const scoutThreadFailure = (res, error, fallback) => {
  if (error instanceof ScoutThreadError) {
    return sendError(res, error.status, error.code, error.message);
  }
  console.error(fallback, error);
  return sendError(res, 500, 'SCOUT_THREAD_FAILED', 'Could not reach that conversation.');
};

router.get('/scout/threads', ...SCOUT_THREAD_MIDDLEWARE, async (req, res) => {
  try {
    if (await scoutDisabledFor(req)) {
      return sendError(res, 403, 'SCOUT_DISABLED', 'Scout is turned off for this account.');
    }
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization) {
      return sendError(res, 404, 'ORGANIZATION_NOT_FOUND', 'Active workspace not found.');
    }
    const page = await listThreads(prisma, {
      userId: req.userId,
      organizationId: organization.id,
      limit: req.query?.limit,
      cursor: typeof req.query?.cursor === 'string' ? req.query.cursor : null,
    });
    // A new chat is named by the model on the first list read after its first
    // turn, not left as the raw opening sentence. A failed naming call keeps
    // the fallback title, and each thread is attempted once. Title calls run
    // one at a time and pass through Scout's fair-share admission so a list
    // read cannot spend the shared provider budget in parallel.
    const threads = [];
    for (const row of page.threads || []) {
      const candidate = autoTitleCandidates.get(row.id);
      if (!candidate) {
        threads.push(row);
        continue;
      }
      try {
        await scoutFairShare.acquire({
          userId: req.userId || 'anonymous',
          threadId: row.id,
        });
      } catch {
        // Leave the candidate for the next list read; do not call the model.
        threads.push(row);
        continue;
      }
      autoTitleCandidates.delete(row.id);
      const title = await generateScoutTitle({
        message: candidate.message,
        reply: '',
        fallback: row.title || candidate.fallback,
        callModel: (options) => callNvidiaNim(options),
      });
      if (!title || title === row.title) {
        threads.push(row);
        continue;
      }
      try {
        const updated = await patchThread(prisma, {
          threadId: row.id, userId: req.userId, organizationId: organization.id, title,
        });
        threads.push({ ...row, ...(updated ? shapeThread(updated) : {}), title });
      } catch {
        threads.push(row);
      }
    }
    return res.json({ success: true, ...page, threads, cap: SCOUT_CAPS.threads });
  } catch (error) {
    return scoutThreadFailure(res, error, 'Scout thread list error:');
  }
});

router.post('/scout/threads', ...SCOUT_THREAD_MIDDLEWARE, async (req, res) => {
  try {
    if (await scoutDisabledFor(req)) {
      return sendError(res, 403, 'SCOUT_DISABLED', 'Scout is turned off for this account.');
    }
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization) {
      return sendError(res, 404, 'ORGANIZATION_NOT_FOUND', 'Active workspace not found.');
    }
    const thread = await createThread(prisma, {
      userId: req.userId,
      organizationId: organization.id,
      title: req.body?.title,
      kind: req.body?.kind,
    });
    const retained = await enforceThreadCap(prisma, {
      userId: req.userId,
      organizationId: organization.id,
    });
    return res.status(201).json({
      success: true,
      thread: shapeThread(thread),
      archived: retained.archived,
      cap: retained.cap,
    });
  } catch (error) {
    return scoutThreadFailure(res, error, 'Scout thread create error:');
  }
});

router.get('/scout/threads/:id', ...SCOUT_THREAD_MIDDLEWARE, async (req, res) => {
  try {
    if (await scoutDisabledFor(req)) {
      return sendError(res, 403, 'SCOUT_DISABLED', 'Scout is turned off for this account.');
    }
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization) {
      return sendError(res, 404, 'ORGANIZATION_NOT_FOUND', 'Active workspace not found.');
    }
    const thread = await getThread(prisma, {
      threadId: req.params.id,
      userId: req.userId,
      organizationId: organization.id,
    });
    if (!thread) {
      return sendError(res, 404, 'THREAD_NOT_FOUND', 'That conversation no longer exists.');
    }
    return res.json({
      success: true,
      thread: {
        ...shapeThread(thread),
        summary: thread.summary || null,
        messages: thread.messages.map(shapeMessage),
      },
      cap: SCOUT_CAPS.messages,
    });
  } catch (error) {
    return scoutThreadFailure(res, error, 'Scout thread read error:');
  }
});

router.patch('/scout/threads/:id', ...SCOUT_THREAD_MIDDLEWARE, async (req, res) => {
  try {
    if (await scoutDisabledFor(req)) {
      return sendError(res, 403, 'SCOUT_DISABLED', 'Scout is turned off for this account.');
    }
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization) {
      return sendError(res, 404, 'ORGANIZATION_NOT_FOUND', 'Active workspace not found.');
    }
    const body = req.body || {};
    const updated = await patchThread(prisma, {
      threadId: req.params.id,
      userId: req.userId,
      organizationId: organization.id,
      ...(body.title !== undefined ? { title: body.title } : {}),
      ...(body.pinned !== undefined ? { pinned: Boolean(body.pinned) } : {}),
      ...(body.archived !== undefined ? { archived: Boolean(body.archived) } : {}),
    });
    if (!updated) {
      return sendError(res, 404, 'THREAD_NOT_FOUND', 'That conversation no longer exists.');
    }
    return res.json({ success: true, thread: shapeThread(updated) });
  } catch (error) {
    return scoutThreadFailure(res, error, 'Scout thread update error:');
  }
});

router.delete('/scout/threads/:id', ...SCOUT_THREAD_MIDDLEWARE, async (req, res) => {
  try {
    if (await scoutDisabledFor(req)) {
      return sendError(res, 403, 'SCOUT_DISABLED', 'Scout is turned off for this account.');
    }
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization) {
      return sendError(res, 404, 'ORGANIZATION_NOT_FOUND', 'Active workspace not found.');
    }
    const removed = await deleteThread(prisma, {
      threadId: req.params.id,
      userId: req.userId,
      organizationId: organization.id,
    });
    if (!removed) {
      return sendError(res, 404, 'THREAD_NOT_FOUND', 'That conversation no longer exists.');
    }
    return res.json({ success: true, deleted: true });
  } catch (error) {
    return scoutThreadFailure(res, error, 'Scout thread delete error:');
  }
});

/**
 * POST /api/ai/scout/turns/:id/feedback
 * A thumbs up or down on one stored message, with an optional reason. The
 * rating is a record, never a training signal and never a proposal decision:
 * it lands in the message's `actions.feedback` (or the turn's events when the
 * id is a pre-thread turn) and nothing else changes.
 */
router.post('/scout/turns/:id/feedback', ...SCOUT_THREAD_MIDDLEWARE, async (req, res) => {
  try {
    if (await scoutDisabledFor(req)) {
      return sendError(res, 403, 'SCOUT_DISABLED', 'Scout is turned off for this account.');
    }
    const rating = String(req.body?.rating || '').toLowerCase();
    if (rating !== 'up' && rating !== 'down') {
      return sendError(res, 400, 'INVALID_FEEDBACK', 'Say whether the reply was helpful: up or down.');
    }
    const reason =
      typeof req.body?.reason === 'string' ? req.body.reason.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization) {
      return sendError(res, 404, 'ORGANIZATION_NOT_FOUND', 'Active workspace not found.');
    }

    const message = await prisma.scoutMessage.findFirst({
      where: {
        id: req.params.id,
        thread: { userId: req.userId, organizationId: organization.id },
      },
      select: { id: true, actions: true },
    });
    const feedback = { rating, reason: reason || null, at: new Date().toISOString() };
    if (message) {
      const actions =
        message.actions && typeof message.actions === 'object' && !Array.isArray(message.actions)
          ? message.actions
          : {};
      await prisma.scoutMessage.update({
        where: { id: message.id },
        data: { actions: { ...actions, feedback } },
      });
      return res.json({ success: true, feedback });
    }

    // A turn stored before threads existed is still the member's own row.
    const turn = await prisma.scoutTurn.findFirst({
      where: { id: req.params.id, userId: req.userId, organizationId: organization.id },
      select: { id: true, events: true },
    });
    if (!turn) {
      return sendError(res, 404, 'TURN_NOT_FOUND', 'That reply is not in this workspace.');
    }
    const events =
      turn.events && typeof turn.events === 'object' && !Array.isArray(turn.events) ? turn.events : {};
    // ScoutTurn is append-only under RLS (no UPDATE policy by design). The row
    // was just resolved with the caller's own user and workspace through the
    // RLS client, so this narrow feedback write uses the privileged client.
    await privilegedDb.scoutTurn.update({
      where: { id: turn.id },
      data: { events: { ...events, feedback } },
    });
    return res.json({ success: true, feedback });
  } catch (error) {
    console.error('Scout feedback error:', error);
    return sendError(res, 500, 'SCOUT_FEEDBACK_FAILED', 'Could not record that.');
  }
});

/* ── Phase 1: typed memory and settings ────────────────────────────────────
 * Memory is per account, so these use the plain authenticated client; the
 * organization is still resolved so a workspace note is scoped to the active
 * one and an account note (organizationId null) follows the person. */
const scoutMemoryFailure = (res, error, fallback) => {
  if (error instanceof ScoutMemoryError) {
    return sendError(res, error.status, error.code, error.message, error.extra);
  }
  console.error(fallback, error);
  return sendError(res, 500, 'SCOUT_MEMORY_FAILED', 'Could not reach your Scout notes.');
};

router.get('/scout/memories', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const account = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { preferences: true },
    });
    const page = await listMemories(prisma, {
      userId: req.userId,
      organizationId: organization?.id || null,
    });
    return res.json({
      success: true,
      ...page,
      settings: readScoutSettings(account?.preferences),
      instructionsMax: INSTRUCTIONS_MAX,
    });
  } catch (error) {
    return scoutMemoryFailure(res, error, 'Scout memory list error:');
  }
});

/**
 * POST /api/ai/scout/memories
 * A note is written when Scout saves one from chat, when the member accepts a
 * memory card, or when the member adds one in Settings. One row per kind+key,
 * so saving the same note twice updates it instead of duplicating it. There is
 * no note cap.
 */
router.post('/scout/memories', authenticate, async (req, res) => {
  try {
    const settingsAccount = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { preferences: true },
    });
    if (!readScoutSettings(settingsAccount?.preferences).memoryEnabled) {
      return sendError(res, 409, 'MEMORY_DISABLED', 'Memory is off in Settings → Scout.');
    }
    const organization = await getCurrentOrganization(prisma, req.userId);
    const row = await upsertMemory(prisma, {
      userId: req.userId,
      organizationId: organization?.id || null,
      kind: String(req.body?.kind || 'about'),
      key: req.body?.key,
      value: req.body?.value,
      source: 'user',
      confidence: 1,
    });
    return res.json({ success: true, memory: shapeMemory(row) });
  } catch (error) {
    return scoutMemoryFailure(res, error, 'Scout memory accept error:');
  }
});

router.patch('/scout/memories/:id', authenticate, async (req, res) => {
  try {
    const updated = await patchMemory(prisma, {
      id: req.params.id,
      userId: req.userId,
      ...(req.body?.value !== undefined ? { value: req.body.value } : {}),
      ...(req.body?.pinned !== undefined ? { pinned: Boolean(req.body.pinned) } : {}),
    });
    if (!updated) return sendError(res, 404, 'MEMORY_NOT_FOUND', 'That note is not yours.');
    return res.json({ success: true, memory: shapeMemory(updated) });
  } catch (error) {
    return scoutMemoryFailure(res, error, 'Scout memory update error:');
  }
});

/**
 * PATCH /api/ai/scout/messages/:id/actions
 * A proposal card is decided once. The decision is stored on the message, so a
 * reload shows the same disabled buttons and a replay cannot apply a second
 * time. Ownership is the thread's: a message is only reachable through a
 * thread the caller owns in the workspace they are in.
 */
router.patch('/scout/messages/:id/actions', authenticate, async (req, res) => {
  try {
    if (await scoutDisabledFor(req)) {
      return sendError(res, 403, 'SCOUT_DISABLED', 'Scout is turned off for this account.');
    }
    const decision = String(req.body?.decision || '').toLowerCase();
    if (!['accept', 'reject', 'apply', 'request_changes', 'answered'].includes(decision)) {
      return sendError(res, 400, 'INVALID_DECISION', 'Choose accept, reject, ask for changes, answer questions or apply.');
    }
    const reason = String(req.body?.reason || '').slice(0, 500);
    const proposalId = String(req.body?.proposalId || '').slice(0, 80);
    if (!proposalId) {
      return sendError(res, 400, 'PROPOSAL_REQUIRED', 'A proposal is required.');
    }
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization?.id) {
      return sendError(res, 404, 'ORGANIZATION_NOT_FOUND', 'Active workspace not found.');
    }
    const row = await prisma.scoutMessage.findFirst({
      where: {
        id: String(req.params.id),
        role: 'assistant',
        thread: { userId: req.userId, organizationId: organization.id },
      },
      select: { id: true, actions: true, trace: true },
    });
    if (!row) return sendError(res, 404, 'MESSAGE_NOT_FOUND', 'That reply is not in your conversations.');

    let answers = null;
    if (decision === 'answered') {
      const payload = row.trace && typeof row.trace === 'object' ? row.trace.payload : null;
      if (payload?.type !== 'questions') {
        return sendError(res, 400, 'NOT_A_QUESTION_CARD', 'That reply is not a question card.');
      }
      const checked = normalizeScoutAnswers(req.body?.answers, payload.questions);
      if (!checked.ok) return sendError(res, 400, checked.code, checked.message);
      answers = checked.answers;
    }

    const actions =
      row.actions && typeof row.actions === 'object' && !Array.isArray(row.actions)
        ? row.actions
        : {};
    if (actions[proposalId]) {
      return res.status(409).json({
        success: false,
        error: { code: 'ALREADY_DECIDED', message: 'That proposal was already decided.' },
        actions,
      });
    }
    const next = {
      ...actions,
      [proposalId]: {
        decision,
        ...(reason ? { reason } : {}),
        ...(answers ? { answers } : {}),
        at: new Date().toISOString(),
      },
    };
    if (typeof prisma.scoutMessage.updateMany === 'function') {
      // Optimistic guard on the JSON snapshot we read. Two concurrent clicks
      // cannot both store a decision: only the update that matches wins.
      const result = await prisma.scoutMessage.updateMany({
        where: { id: row.id, actions: { equals: actions } },
        data: { actions: next },
      });
      if (!result?.count) {
        return res.status(409).json({
          success: false,
          error: { code: 'ALREADY_DECIDED', message: 'That proposal was already decided.' },
        });
      }
    } else {
      await prisma.scoutMessage.update({ where: { id: row.id }, data: { actions: next } });
    }
    return res.json({ success: true, actions: next });
  } catch (error) {
    console.error('Scout proposal decision error:', error);
    return sendError(res, 500, 'SCOUT_ACTION_FAILED', 'Could not record that decision.');
  }
});

router.delete('/scout/memories/:id', authenticate, async (req, res) => {
  try {
    const removed = await deleteMemory(prisma, { id: req.params.id, userId: req.userId });
    if (!removed) return sendError(res, 404, 'MEMORY_NOT_FOUND', 'That note is not yours.');
    return res.json({ success: true, deleted: true });
  } catch (error) {
    return scoutMemoryFailure(res, error, 'Scout memory delete error:');
  }
});

/**
 * PUT /api/ai/scout/settings
 * Custom instructions, memory switch and retention, stored in
 * `User.preferences.scout`. A partial body merges; an unknown field is ignored
 * rather than dropped from the blob.
 */
router.put('/scout/settings', authenticate, async (req, res) => {
  try {
    const validation = validateScoutSettings(req.body || {});
    if (!validation.ok) return sendError(res, 400, validation.code, validation.message);
    const account = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { preferences: true },
    });
    const preferences = writeScoutSettings(account?.preferences, validation.value);
    await prisma.user.update({ where: { id: req.userId }, data: { preferences } });
    return res.json({
      success: true,
      settings: readScoutSettings(preferences),
      instructionsMax: INSTRUCTIONS_MAX,
    });
  } catch (error) {
    console.error('Scout settings error:', error);
    return sendError(res, 500, 'SCOUT_SETTINGS_FAILED', 'Could not save your Scout settings.');
  }
});

export default router;
