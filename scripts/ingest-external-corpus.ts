#!/usr/bin/env node
// Offline ingestion for the read-only ExternalProblem corpus.
//
// Usage:
//   node scripts/ingest-external-corpus.ts <archive.json | archive.jsonl> [--dry-run] [--limit N] [--batch-size N] [--tag] [--model-tags]
//   node scripts/ingest-external-corpus.ts - < archive.json
//
// Records are structured JSON; LaTeX statement/solution fields are preserved.
// Accepted aliases include latex / statementLatex / problemLatex for statement,
// solutionLatex for solution, answerLatex for answer, source_url, elo_anchor,
// abstract_core, key_mechanism, technique_tags, solution_step_count and
// computational_heaviness. Schema: contest, year, round, sourceUrl and
// statement are required; slot, eloAnchor, answer, solution, abstractCore,
// keyMechanism, techniqueTags, solutionStepCount and computationalHeaviness are
// optional. Rows are normalized and upserted by sourceUrl.
//
// Embeddings use NVIDIA NIM: NVIDIA_NIM_API_KEY is required. The model defaults
// to nvidia/nemotron-3.5-embed-1b, requested at 1024 dimensions to match the
// schema; set EXTERNAL_EMBEDDING_MODEL or EXTERNAL_EMBEDDING_ENDPOINT to override.
// Earlier models (baai/bge-m3, nv-embedqa-e5-v5) reached end of life in 2026.
// The script loads server/.env when present.
// On Node 22 before built-in type stripping, run with `node --experimental-strip-types`.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SCRIPT_DIR, '..');

if (typeof process.loadEnvFile === 'function') {
  for (const candidate of [resolve(ROOT, 'server', '.env'), resolve(ROOT, '.env')]) {
    if (existsSync(candidate)) {
      try {
        process.loadEnvFile(candidate);
      } catch {
        /* keep environment variables from the shell */
      }
      break;
    }
  }
}

const USAGE = `Usage:
  node scripts/ingest-external-corpus.ts <archive.json|archive.jsonl> [--dry-run] [--limit N] [--batch-size N] [--tag] [--model-tags]
  node scripts/ingest-external-corpus.ts - < archive.json

Options:
  --dry-run       validate and normalize records without embeddings or database writes
  --limit N       ingest only the first N records
  --batch-size N  embedding batch size (default 32, max 128)
  --tag           infer hidden technique tags and missing metadata before ingest
  --model-tags    use NVIDIA NIM for technique tagging (implies --tag; skipped in --dry-run)
Environment:
  DATABASE_URL (or RLS_DATABASE_URL through server/.env)
  NVIDIA_NIM_API_KEY
  EXTERNAL_EMBEDDING_MODEL (default nvidia/nemotron-3.5-embed-1b, 1024 dimensions)
  EXTERNAL_EMBEDDING_ENDPOINT (optional override; default NIM base URL + /embeddings)`;

function parseArgs(argv) {
  const options = {
    input: '',
    dryRun: false,
    limit: null,
    batchSize: 32,
    tag: false,
    modelTags: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = String(argv[index] || '');
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--tag') options.tag = true;
    else if (arg === '--model-tags') {
      options.tag = true;
      options.modelTags = true;
    }
    else if (arg === '--limit') options.limit = Number(argv[++index]);
    else if (arg.startsWith('--limit=')) options.limit = Number(arg.slice('--limit='.length));
    else if (arg === '--batch-size') options.batchSize = Number(argv[++index]);
    else if (arg.startsWith('--batch-size=')) options.batchSize = Number(arg.slice('--batch-size='.length));
    else if (arg === '-') options.input = '-';
    else if (arg.startsWith('--')) throw new Error(`Unknown option: ${arg}`);
    else if (!options.input) options.input = arg;
    else throw new Error(`Unexpected argument: ${arg}`);
  }
  return options;
}

function parseArchiveText(text, sourceLabel = 'archive') {
  const raw = String(text || '').replace(/^\uFEFF/, '').trim();
  if (!raw) throw new Error(`${sourceLabel} is empty.`);
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (!lines.length) throw new Error(`${sourceLabel} is not valid JSON.`);
    parsed = lines.map((line, index) => {
      try {
        return JSON.parse(line);
      } catch {
        throw new Error(`${sourceLabel} line ${index + 1} is not valid JSON.`);
      }
    });
  }
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed?.problems)) return parsed.problems;
  if (Array.isArray(parsed?.records)) return parsed.records;
  if (Array.isArray(parsed?.items)) return parsed.items;
  if (parsed && typeof parsed === 'object') return [parsed];
  throw new Error(`${sourceLabel} must be a JSON array or an object with a problems array.`);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return;
  }
  const { externalEmbeddingConfig, upsertExternalProblems } = await import(
    new URL('../server/src/lib/externalCorpus.js', import.meta.url).href
  );

  let rawRecords;
  let sourceLabel;
  if (options.input === '-') {
    rawRecords = parseArchiveText(readFileSync(0, 'utf8'), 'stdin');
    sourceLabel = 'stdin archive';
  } else if (options.input) {
    const inputPath = resolve(process.cwd(), options.input);
    if (!existsSync(inputPath)) throw new Error(`Input file not found: ${inputPath}`);
    rawRecords = parseArchiveText(readFileSync(inputPath, 'utf8'), inputPath);
    sourceLabel = inputPath;
  } else {
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }

  if (options.limit != null) {
    if (!Number.isFinite(options.limit) || options.limit < 1) throw new Error('--limit must be a positive number.');
    rawRecords = rawRecords.slice(0, Math.floor(options.limit));
  }
  console.log(`External corpus ingest: ${rawRecords.length} record(s) from ${sourceLabel}.`);

  if (options.tag) {
    const { tagExternalProblemRecord } = await import(
      new URL('../server/src/lib/problemTechniqueTagger.js', import.meta.url).href
    );
    let callModel = null;
    if (options.modelTags && !options.dryRun) {
      const { callNvidiaNim } = await import(
        new URL('../server/src/lib/nvidiaNimClient.js', import.meta.url).href
      );
      callModel = (request) => callNvidiaNim(request);
    }
    const tagged = [];
    for (let index = 0; index < rawRecords.length; index += 1) {
      const row = await tagExternalProblemRecord(rawRecords[index], {
        useModel: options.modelTags && !options.dryRun,
        callModel,
      });
      tagged.push(row);
      if (options.modelTags && !options.dryRun && (index + 1) % 10 === 0) {
        console.log(`  tagged ${index + 1}/${rawRecords.length}`);
      }
    }
    rawRecords = tagged;
    console.log(`Technique tagging: ${rawRecords.length} record(s) tagged (${options.modelTags && !options.dryRun ? 'NIM + heuristic' : 'heuristic'}).`);
  }

  if (options.dryRun) {
    const result = await upsertExternalProblems(null, rawRecords, { dryRun: true });
    console.log(`Dry run: ${result.processed} record(s) validated; no embeddings requested and no rows written.`);
    for (const row of result.records) {
      console.log(`  - ${row.contest} ${row.year} ${row.round}${row.slot != null ? ` #${row.slot}` : ''} -> ${row.sourceUrl}`);
    }
    return;
  }

  const config = externalEmbeddingConfig();
  if (!config.configured) {
    throw new Error(
      'NVIDIA_NIM_API_KEY is required for corpus embeddings. Set it in server/.env or the shell, then retry (or use --dry-run to validate only).'
    );
  }
  console.log(`Embedding with ${config.model} (${config.dims} dims) via ${config.endpoint}.`);

  const db = (await import(new URL('../server/src/lib/db.js', import.meta.url).href)).default;
  try {
    const result = await upsertExternalProblems(db, rawRecords, {
      batchSize: options.batchSize,
      onProgress: ({ processed, total }) => {
        console.log(`  embedded and upserted ${processed}/${total}`);
      },
    });
    console.log(`External corpus ingest complete: ${result.upserted}/${result.processed} row(s) upserted by sourceUrl.`);
  } finally {
    await db.$disconnect?.().catch(() => {});
  }
}

main().catch((error) => {
  console.error(`External corpus ingest failed: ${error?.message || error}`);
  process.exitCode = 1;
});
