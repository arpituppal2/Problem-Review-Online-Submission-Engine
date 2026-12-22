/*
 * E6/E7 — registry embeddings (async, queued, never blocking the write path).
 *
 * Model host is configurable via EMBEDDING_ENDPOINT / EMBEDDING_MODEL (defaults
 * to ZeroGPU's gte-large); it is one HTTP contract: POST { inputs: string } →
 * nested array of floats. When EMBEDDING_ENDPOINT is absent (local dev,
 * pre-hookup) the worker no-ops and similarity degrades to metadata matching —
 * exactly the failure mode the plan calls for (save-always, queue-retry,
 * "indexing" badge).
 */
import { readEncrypted } from './security.js';

export const EMBEDDING_MODEL = process.env.EMBEDDING_MODEL || 'zero-gpu/gte-large';
export const EMBEDDING_DIMS = Number(process.env.EMBEDDING_DIMS || 1536);

export const getEmbeddingConfig = () => ({
  endpoint: process.env.EMBEDDING_ENDPOINT || '',
  apiKey: process.env.EMBEDDING_API_KEY || '',
  model: EMBEDDING_MODEL,
  dims: EMBEDDING_DIMS,
  configured: Boolean(process.env.EMBEDDING_ENDPOINT),
});

/* Flatten a tolerant set of embedding response shapes into a number[]. */
const flattenEmbedding = (body, dims) => {
  let arr = body;
  // Hugging Face feature-extraction returns [[...]]; some hosts return {embeddings: [[...]]}.
  if (arr && typeof arr === 'object' && !Array.isArray(arr)) {
    arr = arr.embeddings ?? arr.data ?? arr.vector ?? arr;
  }
  while (Array.isArray(arr) && arr.length === 1 && Array.isArray(arr[0])) arr = arr[0];
  if (!Array.isArray(arr)) return null;
  const nums = arr.map(Number).filter((n) => Number.isFinite(n));
  if (nums.length === 0) return null;
  if (dims && nums.length < dims) return null;
  return nums;
};

/* Build the plaintext corpus for a problem (decrypting the secure record). */
export const problemEmbeddingText = (problem) => {
  const latex = readEncrypted(problem, 'latex', 'latexCiphertext', '');
  const answer = readEncrypted(problem, 'answer', 'answerCiphertext', '');
  const solution = readEncrypted(problem, 'solution', 'solutionCiphertext', '');
  const topics = Array.isArray(problem.topics) ? problem.topics.join(', ') : '';
  return [latex, answer, solution, topics].filter(Boolean).join('\n').slice(0, 8000);
};

export const embedText = async (text) => {
  const { endpoint, apiKey, model } = getEmbeddingConfig();
  if (!endpoint) throw new Error('EMBEDDING_ENDPOINT is not configured');
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({ inputs: text, model }),
  });
  if (!res.ok) {
    throw new Error(`Embedding provider returned ${res.status}`);
  }
  const body = await res.json();
  const vec = flattenEmbedding(body, EMBEDDING_DIMS);
  if (!vec) throw new Error('Embedding provider returned an unparseable vector');
  return vec;
};

/* Upsert a "queued" row; re-queues failed rows up to a retry cap. */
export const enqueueProblem = async (prisma, problem) => {
  const existing = await prisma.problemEmbedding.findUnique({
    where: { problemId: problem.id },
    select: { id: true, status: true, retryCount: true },
  });
  if (existing?.status === 'indexed') return existing;
  if (existing) {
    if (existing.status === 'failed' && (existing.retryCount || 0) >= 5) return existing;
    return prisma.problemEmbedding.update({
      where: { id: existing.id },
      data: { status: 'queued', errorMessage: null },
    });
  }
  return prisma.problemEmbedding.create({
    data: {
      organizationId: problem.organizationId || null,
      problemId: problem.id,
      model: EMBEDDING_MODEL,
      dims: EMBEDDING_DIMS,
      status: 'queued',
    },
  });
};

/* One worker step: embed up to `batchSize` queued/failed problems. */
export const processEmbeddingQueue = async (prisma, batchSize = 8) => {
  if (!getEmbeddingConfig().configured) return { processed: 0, reason: 'not-configured' };
  const queued = await prisma.problemEmbedding.findMany({
    where: { status: { in: ['queued', 'failed'] }, retryCount: { lt: 5 } },
    orderBy: { createdAt: 'asc' },
    take: batchSize,
  });
  let processed = 0;
  for (const row of queued) {
    const problem = await prisma.problem.findUnique({
      where: { id: row.problemId },
      select: {
        id: true,
        latex: true,
        latexCiphertext: true,
        answer: true,
        answerCiphertext: true,
        solution: true,
        solutionCiphertext: true,
        topics: true,
      },
    });
    if (!problem) {
      await prisma.problemEmbedding.delete({ where: { id: row.id } }).catch(() => {});
      continue;
    }
    try {
      await prisma.problemEmbedding.update({
        where: { id: row.id },
        data: { status: 'indexing', errorMessage: null },
      });
      const vec = await embedText(problemEmbeddingText(problem));
      const vecStr = `[${vec.map((n) => Number(n.toFixed(6))).join(',')}]`;
      await prisma.$queryRaw`
        UPDATE "ProblemEmbedding"
        SET "embedding" = ${vecStr}::vector, "status" = 'indexed', "indexedAt" = now(), "retryCount" = 0
        WHERE "id" = ${row.id}
      `;
      processed += 1;
    } catch (error) {
      await prisma.problemEmbedding.update({
        where: { id: row.id },
        data: {
          status: 'failed',
          errorMessage: String(error?.message || error).slice(0, 500),
          retryCount: { increment: 1 },
        },
      });
    }
  }
  return { processed, queued: queued.length };
};

/* Vector nearest-neighbour, org-scoped. Returns [{problemId, similarity}]. */
export const searchSimilarByVector = async (prisma, embedding, organizationId, { excludeId = null, k = 8 } = {}) => {
  const vecStr = `[${embedding.map((n) => Number(n.toFixed(6))).join(',')}]`;
  const rows = await prisma.$queryRaw`
    SELECT pe."problemId" AS id, 1 - (pe."embedding" <=> ${vecStr}::vector) AS similarity
    FROM "ProblemEmbedding" pe
    WHERE pe."organizationId" = ${organizationId}
      AND pe.status = 'indexed'
      AND (${excludeId}::text IS NULL OR pe."problemId" <> ${excludeId}::text)
    ORDER BY pe."embedding" <=> ${vecStr}::vector
    LIMIT ${k}
  `;
  return rows.map((r) => ({ problemId: r.id, similarity: Number(r.similarity) }));
};

/* Metadata fallback: same-org problems sharing topics/stage/difficulty. */
export const searchSimilarByMetadata = async (prisma, problem, organizationId, { k = 8 } = {}) => {
  const topics = Array.isArray(problem.topics) ? problem.topics : [];
  const targetDiff = problem.difficulty ?? problem.quality;
  const candidates = await prisma.problem.findMany({
    where: {
      organizationId,
      id: { not: problem.id },
      stage: { not: 'Archived' },
      OR: [{ topics: { hasSome: topics } }, ...(targetDiff ? [{ difficulty: String(targetDiff) }] : [])],
    },
    select: { id: true, topics: true, difficulty: true, stage: true, solveCount: true, endorsements: true },
    take: 100,
  });
  const scored = candidates
    .map((c) => {
      const overlap = c.topics.filter((t) => topics.includes(t)).length;
      const difficultyMatch = (c.difficulty ?? c.quality) === targetDiff ? 1 : 0;
      return { problemId: c.id, similarity: overlap * 2 + difficultyMatch + (c.endorsements || 0) * 0.1 };
    })
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, k);
  return scored;
};

/* Start a background embedding worker; no-ops unless configured. */
export const startEmbeddingWorker = (prisma, intervalMs = 30_000) => {
  const timer = setInterval(() => {
    processEmbeddingQueue(prisma).catch((error) => {
      console.warn('Embedding queue error:', error?.message || error);
    });
  }, intervalMs);
  timer.unref?.();
  return timer;
};
