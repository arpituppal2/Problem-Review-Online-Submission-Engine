// Read-only external problem corpus helpers.
//
// Storage is the global "ExternalProblem" table (Prisma model in
// prisma/schema.prisma), isolated from tenant "Problem" rows. Search runs one
// raw CTE query that fuses full-text, surface-vector and structural-vector
// ranks with Reciprocal Rank Fusion. Ingestion lives in the offline script
// scripts/ingest-external-corpus.ts and uses NVIDIA NIM embeddings (1024 dims).
// The former baai/bge-m3 and nv-embedqa-e5-v5 models reached end of life on
// NVIDIA's hosted API in 2026; the configured default is now
// nvidia/nemotron-3.5-embed-1b, asked for 1024 dimensions to match the schema.

import { inferTechniqueTagsFromText } from './mathTechniqueTags.js';
import {
  estimateComputationalHeaviness,
  estimateSolutionStepCount,
} from './problemTechniqueTagger.js';

export const EXTERNAL_CORPUS_VECTOR_DIMS = 1024;
export const EXTERNAL_CORPUS_DEFAULT_MODEL = 'nvidia/nemotron-3.5-embed-1b';
export const EXTERNAL_CORPUS_SEEDED_PAIRS = 10874;
export const EXTERNAL_SEARCH_DEFAULT_LIMIT = 5;
export const EXTERNAL_SEARCH_MAX_LIMIT = 8;

const DEFAULT_NIM_BASE_URL = 'https://integrate.api.nvidia.com/v1';

const clampText = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

const QUERY_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'about', 'into', 'over', 'under',
  'problem', 'problems', 'new', 'idea', 'ideas', 'pitch', 'pitching', 'brainstorm',
  'draft', 'write', 'create', 'make', 'find', 'search', 'similar', 'analog', 'analogs',
  'closest', 'contest', 'competition', 'round', 'level', 'rated', 'rating', 'elo',
  'around', 'near', 'like', 'using', 'before', 'first', 'please', 'need', 'want', 'give',
  'original', 'novel', 'fresh', 'could', 'would', 'should', 'some', 'any', 'how', 'what',
]);

export function externalQueryTerms(query = '') {
  const source = String(query || '');
  const normalized = source
    // Preserve subscript notation as a keyword instead of stripping the
    // underscore or brace into isolated single letters (a_{n-1} -> an-1).
    .replace(/([A-Za-z])_\{\s*([^{}]+?)\s*\}/g, (_, base, sub) => `${base}${String(sub).replace(/\s+/g, '')}`)
    .replace(/([A-Za-z])_([A-Za-z0-9])/g, '$1$2')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ');
  const hasMathNotation =
    /_[{\w]/.test(source) || /(?<![A-Za-z0-9])[a-z](?:\d+|n(?:[+-]\d+)?)(?![A-Za-z0-9])/.test(source);
  return [
    ...new Set(
      normalized
        .split(/\s+/)
        .map((word) => word.replace(/^-+|-+$/g, ''))
        .map((word) => (/^(?:19|20)\d{2}$/.test(word) ? 'year' : word))
        .filter((word) => {
          if (word === 'an' && !hasMathNotation) return false;
          return word.length >= 2 && !/^\d+$/.test(word) && !QUERY_STOP_WORDS.has(word);
        })
    ),
  ].slice(0, 16);
}

export function externalEmbeddingConfig() {
  const baseUrl = (process.env.NVIDIA_NIM_BASE_URL || DEFAULT_NIM_BASE_URL).replace(/\/+$/, '');
  const endpoint = String(process.env.EXTERNAL_EMBEDDING_ENDPOINT || `${baseUrl}/embeddings`).trim();
  const model = String(
    process.env.EXTERNAL_EMBEDDING_MODEL ||
      process.env.NVIDIA_NIM_EMBEDDING_MODEL ||
      EXTERNAL_CORPUS_DEFAULT_MODEL
  ).trim();
  const apiKey = String(process.env.NVIDIA_NIM_API_KEY || '').trim();
  return {
    endpoint,
    model,
    apiKey,
    dims: EXTERNAL_CORPUS_VECTOR_DIMS,
    configured: Boolean(endpoint && model && apiKey),
  };
}

export function externalSurfaceText(row = {}) {
  return String(row.statement || '').trim();
}

export function externalStructuralText(row = {}) {
  const tags = Array.isArray(row.techniqueTags)
    ? row.techniqueTags
    : String(row.techniqueTags || '').split(',');
  return [
    String(row.abstractCore || '').trim(),
    String(row.keyMechanism || '').trim(),
    tags.map((tag) => String(tag).trim()).filter(Boolean).join(', '),
    String(row.computationalHeaviness || '').trim(),
  ]
    .filter(Boolean)
    .join('\n');
}

const CORE_METHOD_RE =
  /\b(?:using|use|by|apply|applying|note|notice|observe|since|because|let|set|write|substitut\w*|consider|claim|induct\w*|modulo|factor\w*|expand\w*|count\w*|bijection|generat\w*|recurrenc\w*|symmetr\w*|vieta|squeeze|am-gm|cauchy|pigeonhole|extremal|complement|invariant|monovariant|angle|power of a point|cyclotomic|polynomial|remainder)\b/i;

/**
 * Fill the structural fingerprint fields from statement and solution evidence.
 * This is deterministic and never invents a theorem: the abstract core is the
 * statement goal plus inferred technique tags, and the key mechanism quotes
 * the first method sentence of the official solution.
 */
export function inferExternalCoreFields(row = {}) {
  const statementPlain = plainText(row.statement);
  const solutionPlain = plainText(row.solution);
  const existingTags = Array.isArray(row.techniqueTags)
    ? row.techniqueTags.map((tag) => String(tag).trim()).filter(Boolean)
    : String(row.techniqueTags || '')
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean);
  const inferredTags = inferTechniqueTagsFromText(
    [row.statement, row.solution, row.answer, existingTags.join(' ')].filter(Boolean).join('\n'),
    { limit: 12 }
  );
  const techniqueTags = [...new Set([...existingTags, ...inferredTags])].slice(0, 30);
  const statementSentences = statementPlain
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const goal = (statementSentences.slice(0, 2).join(' ') || statementPlain).slice(0, 420);
  const tagLine = techniqueTags.slice(0, 3).join(', ');
  const abstractCore = [
    tagLine ? `Mathematical core: ${tagLine}.` : '',
    goal ? `Task: ${goal}` : '',
  ]
    .filter(Boolean)
    .join(' ')
    .slice(0, 1200);
  const solutionSentences = solutionPlain
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 24);
  const methodSentence =
    solutionSentences.find((sentence) => CORE_METHOD_RE.test(sentence)) ||
    solutionSentences[0] ||
    '';
  const keyMechanism = methodSentence
    ? `Key mechanism: ${methodSentence.slice(0, 420)}`
    : tagLine
      ? `Key mechanism: ${tagLine}.`
      : 'Key mechanism: direct use of the statement conditions.';
  return {
    abstractCore: abstractCore || 'Mathematical core: contest problem.',
    keyMechanism,
    techniqueTags,
    solutionStepCount: row.solutionStepCount ?? estimateSolutionStepCount(row.solution),
    computationalHeaviness: row.computationalHeaviness ?? estimateComputationalHeaviness(row),
  };
}

function parseEmbeddingResponse(body, expectedCount) {
  const list = Array.isArray(body?.data)
    ? body.data
    : Array.isArray(body?.embeddings)
      ? body.embeddings
      : null;
  if (!Array.isArray(list) || list.length !== expectedCount) {
    throw new Error('External embedding response has an unexpected shape.');
  }
  return list.map((entry) => {
    const embedding = Array.isArray(entry) ? entry : entry?.embedding;
    if (!Array.isArray(embedding) || embedding.length !== EXTERNAL_CORPUS_VECTOR_DIMS) {
      throw new Error(
        `External embedding dimension mismatch: expected ${EXTERNAL_CORPUS_VECTOR_DIMS}, got ${Array.isArray(embedding) ? embedding.length : 'none'}.`
      );
    }
    const numbers = embedding.map(Number);
    if (numbers.some((value) => !Number.isFinite(value))) {
      throw new Error('External embedding returned a non-finite value.');
    }
    return numbers;
  });
}

/** Embed one or more texts as passages (ingestion) or a query (search). */
export async function embedExternalTexts(texts, { inputType = 'passage' } = {}) {
  const list = (Array.isArray(texts) ? texts : [texts]).map((text) => String(text ?? '').trim());
  if (!list.length || list.every((text) => !text)) return [];
  const config = externalEmbeddingConfig();
  if (!config.configured) {
    const error = new Error('External embeddings need NVIDIA_NIM_API_KEY.');
    error.code = 'EXTERNAL_EMBEDDING_NOT_CONFIGURED';
    throw error;
  }
  if (typeof fetch !== 'function') {
    const error = new Error('External embeddings need fetch.');
    error.code = 'EXTERNAL_EMBEDDING_UNAVAILABLE';
    throw error;
  }
  const body = {
    input: list,
    model: config.model,
    encoding_format: 'float',
  };
  // NVIDIA's retrieval models (e5/nv-embedqa) distinguish query and passage;
  // bge-m3 uses the same vector space without the input_type field.
  if (/e5|embedqa|nemotron/i.test(config.model)) body.input_type = inputType;
  if (/nemotron/i.test(config.model)) body.dimensions = config.dims;
  let response;
  try {
    response = await fetch(config.endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(30000) : undefined,
    });
  } catch (error) {
    const wrapped = new Error(
      error?.name === 'TimeoutError'
        ? 'External embedding request timed out.'
        : 'External embedding request failed.'
    );
    wrapped.code = 'EXTERNAL_EMBEDDING_FAILED';
    throw wrapped;
  }
  if (!response?.ok) {
    const error = new Error(`External embedding request failed (HTTP ${response?.status || 0}).`);
    error.code = 'EXTERNAL_EMBEDDING_FAILED';
    error.status = response?.status || 0;
    try {
      error.responseBody = String(await response.text()).slice(0, 400);
    } catch {
      /* body is optional diagnostic detail */
    }
    throw error;
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    const error = new Error('External embedding response was not JSON.');
    error.code = 'EXTERNAL_EMBEDDING_FAILED';
    throw error;
  }
  return parseEmbeddingResponse(payload, list.length);
}

export async function embedExternalText(text, { inputType = 'query' } = {}) {
  const vectors = await embedExternalTexts([text], { inputType });
  return vectors[0];
}

export function toPgVectorLiteral(vector) {
  if (!Array.isArray(vector) || !vector.length) {
    throw new Error('Vector is empty.');
  }
  const numbers = vector.map(Number);
  if (numbers.some((value) => !Number.isFinite(value))) {
    throw new Error('Vector contains a non-finite value.');
  }
  return `[${numbers.map((value) => Number(value.toFixed(6))).join(',')}]`;
}

function optionalInt(value) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number) : null;
}

function firstPresent(raw, keys) {
  for (const key of keys) {
    const value = raw?.[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

const plainText = (value) =>
  String(value || '')
    .replace(/\\[a-zA-Z]+\s*/g, ' ')
    .replace(/[${}^_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Validate and normalize one archive row. Accepts camelCase fields plus common
 * snake_case / LaTeX archive aliases. Throws with a record index on bad input.
 */
export function normalizeExternalProblemRecord(raw, index = 0) {
  const fail = (message) => {
    throw new Error(`External problem record ${index + 1}: ${message}`);
  };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('expected an object.');

  const contest = String(firstPresent(raw, ['contest', 'competition']) ?? '').trim();
  if (!contest) fail('contest is required.');
  const year = optionalInt(firstPresent(raw, ['year', 'season']));
  if (year == null || year < 1000 || year > 3000) fail('year must be a four-digit contest year.');
  const round = String(firstPresent(raw, ['round', 'roundName', 'round_name']) ?? '').trim();
  if (!round) fail('round is required.');

  const sourceUrlRaw = String(firstPresent(raw, ['sourceUrl', 'source_url', 'url']) ?? '').trim();
  if (!sourceUrlRaw) fail('sourceUrl is required.');
  let parsedUrl;
  try {
    parsedUrl = new URL(sourceUrlRaw);
  } catch {
    fail('sourceUrl must be a valid http(s) URL.');
  }
  if (!/^https?:$/i.test(parsedUrl.protocol)) fail('sourceUrl must use http or https.');

  const statementRaw = firstPresent(raw, [
    'statement',
    'latex',
    'statementLatex',
    'statement_latex',
    'problemLatex',
    'problem_latex',
    'problem',
    'text',
  ]);
  const statement = String(statementRaw ?? '').trim();
  if (!statement) fail('statement (or LaTeX statement) is required.');

  const tagsRaw = firstPresent(raw, ['techniqueTags', 'technique_tags', 'tags', 'topics']);
  const tags = (Array.isArray(tagsRaw)
    ? tagsRaw
    : String(tagsRaw || '').split(','))
    .map((tag) => String(tag || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const techniqueTags = [...new Set(tags)].slice(0, 30);

  const abstractRaw = String(
    firstPresent(raw, ['abstractCore', 'abstract_core', 'abstract']) ?? ''
  ).trim();
  const mechanismRaw = String(
    firstPresent(raw, ['keyMechanism', 'key_mechanism', 'mechanism']) ?? ''
  ).trim();

  const answerRaw = firstPresent(raw, ['answer', 'answerLatex', 'answer_latex']);
  const solutionRaw = firstPresent(raw, ['solution', 'solutionLatex', 'solution_latex']);
  const heavinessRaw = firstPresent(raw, [
    'computationalHeaviness',
    'computational_heaviness',
    'heaviness',
  ]);
  const stepRaw = firstPresent(raw, ['solutionStepCount', 'solution_step_count', 'steps']);
  const stepCount = optionalInt(stepRaw);
  const answer = answerRaw == null ? null : String(answerRaw).trim().slice(0, 2000) || null;
  const solution = solutionRaw == null ? null : String(solutionRaw).trim().slice(0, 20000) || null;
  const heaviness = heavinessRaw == null ? null : clampText(heavinessRaw, 40) || null;
  const inferred = inferExternalCoreFields({
    statement,
    solution,
    answer,
    techniqueTags,
    solutionStepCount: stepCount != null && stepCount >= 0 ? stepCount : null,
    computationalHeaviness: heaviness,
  });

  return {
    contest: contest.slice(0, 120),
    year,
    round: round.slice(0, 160),
    slot: optionalInt(firstPresent(raw, ['slot', 'problemNumber', 'problem_number'])),
    sourceUrl: parsedUrl.toString(),
    eloAnchor: optionalInt(firstPresent(raw, ['eloAnchor', 'elo_anchor', 'elo'])),
    statement: statement.slice(0, 20000),
    answer,
    solution,
    abstractCore: (abstractRaw || inferred.abstractCore || plainText(statement).slice(0, 600)).slice(0, 4000),
    keyMechanism: (mechanismRaw || inferred.keyMechanism).slice(0, 2000),
    techniqueTags: techniqueTags.length ? techniqueTags : inferred.techniqueTags,
    solutionStepCount: stepCount != null && stepCount >= 0 ? stepCount : inferred.solutionStepCount,
    computationalHeaviness: heaviness || inferred.computationalHeaviness,
  };
}

function normalizeSearchArgs({ query = '', topic = '', eloMin = null, eloMax = null, limit = EXTERNAL_SEARCH_DEFAULT_LIMIT } = {}) {
  const text = clampText(query, 800);
  let min = optionalInt(eloMin);
  let max = optionalInt(eloMax);
  if (min != null && max != null && min > max) [min, max] = [max, min];
  const parsedLimit = optionalInt(limit);
  const pageLimit = Math.max(
    1,
    Math.min(EXTERNAL_SEARCH_MAX_LIMIT, parsedLimit == null ? EXTERNAL_SEARCH_DEFAULT_LIMIT : parsedLimit)
  );
  return {
    text,
    topic: clampText(topic, 80),
    eloMin: min,
    eloMax: max,
    limit: pageLimit,
    terms: externalQueryTerms(text),
  };
}

const publicRow = (row, { includeText = false } = {}) => ({
  contest: String(row?.contest || ''),
  year: Number(row?.year) || 0,
  round: String(row?.round || ''),
  slot: row?.slot == null ? null : Number(row.slot),
  eloAnchor: row?.eloAnchor == null ? null : Number(row.eloAnchor),
  keyMechanism: String(row?.keyMechanism || ''),
  techniqueTags: Array.isArray(row?.techniqueTags) ? row.techniqueTags.map(String) : [],
  sourceUrl: String(row?.sourceUrl || ''),
  ...(includeText
    ? {
        statement: String(row?.statement || ''),
        abstractCore: String(row?.abstractCore || ''),
        solution: String(row?.solution || ''),
      }
    : {}),
});

export const isSelfReferentialProseGithubUrl = (raw) => {
  const value = String(raw || '').trim();
  if (!value) return false;
  try {
    const url = new URL(value, 'https://prose.local');
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (!['github.com', 'raw.githubusercontent.com', 'api.github.com', 'gist.github.com'].includes(host)) return false;
    return /\/arpituppal2\/(?:prose|problem-review-online-submission-engine)(?:\/|$)/i.test(decodeURIComponent(url.pathname));
  } catch {
    return /github\.com\/arpituppal2\/(?:prose|problem-review-online-submission-engine)(?:\/|$)/i.test(value);
  }
};

/** Citation/source rows for search_external_problems results. */
export function externalProblemSources(results = []) {
  return (Array.isArray(results) ? results : [])
    .filter((row) => row && row.sourceUrl && !isSelfReferentialProseGithubUrl(row.sourceUrl))
    .map((row) => ({
      label: `${row.contest || 'Archive'} ${row.year || ''}`.trim().slice(0, 40),
      title: `${row.contest || 'Archive'} ${row.year || ''} ${row.round || ''}${
        row.slot != null ? ` #${row.slot}` : ''
      }: ${row.keyMechanism || row.techniqueTags?.join(', ') || 'External problem'}`.slice(0, 160),
      snippet: `${(row.techniqueTags || []).join(', ') || 'Other'}${
        row.eloAnchor != null ? ` · Elo ~${row.eloAnchor}` : ''
      }`.slice(0, 200),
      path: String(row.sourceUrl).slice(0, 200),
    }));
}

/**
 * Hybrid search over ExternalProblem in one Prisma raw CTE query.
 *
 * score = 1/(60 + rank_fts) + 1/(60 + rank_surface) + 1.5/(60 + rank_structural)
 *
 * The FTS rank covers statement, abstractCore and keyMechanism; surface rank
 * uses surfaceVec cosine distance; structural rank uses structuralVec cosine
 * distance. If the embedding service is unavailable the query degrades to
 * full-text candidates with the same single query.
 */
export async function searchExternalProblems(db, options = {}) {
  const args = normalizeSearchArgs(options);
  if (!args.text) return { query: '', count: 0, results: [], error: 'A search query is required.' };
  if (!db || typeof db.$queryRaw !== 'function') {
    return { query: args.text, count: 0, results: [], note: 'External corpus is unavailable here.' };
  }

  let vector = null;
  if (typeof options.embed === 'function') {
    try {
      vector = await options.embed(args.text, { inputType: 'query' });
    } catch {
      vector = null;
    }
  } else if (externalEmbeddingConfig().configured) {
    try {
      vector = await embedExternalText(args.text, { inputType: 'query' });
    } catch {
      vector = null;
    }
  }
  const hasVector =
    Array.isArray(vector) && vector.length === EXTERNAL_CORPUS_VECTOR_DIMS && vector.every((value) => Number.isFinite(Number(value)));
  const vectorLiteral = hasVector ? toPgVectorLiteral(vector) : null;
  const termsText = args.terms.join(' OR ');

  try {
    // Each ranked arm queries the base table directly (no multi-reference
    // filtered CTE) so Postgres can use the GIN FTS index and the HNSW cosine
    // index for ORDER BY ... LIMIT instead of a full-table sort.
    const rows = await db.$queryRaw`
      WITH params AS (
        SELECT
          websearch_to_tsquery('english', ${termsText}) AS tsq,
          NULLIF(${args.topic}::text, '') AS topic,
          ${args.eloMin}::int AS elo_min,
          ${args.eloMax}::int AS elo_max,
          ${hasVector}::boolean AS has_vec,
          CASE WHEN ${hasVector}::boolean THEN NULLIF(${vectorLiteral}, '')::vector ELSE NULL::vector END AS surface_q,
          CASE WHEN ${hasVector}::boolean THEN NULLIF(${vectorLiteral}, '')::vector ELSE NULL::vector END AS structural_q
      ),
      fts_ranked AS (
        SELECT id, ROW_NUMBER() OVER () AS rank_fts
        FROM (
          SELECT ep.id
          FROM "ExternalProblem" ep
          CROSS JOIN params p
          WHERE numnode(p.tsq) > 0
            AND to_tsvector('english', ep."statement" || ' ' || ep."abstractCore" || ' ' || ep."keyMechanism") @@ p.tsq
            AND (
              p.topic IS NULL
              OR EXISTS (
                SELECT 1 FROM unnest(ep."techniqueTags") AS tag
                WHERE strpos(lower(tag), lower(p.topic)) > 0
              )
              OR strpos(lower(ep.contest), lower(p.topic)) > 0
              OR strpos(lower(ep."abstractCore"), lower(p.topic)) > 0
              OR strpos(lower(ep."keyMechanism"), lower(p.topic)) > 0
            )
            AND (p.elo_min IS NULL OR ep."eloAnchor" >= p.elo_min)
            AND (p.elo_max IS NULL OR ep."eloAnchor" <= p.elo_max)
          ORDER BY ts_rank_cd(
            to_tsvector('english', ep."statement" || ' ' || ep."abstractCore" || ' ' || ep."keyMechanism"),
            p.tsq
          ) DESC, ep."sourceUrl" ASC
          LIMIT 60
        ) fts_hits
      ),
      surface_ranked AS (
        SELECT id, ROW_NUMBER() OVER () AS rank_surface
        FROM (
          SELECT ep.id
          FROM "ExternalProblem" ep
          CROSS JOIN params p
          WHERE p.has_vec
            AND ep."surfaceVec" IS NOT NULL
            AND (
              p.topic IS NULL
              OR EXISTS (
                SELECT 1 FROM unnest(ep."techniqueTags") AS tag
                WHERE strpos(lower(tag), lower(p.topic)) > 0
              )
              OR strpos(lower(ep.contest), lower(p.topic)) > 0
              OR strpos(lower(ep."abstractCore"), lower(p.topic)) > 0
              OR strpos(lower(ep."keyMechanism"), lower(p.topic)) > 0
            )
            AND (p.elo_min IS NULL OR ep."eloAnchor" >= p.elo_min)
            AND (p.elo_max IS NULL OR ep."eloAnchor" <= p.elo_max)
          ORDER BY ep."surfaceVec" <=> p.surface_q
          LIMIT 60
        ) surface_hits
      ),
      structural_ranked AS (
        SELECT id, ROW_NUMBER() OVER () AS rank_structural
        FROM (
          SELECT ep.id
          FROM "ExternalProblem" ep
          CROSS JOIN params p
          WHERE p.has_vec
            AND ep."structuralVec" IS NOT NULL
            AND (
              p.topic IS NULL
              OR EXISTS (
                SELECT 1 FROM unnest(ep."techniqueTags") AS tag
                WHERE strpos(lower(tag), lower(p.topic)) > 0
              )
              OR strpos(lower(ep.contest), lower(p.topic)) > 0
              OR strpos(lower(ep."abstractCore"), lower(p.topic)) > 0
              OR strpos(lower(ep."keyMechanism"), lower(p.topic)) > 0
            )
            AND (p.elo_min IS NULL OR ep."eloAnchor" >= p.elo_min)
            AND (p.elo_max IS NULL OR ep."eloAnchor" <= p.elo_max)
          ORDER BY ep."structuralVec" <=> p.structural_q
          LIMIT 60
        ) structural_hits
      ),
      fused_ids AS (
        SELECT id FROM fts_ranked
        UNION
        SELECT id FROM surface_ranked
        UNION
        SELECT id FROM structural_ranked
      )
      SELECT
        ep.contest,
        ep.year,
        ep.round,
        ep.slot,
        ep."eloAnchor",
        ep."keyMechanism",
        ep."techniqueTags",
        ep."sourceUrl",
        ep."statement",
        ep."abstractCore",
        ep."solution"
      FROM fused_ids c
      JOIN "ExternalProblem" ep ON ep.id = c.id
      LEFT JOIN fts_ranked f ON f.id = c.id
      LEFT JOIN surface_ranked s ON s.id = c.id
      LEFT JOIN structural_ranked st ON st.id = c.id
      ORDER BY (
        COALESCE(1.0 / (60 + f.rank_fts), 0) +
        COALESCE(1.0 / (60 + s.rank_surface), 0) +
        COALESCE(1.5 / (60 + st.rank_structural), 0)
      ) DESC,
      COALESCE(ep."eloAnchor", 2147483647) ASC,
      ep."sourceUrl" ASC
      LIMIT ${args.limit}
    `;
    const results = (Array.isArray(rows) ? rows : [])
      .map((row) => publicRow(row, { includeText: options.includeText === true }))
      .filter((row) => row.sourceUrl && !isSelfReferentialProseGithubUrl(row.sourceUrl));
    return { query: args.text, count: results.length, results };
  } catch (error) {
    console.error('External corpus search failed:', error?.message || error);
    return {
      query: args.text,
      count: 0,
      results: [],
      note: 'External corpus search is unavailable right now.',
    };
  }
}

/**
 * Upsert normalized records by sourceUrl. Scalar columns go through Prisma;
 * pgvector columns are written with raw SQL because Unsupported columns are
 * not part of the generated model input.
 */
export async function upsertExternalProblems(
  db,
  rawRecords,
  { embed = embedExternalTexts, batchSize = 32, dryRun = false, onProgress = null } = {}
) {
  const records = (Array.isArray(rawRecords) ? rawRecords : []).map((raw, index) =>
    normalizeExternalProblemRecord(raw, index)
  );
  if (dryRun) {
    return { processed: records.length, upserted: 0, dryRun: true, records };
  }
  if (!records.length) return { processed: 0, upserted: 0, dryRun: false };
  if (!db?.externalProblem?.upsert || typeof db?.$executeRaw !== 'function') {
    throw new Error('Database client cannot upsert ExternalProblem rows.');
  }
  const size = Math.max(1, Math.min(128, Number(batchSize) || 32));
  let upserted = 0;
  for (let start = 0; start < records.length; start += size) {
    const batch = records.slice(start, start + size);
    const surfaceVectors = await embed(batch.map(externalSurfaceText), { inputType: 'passage' });
    const structuralVectors = await embed(batch.map(externalStructuralText), { inputType: 'passage' });
    if (
      !Array.isArray(surfaceVectors) ||
      surfaceVectors.length !== batch.length ||
      !Array.isArray(structuralVectors) ||
      structuralVectors.length !== batch.length
    ) {
      throw new Error('Embedding batch size did not match the problem batch.');
    }
    for (let index = 0; index < batch.length; index += 1) {
      const row = batch[index];
      const scalar = {
        contest: row.contest,
        year: row.year,
        round: row.round,
        slot: row.slot,
        eloAnchor: row.eloAnchor,
        statement: row.statement,
        answer: row.answer,
        solution: row.solution,
        abstractCore: row.abstractCore,
        keyMechanism: row.keyMechanism,
        techniqueTags: row.techniqueTags,
        solutionStepCount: row.solutionStepCount,
        computationalHeaviness: row.computationalHeaviness,
      };
      const surfaceVector = surfaceVectors[index];
      const structuralVector = structuralVectors[index];
      if (
        !Array.isArray(surfaceVector) ||
        surfaceVector.length !== EXTERNAL_CORPUS_VECTOR_DIMS ||
        !Array.isArray(structuralVector) ||
        structuralVector.length !== EXTERNAL_CORPUS_VECTOR_DIMS
      ) {
        throw new Error(
          `External embedding dimension mismatch for ${row.sourceUrl}: expected ${EXTERNAL_CORPUS_VECTOR_DIMS}.`
        );
      }
      await db.externalProblem.upsert({
        where: { sourceUrl: row.sourceUrl },
        create: { ...scalar, sourceUrl: row.sourceUrl },
        update: scalar,
      });
      await db.$executeRaw`
        UPDATE "ExternalProblem"
        SET "surfaceVec" = ${toPgVectorLiteral(surfaceVector)}::vector,
            "structuralVec" = ${toPgVectorLiteral(structuralVector)}::vector,
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "sourceUrl" = ${row.sourceUrl}
      `;
      upserted += 1;
    }
    if (typeof onProgress === 'function') onProgress({ processed: upserted, total: records.length });
  }
  return { processed: records.length, upserted, dryRun: false };
}

export default {
  EXTERNAL_CORPUS_VECTOR_DIMS,
  EXTERNAL_CORPUS_DEFAULT_MODEL,
  EXTERNAL_CORPUS_SEEDED_PAIRS,
  inferExternalCoreFields,
  externalQueryTerms,
  externalEmbeddingConfig,
  externalSurfaceText,
  externalStructuralText,
  embedExternalTexts,
  embedExternalText,
  toPgVectorLiteral,
  normalizeExternalProblemRecord,
  searchExternalProblems,
  externalProblemSources,
  upsertExternalProblems,
};
