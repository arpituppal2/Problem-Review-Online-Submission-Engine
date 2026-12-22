/**
 * Blind search index.
 *
 * Problem statements are encrypted at rest, so a plaintext index would quietly
 * undo that. Instead every meaningful word becomes a keyed HMAC token. The
 * database can group and count those tokens, which is all a keyword search
 * needs, but it cannot reconstruct a statement from them without the key.
 *
 * Trade-offs, stated plainly:
 *   - Token frequency is visible to someone with database access (short common
 *     words are dropped, and long tokens are capped, which limits the leak).
 *   - Rotating PROSE_SEARCH_INDEX_KEY invalidates the table; re-run the
 *     backfill after rotating.
 *   - Typos and substrings do not match. IDs, topics and authors still use
 *     their normal indexed columns, and semantic search remains the path for
 *     conceptual matches.
 */

import crypto from 'node:crypto';
import prisma from './db.js';
import { readEncrypted } from './security.js';

const MAX_TOKENS_PER_PROBLEM = 80;

/* Words that carry no retrieval signal and would only make the table dense. */
const STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'with', 'from', 'this', 'these', 'those',
  'are', 'was', 'were', 'been', 'being', 'not', 'but', 'all', 'any', 'can',
  'has', 'have', 'had', 'its', 'our', 'you', 'your', 'his', 'her', 'their',
  'let', 'use', 'using', 'such', 'then', 'than', 'into', 'over', 'under',
  'where', 'when', 'which', 'what', 'how', 'who', 'whom', 'there', 'here',
  'will', 'would', 'should', 'could', 'may', 'might', 'must', 'does', 'did',
  'find', 'prove', 'show', 'given', 'suppose', 'positive', 'integer',
]);

const indexKeyMaterial = () => {
  const source =
    process.env.PROSE_SEARCH_INDEX_KEY ||
    process.env.PROSE_FIELD_ENCRYPTION_KEY ||
    (process.env.NODE_ENV === 'production' ? '' : 'dev-search-index-replace-in-railway');
  if (!source) return null;
  return crypto.createHash('sha256').update(source).digest();
};

/**
 * Normalize LaTeX and prose into retrieval words. Deliberately conservative:
 * three characters minimum, 40 maximum, no stopwords, deduplicated, capped.
 */
export function tokenizeForIndex(texts = []) {
  const raw = (Array.isArray(texts) ? texts : [texts])
    .filter((value) => typeof value === 'string' && value)
    .join(' ')
    .toLowerCase();

  const cleaned = raw
    .replace(/\\[a-z]+/g, ' ')
    .replace(/[{}$^_&~]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ');

  const tokens = new Set();
  for (const word of cleaned.split(/\s+/)) {
    if (tokens.size >= MAX_TOKENS_PER_PROBLEM) break;
    if (word.length < 3 || word.length > 40) continue;
    if (STOPWORDS.has(word)) continue;
    tokens.add(word);
  }
  return [...tokens];
}

export function blindSearchToken(token) {
  const material = indexKeyMaterial();
  if (!material) throw new Error('Missing search index key');
  return crypto.createHmac('sha256', material).update(String(token)).digest('hex');
}

/** Query tokens, in the same shape as the stored ones. */
export function blindQueryTokens(query) {
  return [...new Set(tokenizeForIndex([query]).map(blindSearchToken))];
}

/**
 * Replace one problem's tokens. Called after every create and every content
 * update, so a corrected statement cannot keep matching its old wording.
 */
export async function indexProblemSearch(problemId, { db = prisma } = {}) {
  if (!problemId) return { indexed: 0 };
  const problem = await db.problem.findUnique({
    where: { id: problemId },
    select: {
      id: true,
      organizationId: true,
      displayId: true,
      topics: true,
      latex: true,
      latexCiphertext: true,
      solution: true,
      solutionCiphertext: true,
      answer: true,
      answerCiphertext: true,
    },
  });
  if (!problem) return { indexed: 0 };

  const tokens = tokenizeForIndex([
    readEncrypted(problem, 'latex', 'latexCiphertext', ''),
    readEncrypted(problem, 'solution', 'solutionCiphertext', ''),
    readEncrypted(problem, 'answer', 'answerCiphertext', ''),
    (problem.topics || []).join(' '),
    problem.displayId || '',
  ]).map(blindSearchToken);

  await db.$transaction([
    db.problemSearchToken.deleteMany({ where: { problemId } }),
    db.problemSearchToken.createMany({
      data: tokens.map((token) => ({
        problemId,
        organizationId: problem.organizationId,
        token,
      })),
      skipDuplicates: true,
    }),
  ]);

  return { indexed: tokens.length };
}

/** Group matches by problem, most matched words first. */
export async function searchIndexedProblemIds(query, { db = prisma, organizationId, limit = 30 } = {}) {
  if (!organizationId) return [];
  const tokens = blindQueryTokens(query);
  if (!tokens.length) return [];

  const rows = await db.problemSearchToken.groupBy({
    by: ['problemId'],
    where: { organizationId, token: { in: tokens } },
    _count: { token: true },
    orderBy: { _count: { token: 'desc' } },
    take: Math.max(1, Math.min(100, Number(limit) || 30)),
  });

  return rows.map((row) => row.problemId);
}

export async function searchIndexCount(organizationId, { db = prisma } = {}) {
  if (!organizationId) return 0;
  return db.problemSearchToken.count({ where: { organizationId } });
}

/**
 * One-time/repair backfill. Returns counts so a deploy can log whether the
 * index is complete.
 */
export async function backfillSearchIndex({ db = prisma, organizationId = null, batchSize = 100 } = {}) {
  const where = organizationId ? { organizationId } : {};
  let cursor = null;
  let indexed = 0;
  let failed = 0;

  for (;;) {
    const rows = await db.problem.findMany({
      where,
      select: { id: true },
      orderBy: { id: 'asc' },
      take: batchSize,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    if (!rows.length) break;
    for (const row of rows) {
      try {
        await indexProblemSearch(row.id, { db });
        indexed += 1;
      } catch {
        failed += 1;
      }
    }
    cursor = rows[rows.length - 1].id;
    if (rows.length < batchSize) break;
  }

  return { indexed, failed };
}
