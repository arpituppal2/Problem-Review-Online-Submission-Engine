/**
 * Regrade every problem rating and every solver/author rating from scratch.
 *
 *   npm --prefix server run elo:regrade             # dry run: prints the diff, writes nothing
 *   npm --prefix server run elo:regrade -- --apply  # writes the new values
 *
 * Global on purpose: solver and author ratings span workspaces, so a partial
 * replay would be wrong. Run it with the maintenance gate on, otherwise a
 * review submitted mid-run is overwritten. A JSON report is written to
 * ./elo-regrade-<timestamp>.json either way.
 */
import { writeFileSync } from 'node:fs';
import { privilegedDb as db } from '../lib/db.js';
import { readEncrypted } from '../lib/security.js';
import { regradeAll } from '../lib/eloRegrade.js';

const apply = process.argv.includes('--apply');

const main = async () => {
  const [problemRows, feedbackRows, userRows] = await Promise.all([
    db.problem.findMany({
      select: {
        id: true, displayId: true, authorId: true, difficulty: true, subtasks: true, createdAt: true,
        latex: true, latexCiphertext: true, answer: true, answerCiphertext: true,
        eloRating: true, eloAttempts: true, endorsements: true,
      },
    }),
    db.feedback.findMany({
      select: {
        id: true, problemId: true, userId: true, isEndorsement: true, ratings: true,
        timeSpent: true, hintsUsed: true, createdAt: true, answer: true, answerCiphertext: true,
      },
    }),
    db.user.findMany({ select: { id: true, firstName: true, lastName: true, solverElo: true, authorElo: true } }),
  ]);

  const result = regradeAll({
    problems: problemRows.map((p) => ({
      ...p,
      latex: readEncrypted(p, 'latex', 'latexCiphertext'),
      answer: readEncrypted(p, 'answer', 'answerCiphertext'),
    })),
    feedbacks: feedbackRows.map((f) => ({ ...f, answer: readEncrypted(f, 'answer', 'answerCiphertext') })),
    users: userRows,
  });

  const oldProblem = new Map(problemRows.map((p) => [p.id, p]));
  const oldUser = new Map(userRows.map((u) => [u.id, u]));
  const problemDiffs = result.problems
    .map((p) => ({ id: p.id, code: oldProblem.get(p.id)?.displayId || p.id, from: oldProblem.get(p.id)?.eloRating, to: p.eloRating }))
    .sort((a, b) => Math.abs(b.to - b.from) - Math.abs(a.to - a.from));
  const userDiffs = result.users
    .filter((u) => oldUser.has(u.id))
    .map((u) => {
      const o = oldUser.get(u.id);
      return { id: u.id, name: [o.firstName, o.lastName].filter(Boolean).join(' '), solver: [o.solverElo, u.solverElo], author: [o.authorElo, u.authorElo] };
    });

  console.log(`${apply ? 'APPLY' : 'DRY RUN'}: ${result.problems.length} problems, ${userDiffs.length} users`);
  console.log(`Reviews graded: ${result.counts.graded} (${JSON.stringify(result.counts.byVerdict)}), ungraded: ${result.counts.ungraded}`);
  console.log('\nLargest problem changes:');
  for (const d of problemDiffs.slice(0, 15)) console.log(`  ${d.code.padEnd(12)} ${d.from} -> ${d.to}`);
  console.log('\nPeople:');
  for (const u of userDiffs) console.log(`  ${(u.name || u.id).padEnd(28)} solver ${u.solver[0]} -> ${u.solver[1]}   author ${u.author[0]} -> ${u.author[1]}`);

  const reportPath = `elo-regrade-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  writeFileSync(reportPath, JSON.stringify({ apply, counts: result.counts, problems: problemDiffs, users: userDiffs }, null, 2));
  console.log(`\nReport: ${reportPath}`);

  if (!apply) {
    console.log('Nothing written. Re-run with --apply to save.');
    return;
  }

  const writes = [
    ...result.problems.map(({ id, ...data }) => db.problem.update({ where: { id }, data })),
    ...result.users.filter((u) => oldUser.has(u.id)).map(({ id, ...data }) => db.user.update({ where: { id }, data })),
  ];
  for (let i = 0; i < writes.length; i += 100) await db.$transaction(writes.slice(i, i + 100));
  console.log(`Wrote ${writes.length} rows.`);
};

main()
  .catch((err) => {
    console.error('Regrade failed:', err);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
