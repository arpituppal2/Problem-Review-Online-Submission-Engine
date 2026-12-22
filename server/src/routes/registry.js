/*
 * E6/T4 — registry discovery routes (org-isolated by construction).
 *
 *   GET  /api/registry/similar/:problemId  — "problems like this" (vector, or
 *                                             metadata fallback with a flag)
 *   GET  /api/registry/status?ids=a,b,c     — per-problem embedding status
 *                                             (drives the "indexing" badge)
 *   POST /api/registry/index                — enqueue embeddings (admin)
 *
 * Isolation: every query filters by req.activeOrganization.id. Vector search
 * is additionally org-filtered in the raw SQL, so a vector can never leak
 * across the org boundary.
 */
import express from 'express';
import { sendError, notFound, forbidden } from '../lib/apiError.js';
import prisma from '../lib/db.js';
import { canAdministerContent } from '../lib/organization.js';
import { readEncrypted } from '../lib/security.js';
import {
  enqueueProblem,
  searchSimilarByVector,
  searchSimilarByMetadata,
  getEmbeddingConfig,
  problemEmbeddingText,
  embedText,
} from '../lib/embeddings.js';

const router = express.Router();

const orgId = (req) => req.activeOrganization?.id || null;

const PROBLEM_SELECT = {
  id: true,
  displayId: true,
  latex: true,
  latexCiphertext: true,
  topics: true,
  difficulty: true,
  stage: true,
  solveCount: true,
  endorsements: true,
  organizationId: true,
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
};

/* Credit the author from the secure record (decrypted). */
const authorName = (author) => {
  if (!author) return 'Unknown';
  const first = readEncrypted(author, 'firstName', 'firstNameCiphertext', author.firstName || '');
  const last = readEncrypted(author, 'lastName', 'lastNameCiphertext', author.lastName || '');
  return [first, last].filter(Boolean).join(' ').trim() || author.initials || 'Unknown';
};

const candidateCard = (problem, similarity = null) => ({
  id: problem.id,
  displayId: problem.displayId || problem.id,
  latex: readEncrypted(problem, 'latex', 'latexCiphertext', '').slice(0, 400),
  topics: problem.topics || [],
  difficulty: problem.difficulty ?? problem.quality,
  quality: problem.difficulty ?? problem.quality,
  stage: problem.stage,
  solveCount: problem.solveCount || 0,
  endorsements: problem.endorsements || 0,
  author: authorName(problem.author),
  // W: carry the author's commemorative badge so registry credits match the
  // leaderboard (attached after the batch membership lookup).
  authorBadge: problem._authorBadge || null,
  authorBadgeColor: problem._authorBadgeColor || null,
  reuseCount: problem._count?.examProblemAssignments || 0,
  similarity,
});

// W: one batched membership query for all candidate authors, stamped onto the
// problems as _authorBadge/_authorBadgeColor before candidateCard runs.
const attachAuthorBadges = async (problems, organizationId) => {
  if (!organizationId || !Array.isArray(problems) || !problems.length) return problems;
  const userIds = [...new Set(problems.map((p) => p.author?.id).filter(Boolean))];
  if (!userIds.length) return problems;
  const memberships = await prisma.organizationMembership.findMany({
    where: { organizationId, userId: { in: userIds } },
    select: { userId: true, badge: true, badgeColor: true },
  });
  const byUser = new Map(memberships.map((m) => [m.userId, m]));
  for (const problem of problems) {
    const membership = byUser.get(problem.author?.id);
    problem._authorBadge = membership?.badge || null;
    problem._authorBadgeColor = membership?.badgeColor || null;
  }
  return problems;
};

/* ── GET /api/registry/similar/:problemId ─────────────────────────────── */
router.get('/similar/:problemId', async (req, res) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return forbidden(res, 'NO_TEAM_ACCESS', 'No team access.');

    const problem = await prisma.problem.findFirst({
      where: { OR: [{ id: req.params.problemId }, { displayId: req.params.problemId }], organizationId },
      select: { ...PROBLEM_SELECT, _count: { select: { examProblemAssignments: true } } },
    });
    if (!problem) return notFound(res, 'PROBLEM_NOT_FOUND', 'Problem not found.');

    const configured = getEmbeddingConfig().configured;

    // Lazily enqueue this problem so its first view schedules indexing.
    let sourceStatus = 'not_indexed';
    const existing = await prisma.problemEmbedding.findUnique({
      where: { problemId: problem.id },
      select: { status: true },
    });
    if (existing) {
      sourceStatus = existing.status;
    } else if (configured) {
      await enqueueProblem(prisma, problem);
      sourceStatus = 'queued';
    }

    let candidates = [];
    let fallback = false;

    // Vector path: embed the source on the fly (one inference call), then
    // nearest-neighbour over same-org indexed vectors. On any failure the
    // metadata fallback keeps the surface alive (the plan's rescue spec).
    if (configured) {
      let vector = null;
      try {
        vector = await embedText(problemEmbeddingText(problem));
      } catch {
        vector = null;
      }
      if (vector) {
        try {
          const rows = await searchSimilarByVector(prisma, vector, organizationId, {
            excludeId: problem.id,
            k: 8,
          });
          if (rows.length) {
            candidates = await hydrateCandidates(rows, organizationId);
            fallback = false;
          } else {
            fallback = true;
          }
        } catch {
          fallback = true;
        }
      } else {
        fallback = true;
      }
    } else {
      fallback = true;
    }

    if (fallback) {
      const rows = await searchSimilarByMetadata(prisma, problem, organizationId, { k: 8 });
      candidates = await hydrateCandidates(rows, organizationId);
    }

    await attachAuthorBadges([problem], organizationId);
    res.json({
      source: candidateCard(problem, 1),
      sourceStatus,
      fallback,
      embeddingConfigured: configured,
      candidates,
    });
  } catch (error) {
    console.error('Registry similar error:', error);
    sendError(res, 500, 'REGISTRY_SIMILAR_FAILED', 'Could not find similar problems.');
  }
});

const hydrateCandidates = async (rows, organizationId) => {
  const ids = rows.map((r) => r.problemId);
  if (ids.length === 0) return [];
  const problems = await prisma.problem.findMany({
    where: { id: { in: ids } },
    select: { ...PROBLEM_SELECT, _count: { select: { examProblemAssignments: true } } },
  });
  await attachAuthorBadges(problems, organizationId);
  const byId = new Map(problems.map((p) => [p.id, p]));
  return rows
    .filter((r) => byId.has(r.problemId))
    .map((r) => candidateCard(byId.get(r.problemId), r.similarity));
};

/* ── GET /api/registry/status?ids=a,b,c ────────────────────────────────── */
router.get('/status', async (req, res) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return forbidden(res, 'NO_TEAM_ACCESS', 'No team access.');
    const raw = String(req.query.ids || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 200);
    if (raw.length === 0) return res.json({ statuses: {} });
    const rows = await prisma.problemEmbedding.findMany({
      where: { organizationId, problemId: { in: raw } },
      select: { problemId: true, status: true },
    });
    const statuses = {};
    for (const r of rows) statuses[r.problemId] = r.status;
    res.json({ statuses, embeddingConfigured: getEmbeddingConfig().configured });
  } catch (error) {
    console.error('Registry status error:', error);
    sendError(res, 500, 'REGISTRY_STATUS_FAILED', 'Could not load index status.');
  }
});

/* ── POST /api/registry/index ─────────────────────────────────────────── */
router.post('/index', async (req, res) => {
  try {
    const organizationId = orgId(req);
    if (!organizationId) return forbidden(res, 'NO_TEAM_ACCESS', 'No team access.');
    if (!canAdministerContent(req.activeMembership, req.activeOrganization)) {
      return forbidden(res, 'ADMIN_ACCESS_REQUIRED', 'Admin access required.');
    }

    const ids = Array.isArray(req.body.problemIds) ? req.body.problemIds.slice(0, 500) : [];
    let problems;
    if (req.body.all) {
      problems = await prisma.problem.findMany({
        where: { organizationId, stage: { not: 'Archived' } },
        select: { id: true, organizationId: true },
        take: 2000,
      });
    } else {
      problems = await prisma.problem.findMany({
        where: { id: { in: ids }, organizationId },
        select: { id: true, organizationId: true },
      });
    }
    if (problems.length === 0) return res.json({ enqueued: 0 });

    // One upsert per problem (bounded by the caps above).
    for (const problem of problems) {
      await enqueueProblem(prisma, problem).catch(() => {});
    }
    res.json({ enqueued: problems.length });
  } catch (error) {
    console.error('Registry index error:', error);
    sendError(res, 500, 'REGISTRY_INDEX_FAILED', 'Could not enqueue indexing.');
  }
});

export default router;
