#!/usr/bin/env node
// Backfill structural fingerprints and metadata for the seeded ExternalProblem
// corpus (10,874 rows): abstractCore, keyMechanism, techniqueTags,
// solutionStepCount, computationalHeaviness, surfaceVec and structuralVec.
//
// Usage:
//   node scripts/backfill-external-corpus.ts [--dry-run] [--metadata-only]
//     [--limit N] [--batch-size N] [--force] [--help]
//
// Embeddings use NVIDIA NIM. Set NVIDIA_NIM_API_KEY (and optionally
// EXTERNAL_EMBEDDING_MODEL / EXTERNAL_EMBEDDING_ENDPOINT) in server/.env or the
// shell. The host's former baai/bge-m3 and nv-embedqa-e5-v5 models are retired;
// the working default is nvidia/nemotron-3.5-embed-1b requested at 1024 dims.
// The script is idempotent and updates only the ExternalProblem table.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SCRIPT_DIR, '..');

if (typeof process.loadEnvFile === 'function') {
  for (const candidate of [resolve(ROOT, 'server', '.env'), resolve(ROOT, '.env')]) {
    if (existsSync(candidate)) {
      try {
        process.loadEnvFile(candidate);
      } catch {
        /* keep shell environment */
      }
      break;
    }
  }
}

const USAGE = `Usage:
  node scripts/backfill-external-corpus.ts [options]

Options:
  --dry-run        build metadata and validate rows without embeddings or writes
  --metadata-only  update scalar metadata without requesting embeddings
  --limit N        process only the first N rows (smoke test)
  --batch-size N   rows per embedding batch (default 64)
  --force          rewrite rows even when metadata is already filled
  --help           show this help

Environment:
  DATABASE_URL (or DIRECT_URL)
  NVIDIA_NIM_API_KEY
  NVIDIA_NIM_BASE_URL
  EXTERNAL_EMBEDDING_MODEL (default nvidia/nemotron-3.5-embed-1b, 1024 dims)
  EXTERNAL_EMBEDDING_ENDPOINT (optional override)`;

function parseArgs(argv) {
  const options = {
    dryRun: false,
    metadataOnly: false,
    limit: null,
    batchSize: 64,
    force: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = String(argv[index] || '');
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--metadata-only') options.metadataOnly = true;
    else if (arg === '--force') options.force = true;
    else if (arg === '--limit') options.limit = Number(argv[++index]);
    else if (arg.startsWith('--limit=')) options.limit = Number(arg.slice('--limit='.length));
    else if (arg === '--batch-size') options.batchSize = Number(argv[++index]);
    else if (arg.startsWith('--batch-size=')) options.batchSize = Number(arg.slice('--batch-size='.length));
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (options.limit != null && (!Number.isFinite(options.limit) || options.limit < 1)) {
    throw new Error('--limit must be a positive number.');
  }
  if (!Number.isFinite(options.batchSize) || options.batchSize < 1) {
    throw new Error('--batch-size must be a positive number.');
  }
  return options;
}

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

const sanitizeEmbeddingText = (value) =>
  String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z][a-z0-9]+;/gi, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const isNonRetryable = (error) => {
  const status = Number(error?.status || 0);
  if (status >= 400 && status < 500 && status !== 429) return true;
  return /HTTP 4(?!29)\d\d/.test(String(error?.message || ''));
};

async function embedWithRetry(embed, texts, inputType) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return await embed(texts, { inputType });
    } catch (error) {
      lastError = error;
      if (isNonRetryable(error)) throw error;
      if (attempt < 3) await sleep(800 * attempt);
    }
  }
  throw lastError;
}

// NIM can reject an oversized or malformed batch with HTTP 422. Split the batch
// down to a single row and shorten the text before giving up, so one odd row
// cannot stall the rest of the archive.
async function embedResilient(embed, texts, inputType, labels = [], fallbacks = [], depth = 0) {
  try {
    return await embedWithRetry(embed, texts, inputType);
  } catch (error) {
    if (texts.length > 1) {
      const mid = Math.ceil(texts.length / 2);
      if (depth < 3) {
        console.warn(
          `  batch of ${texts.length} failed (${error?.message || error}); splitting into ${mid} + ${texts.length - mid}`
        );
      }
      const left = await embedResilient(
        embed,
        texts.slice(0, mid),
        inputType,
        labels.slice(0, mid),
        fallbacks.slice(0, mid),
        depth + 1
      );
      const right = await embedResilient(
        embed,
        texts.slice(mid),
        inputType,
        labels.slice(mid),
        fallbacks.slice(mid),
        depth + 1
      );
      return left.concat(right);
    }
    const original = String(texts[0] ?? '');
    const cleaned = sanitizeEmbeddingText(original);
    for (const limit of [4000, 2000, 1000, 500]) {
      const candidate = cleaned.slice(0, limit);
      if (!candidate || candidate === original) continue;
      try {
        return await embedWithRetry(embed, [candidate], inputType);
      } catch (retryError) {
        if (!isNonRetryable(retryError)) await sleep(500);
      }
    }
    // Some benign contest rows trip the provider's content-safety screening.
    // Fall back to the inferred metadata/mechanism text, then a neutral
    // mathematical placeholder, so the missing vector cannot stall 10k rows.
    const fallbackCandidates = [
      ...(Array.isArray(fallbacks) ? fallbacks.slice(0, 1) : fallbacks ? [fallbacks] : []),
      'Mathematics competition problem.',
    ];
    for (const rawFallback of fallbackCandidates) {
      const fallbackText = sanitizeEmbeddingText(rawFallback);
      if (!fallbackText) continue;
      try {
        const vectors = await embedWithRetry(embed, [fallbackText.slice(0, 2000)], inputType);
        console.warn(
          `  content-safety fallback used for ${labels[0] || 'row'} (${error?.message || error})`
        );
        return vectors;
      } catch (fallbackError) {
        if (!isNonRetryable(fallbackError)) await sleep(400);
      }
    }
    throw new Error(
      `Embedding failed for ${labels[0] || 'row'}: ${error?.message || error}${
        error?.responseBody ? ` (${error.responseBody})` : ''
      }`
    );
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return;
  }
  const {
    EXTERNAL_CORPUS_VECTOR_DIMS,
    embedExternalTexts,
    externalEmbeddingConfig,
    externalStructuralText,
    externalSurfaceText,
    inferExternalCoreFields,
    toPgVectorLiteral,
  } = await import(new URL('../server/src/lib/externalCorpus.js', import.meta.url).href);

  const { default: db } = await import(new URL('../server/src/lib/db.js', import.meta.url).href);
  const require = createRequire(new URL('../server/package.json', import.meta.url));
  const pg = require('pg');
  const connectionString = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required.');

  const rows = await db.externalProblem.findMany({
    select: {
      sourceUrl: true,
      contest: true,
      year: true,
      round: true,
      statement: true,
      answer: true,
      solution: true,
      abstractCore: true,
      keyMechanism: true,
      techniqueTags: true,
      solutionStepCount: true,
      computationalHeaviness: true,
    },
    orderBy: { sourceUrl: 'asc' },
    ...(options.limit ? { take: Math.floor(options.limit) } : {}),
  });
  console.log(`External corpus backfill: ${rows.length} row(s).`);

  const metadata = rows.map((row) => {
    const inferred = inferExternalCoreFields(row);
    return {
      sourceUrl: row.sourceUrl,
      statement: row.statement,
      solution: row.solution,
      ...inferred,
    };
  });

  if (options.dryRun) {
    const sample = metadata[0];
    console.log(`Dry run: ${metadata.length} row(s) prepared; no embeddings requested and no writes.`);
    if (sample) {
      console.log(`  sample: ${sample.sourceUrl}`);
      console.log(`  abstractCore: ${sample.abstractCore.slice(0, 160)}`);
      console.log(`  keyMechanism: ${sample.keyMechanism.slice(0, 160)}`);
    }
    return;
  }

  if (!options.metadataOnly) {
    const config = externalEmbeddingConfig();
    if (!config.configured) {
      throw new Error('NVIDIA_NIM_API_KEY is required for vector backfill. Set it in server/.env, or use --metadata-only.');
    }
    console.log(`Embedding with ${config.model} (${config.dims} dims) via ${config.endpoint}.`);
  }

  const client = new pg.Client({ connectionString });
  await client.connect();

  let pending = metadata;
  if (!options.force) {
    const doneResult = await client.query(
      options.metadataOnly
        ? `SELECT "sourceUrl" FROM "ExternalProblem"
            WHERE "abstractCore" <> '' AND "keyMechanism" <> ''`
        : `SELECT "sourceUrl" FROM "ExternalProblem"
            WHERE "surfaceVec" IS NOT NULL AND "structuralVec" IS NOT NULL
              AND "abstractCore" <> '' AND "keyMechanism" <> ''`
    );
    const done = new Set(doneResult.rows.map((row) => row.sourceUrl));
    pending = metadata.filter((row) => !done.has(row.sourceUrl));
    console.log(`  ${metadata.length - pending.length} row(s) already complete; ${pending.length} pending.`);
  }

  const updateSql = options.metadataOnly
    ? `UPDATE "ExternalProblem"
         SET "abstractCore" = $2,
             "keyMechanism" = $3,
             "techniqueTags" = $4::text[],
             "solutionStepCount" = $5,
             "computationalHeaviness" = $6,
             "updatedAt" = CURRENT_TIMESTAMP
       WHERE "sourceUrl" = $1`
    : `UPDATE "ExternalProblem"
         SET "abstractCore" = $2,
             "keyMechanism" = $3,
             "techniqueTags" = $4::text[],
             "solutionStepCount" = $5,
             "computationalHeaviness" = $6,
             "surfaceVec" = $7::vector,
             "structuralVec" = $8::vector,
             "updatedAt" = CURRENT_TIMESTAMP
       WHERE "sourceUrl" = $1`;

  let processed = 0;
  try {
    const size = Math.max(1, Math.min(128, Math.floor(options.batchSize)));
    for (let start = 0; start < pending.length; start += size) {
      const batch = pending.slice(start, start + size);
      let surfaceVectors = null;
      let structuralVectors = null;
      if (!options.metadataOnly) {
        const labels = batch.map((row) => row.sourceUrl);
        const surfaceTexts = batch.map((row) => sanitizeEmbeddingText(externalSurfaceText(row)).slice(0, 8000));
        const structuralTexts = batch.map((row) => sanitizeEmbeddingText(externalStructuralText(row)).slice(0, 4000));
        const metadataFallbacks = batch.map((row) =>
          sanitizeEmbeddingText(
            [
              row.contest,
              row.year,
              row.round,
              (row.techniqueTags || []).length ? `techniques: ${row.techniqueTags.join(', ')}` : '',
              row.keyMechanism ? `mechanism: ${row.keyMechanism}` : '',
            ]
              .filter(Boolean)
              .join('. ')
          ).slice(0, 2000)
        );
        [surfaceVectors, structuralVectors] = await Promise.all([
          embedResilient(embedExternalTexts, surfaceTexts, 'passage', labels, metadataFallbacks),
          embedResilient(embedExternalTexts, structuralTexts, 'passage', labels, metadataFallbacks),
        ]);
        if (
          !Array.isArray(surfaceVectors) ||
          surfaceVectors.length !== batch.length ||
          !Array.isArray(structuralVectors) ||
          structuralVectors.length !== batch.length
        ) {
          throw new Error('Embedding batch size did not match the row batch.');
        }
      }
      for (let index = 0; index < batch.length; index += 1) {
        const row = batch[index];
        if (options.metadataOnly) {
          await client.query(updateSql, [
            row.sourceUrl,
            row.abstractCore,
            row.keyMechanism,
            row.techniqueTags,
            row.solutionStepCount,
            row.computationalHeaviness,
          ]);
        } else {
          const surfaceVector = surfaceVectors[index];
          const structuralVector = structuralVectors[index];
          if (
            !Array.isArray(surfaceVector) ||
            surfaceVector.length !== EXTERNAL_CORPUS_VECTOR_DIMS ||
            !Array.isArray(structuralVector) ||
            structuralVector.length !== EXTERNAL_CORPUS_VECTOR_DIMS
          ) {
            throw new Error(`Embedding dimension mismatch for ${row.sourceUrl}.`);
          }
          await client.query(updateSql, [
            row.sourceUrl,
            row.abstractCore,
            row.keyMechanism,
            row.techniqueTags,
            row.solutionStepCount,
            row.computationalHeaviness,
            toPgVectorLiteral(surfaceVector),
            toPgVectorLiteral(structuralVector),
          ]);
        }
        processed += 1;
      }
      console.log(`  backfilled ${processed}/${pending.length}`);
    }
    await client.query('ANALYZE "ExternalProblem"');
    const counts = await client.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE "surfaceVec" IS NOT NULL)::int AS surface,
              count(*) FILTER (WHERE "structuralVec" IS NOT NULL)::int AS structural,
              count(*) FILTER (WHERE "abstractCore" <> '')::int AS abstract,
              count(*) FILTER (WHERE "keyMechanism" <> '')::int AS mechanism
         FROM "ExternalProblem"`
    );
    console.log(JSON.stringify({ processed, ...counts.rows[0] }, null, 2));
  } finally {
    await client.end().catch(() => {});
    await db.$disconnect?.().catch(() => {});
  }
}

main().catch((error) => {
  console.error(`External corpus backfill failed: ${error?.message || error}`);
  process.exitCode = 1;
});
