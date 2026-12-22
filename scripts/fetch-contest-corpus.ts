#!/usr/bin/env node
// Fetch official contest problem/solution sets from a manifest and write a
// normalized archive for scripts/ingest-external-corpus.ts.
//
// Usage:
//   node scripts/fetch-contest-corpus.ts <manifest.json> --out <archive.json> [options]
//
// The manifest lists official public pages/PDFs/TeX files. The fetcher checks
// robots.txt, rate-limits requests, caps response size and records provenance
// in sourceUrl. It never bypasses logins or paywalls and never invents missing
// statements, answers or solutions. Use only sources whose terms allow reuse.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
  node scripts/fetch-contest-corpus.ts <manifest.json> --out <archive.json> [options]

Options:
  --out PATH          write the normalized archive JSON here (required unless --dry-run)
  --dry-run           fetch and parse, print a summary, write no file
  --limit N           process only the first N manifest sources
  --delay-ms N        delay between requests (default 1500)
  --max-bytes N       maximum response size per request (default 20000000)
  --no-robots         skip robots.txt checks (use only when you have permission)
  --no-tag            do not infer technique tags or metadata
  --model-tags        use NVIDIA NIM to tag records (requires NVIDIA_NIM_API_KEY)
  --help              show this help

Manifest shape:
  {
    "sources": [
      {
        "contest": "Official Contest Name",
        "year": 2025,
        "round": "Round 1",
        "format": "html" | "pdf" | "tex" | "text",
        "problemUrl": "https://official.example/problems",
        "solutionUrl": "https://official.example/solutions",
        "sourceUrl": "https://official.example/problems",
        "allowedHosts": ["official.example"],
        "license": "optional note"
      }
    ]
  }

Next step:
  npm run corpus:ingest -- <archive.json> --tag`;

function parseArgs(argv) {
  const options = {
    manifest: '',
    out: '',
    dryRun: false,
    limit: null,
    delayMs: 1500,
    maxBytes: 20 * 1024 * 1024,
    checkRobots: true,
    tag: true,
    modelTags: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = String(argv[index] || '');
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--no-robots') options.checkRobots = false;
    else if (arg === '--no-tag') options.tag = false;
    else if (arg === '--model-tags') {
      options.modelTags = true;
      options.tag = true;
    } else if (arg === '--out') options.out = String(argv[++index] || '');
    else if (arg.startsWith('--out=')) options.out = arg.slice('--out='.length);
    else if (arg === '--limit') options.limit = Number(argv[++index]);
    else if (arg.startsWith('--limit=')) options.limit = Number(arg.slice('--limit='.length));
    else if (arg === '--delay-ms') options.delayMs = Number(argv[++index]);
    else if (arg.startsWith('--delay-ms=')) options.delayMs = Number(arg.slice('--delay-ms='.length));
    else if (arg === '--max-bytes') options.maxBytes = Number(argv[++index]);
    else if (arg.startsWith('--max-bytes=')) options.maxBytes = Number(arg.slice('--max-bytes='.length));
    else if (arg.startsWith('--')) throw new Error(`Unknown option: ${arg}`);
    else if (!options.manifest) options.manifest = arg;
    else throw new Error(`Unexpected argument: ${arg}`);
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return;
  }
  if (!options.manifest) throw new Error('A manifest JSON path is required.');
  if (!options.dryRun && !options.out) throw new Error('--out is required unless --dry-run is set.');
  if (options.limit != null && (!Number.isFinite(options.limit) || options.limit < 1)) {
    throw new Error('--limit must be a positive number.');
  }
  if (!Number.isFinite(options.delayMs) || options.delayMs < 0) {
    throw new Error('--delay-ms must be zero or a positive number.');
  }
  if (!Number.isFinite(options.maxBytes) || options.maxBytes < 1) {
    throw new Error('--max-bytes must be a positive number.');
  }

  const manifestPath = resolve(process.cwd(), options.manifest);
  if (!existsSync(manifestPath)) throw new Error(`Manifest not found: ${manifestPath}`);
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    throw new Error(`Manifest is not valid JSON: ${error?.message || error}`);
  }

  const { collectContestArchive } = await import(
    new URL('../server/src/lib/contestArchiveFetcher.js', import.meta.url).href
  );
  const { tagExternalProblemRecord } = await import(
    new URL('../server/src/lib/problemTechniqueTagger.js', import.meta.url).href
  );
  let callModel = null;
  if (options.modelTags) {
    const { callNvidiaNim } = await import(
      new URL('../server/src/lib/nvidiaNimClient.js', import.meta.url).href
    );
    callModel = (request) => callNvidiaNim(request);
  }

  console.log(`Contest corpus fetch: ${manifestPath}`);
  const result = await collectContestArchive(manifest, {
    limit: options.limit,
    delayMs: options.delayMs,
    maxBytes: options.maxBytes,
    checkRobots: options.checkRobots,
    onProgress: ({ index, total, source, records }) => {
      console.log(`  [${index}/${total}] ${source.contest} ${source.year} ${source.round}: ${records} record(s)`);
    },
  });

  let records = result.records;
  if (options.tag) {
    const tagged = [];
    for (let index = 0; index < records.length; index += 1) {
      const record = records[index];
      const row = await tagExternalProblemRecord(record, {
        useModel: options.modelTags && !options.dryRun,
        callModel,
      });
      tagged.push(row);
      if (options.modelTags && !options.dryRun && (index + 1) % 10 === 0) {
        console.log(`  tagged ${index + 1}/${records.length}`);
      }
    }
    records = tagged;
  }

  for (const error of result.errors) {
    console.error(`  skipped ${error.source}: ${error.message}`);
  }
  console.log(
    `Fetched ${result.sources} source(s), ${result.requests} request(s), ${records.length} record(s), ${result.errors.length} error(s).`
  );

  if (options.dryRun) {
    console.log('Dry run: no archive file written.');
    for (const row of records.slice(0, 5)) {
      console.log(
        `  - ${row.contest} ${row.year} ${row.round} #${row.slot} -> ${row.sourceUrl} [${(row.techniqueTags || []).join(', ') || 'untagged'}]`
      );
    }
    if (result.errors.length) process.exitCode = 1;
    return;
  }

  const outPath = resolve(process.cwd(), options.out);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(records, null, 2)}\n`, 'utf8');
  console.log(`Wrote ${records.length} record(s) to ${outPath}.`);
  if (result.errors.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Contest corpus fetch failed: ${error?.message || error}`);
  process.exitCode = 1;
});
