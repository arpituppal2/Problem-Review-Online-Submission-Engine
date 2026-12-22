#!/usr/bin/env node
// Backfill hidden technique tags on workspace Problem rows.
//
// Usage:
//   node scripts/tag-problem-techniques.ts [--org <id>] [--limit N] [--dry-run] [--force] [--model]
//
// Hidden tags are internal formulas/theorems (Vieta's Formulas, Power of a
// Point, Lifting the Exponent, ...). They are stored in Problem.hiddenTags and
// returned only to Scout tools; the public problem API strips them. The script
// uses deterministic keyword inference by default and can call NVIDIA NIM with
// --model for richer tags. It never changes public topics, difficulty or text.

import { existsSync } from 'node:fs';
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
  node scripts/tag-problem-techniques.ts [options]

Options:
  --org ID       only tag problems in this organization
  --limit N      stop after scanning N problems
  --dry-run      print inferred tags without writing to the database
  --force        re-tag problems that already have hiddenTags
  --model        use NVIDIA NIM for tagging (requires NVIDIA_NIM_API_KEY)
  --help         show this help

Environment:
  DATABASE_URL (or RLS_DATABASE_URL through server/.env)
  NVIDIA_NIM_API_KEY (only with --model)`;

function parseArgs(argv) {
  const options = {
    org: '',
    limit: null,
    dryRun: false,
    force: false,
    model: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = String(argv[index] || '');
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--force') options.force = true;
    else if (arg === '--model') options.model = true;
    else if (arg === '--org') options.org = String(argv[++index] || '');
    else if (arg.startsWith('--org=')) options.org = arg.slice('--org='.length);
    else if (arg === '--limit') options.limit = Number(argv[++index]);
    else if (arg.startsWith('--limit=')) options.limit = Number(arg.slice('--limit='.length));
    else if (arg.startsWith('--')) throw new Error(`Unknown option: ${arg}`);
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
  if (options.limit != null && (!Number.isFinite(options.limit) || options.limit < 1)) {
    throw new Error('--limit must be a positive number.');
  }

  const [{ default: db }, { readEncrypted }, { tagTenantProblemRecord }, { normalizeHiddenTags }] =
    await Promise.all([
      import(new URL('../server/src/lib/db.js', import.meta.url).href),
      import(new URL('../server/src/lib/security.js', import.meta.url).href),
      import(new URL('../server/src/lib/problemTechniqueTagger.js', import.meta.url).href),
      import(new URL('../server/src/lib/mathTechniqueTags.js', import.meta.url).href),
    ]);

  let callModel = null;
  if (options.model) {
    const { callNvidiaNim } = await import(
      new URL('../server/src/lib/nvidiaNimClient.js', import.meta.url).href
    );
    callModel = (request) => callNvidiaNim(request);
  }

  const where = options.org ? { organizationId: options.org } : {};
  const batchSize = 100;
  const maxScan = options.limit != null ? Math.floor(options.limit) : Infinity;
  let scanned = 0;
  let updated = 0;
  let skipped = 0;
  let failed = 0;
  const samples = [];

  try {
    for (let skip = 0; skip < maxScan; skip += batchSize) {
      const take = Math.min(batchSize, maxScan - skip);
      const rows = await db.problem.findMany({
        where,
        select: {
          id: true,
          organizationId: true,
          displayId: true,
          latex: true,
          latexCiphertext: true,
          solution: true,
          solutionCiphertext: true,
          answer: true,
          answerCiphertext: true,
          topics: true,
          difficulty: true,
          hiddenTags: true,
        },
        orderBy: { createdAt: 'asc' },
        skip,
        take,
      });
      if (!Array.isArray(rows) || !rows.length) break;

      for (const row of rows) {
        scanned += 1;
        const existing = normalizeHiddenTags(row.hiddenTags);
        if (existing.length && !options.force) {
          skipped += 1;
          continue;
        }
        const statement = readEncrypted(row, 'latex', 'latexCiphertext', '');
        const solution = readEncrypted(row, 'solution', 'solutionCiphertext', '');
        const answer = readEncrypted(row, 'answer', 'answerCiphertext', '');
        try {
          const result = await tagTenantProblemRecord(
            { ...row, statement, solution, answer },
            { useModel: options.model && !options.dryRun, callModel }
          );
          const hiddenTags = normalizeHiddenTags(result.hiddenTags);
          if (samples.length < 10) {
            samples.push({
              code: row.displayId || row.id,
              hiddenTags,
              source: result.taggingSource,
              ...(result.taggingWarning ? { warning: result.taggingWarning } : {}),
            });
          }
          if (options.dryRun) {
            updated += 1;
            continue;
          }
          if (JSON.stringify(hiddenTags) !== JSON.stringify(existing)) {
            await db.problem.update({
              where: { id: row.id },
              data: { hiddenTags },
            });
            updated += 1;
          } else {
            skipped += 1;
          }
        } catch (error) {
          failed += 1;
          console.error(`  failed ${row.displayId || row.id}: ${error?.message || error}`);
        }
      }
      if (rows.length < take) break;
    }
  } finally {
    await db.$disconnect?.().catch(() => {});
  }

  console.log(
    `Hidden technique tags: scanned ${scanned}, ${options.dryRun ? 'would update' : 'updated'} ${updated}, skipped ${skipped}, failed ${failed}.`
  );
  for (const sample of samples) {
    console.log(
      `  - ${sample.code}: ${sample.hiddenTags.join(', ') || '(none)'} [${sample.source}]${sample.warning ? ` (${sample.warning})` : ''}`
    );
  }
  if (failed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Hidden technique tag backfill failed: ${error?.message || error}`);
  process.exitCode = 1;
});
