/**
 * Read-only CLI for the key-corruption audit. The scan itself lives in
 * `lib/keyCorruptionAudit.js` so the owner panel can run the same code without
 * anyone handling production credentials.
 *
 * Usage (from `server/`, so the same .env the API uses is loaded):
 *   node src/scripts/auditKeyCorruption.js                 # summary
 *   node src/scripts/auditKeyCorruption.js --out=./audit    # also write JSON
 *   node src/scripts/auditKeyCorruption.js --min=40         # ignore short keys
 */
import fs from 'node:fs';
import path from 'node:path';
import prisma from '../lib/db.js';
import { buildAuditReport, runKeyCorruptionAudit } from '../lib/keyCorruptionAudit.js';

export { buildAuditReport };

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const hit = args.find((arg) => arg.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const OUT_DIR = flag('out', '');
const MIN_KEY_LENGTH = Number(flag('min', '40')) || 40;

const run = async () => {
  // Decrypting needs the workspace key. Without it every ciphertext field reads
  // as empty, which would report a clean sweep on a fully encrypted database.
  const encrypted = await prisma.problem
    .count({ where: { solutionCiphertext: { not: null } } })
    .catch(() => 0);
  if (encrypted > 0 && !process.env.PROSE_FIELD_ENCRYPTION_KEY) {
    throw new Error(
      `${encrypted} problems are encrypted but PROSE_FIELD_ENCRYPTION_KEY is not set. ` +
        'Point this at the same environment and key the API uses.'
    );
  }

  const report = await runKeyCorruptionAudit(prisma, { minKeyLength: MIN_KEY_LENGTH });

  console.log(JSON.stringify(report.totals, null, 2));
  if (report.duplicateKeys.length) {
    console.log('\nDUPLICATE KEY PAIRS (same answer + solution, different statements):');
    for (const group of report.duplicateKeys.slice(0, 40)) {
      console.log(`  ${group.fingerprint}  ${group.problems.map((p) => p.displayId).join('  /  ')}`);
    }
    if (report.duplicateKeys.length > 40) {
      console.log(`  … ${report.duplicateKeys.length - 40} more`);
    }
  }
  if (report.keySwaps.length) {
    console.log('\nKEY-ONLY REVISIONS (answer/solution changed, statement untouched):');
    for (const swap of report.keySwaps.slice(0, 40)) {
      console.log(
        `  ${swap.displayId} v${swap.version}  user=${swap.userId}  ${new Date(swap.at).toISOString()}`
      );
    }
  }
  if (report.emptiedSolutions.length) {
    console.log('\nSOLUTIONS EMPTIED BY AN EDIT:');
    for (const empty of report.emptiedSolutions.slice(0, 40)) {
      console.log(
        `  ${empty.displayId} v${empty.version}  lost=${empty.lostLength} chars  user=${empty.userId}`
      );
    }
  }

  if (OUT_DIR) {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const file = path.join(OUT_DIR, `key-audit-${stamp}.json`);
    fs.writeFileSync(file, JSON.stringify(report, null, 2));
    console.log(`\nFull report: ${file}`);
  } else {
    console.log('\nRun again with --out=./audit to write the full JSON report.');
  }

  await prisma.$disconnect();
};

run().catch(async (error) => {
  console.error('Audit failed:', error?.message || error);
  await prisma.$disconnect().catch(() => {});
  process.exitCode = 1;
});
