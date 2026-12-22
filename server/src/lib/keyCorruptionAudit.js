/**
 * Platform-wide audit for problems wearing another problem's key.
 *
 * A problem can end up with an answer and solution that belong to a different
 * problem while its statement is untouched. Nothing in the write path can do
 * that, so the corruption arrived from a save that carried the wrong key. This
 * module finds the damage without ever writing, and without returning the text
 * of a solution: callers get ids, lengths and actors, which is what an owner
 * needs to act and what keeps a diagnostic route from becoming a leak.
 *
 * Four independent signals:
 *
 *   A. DUPLICATE KEY   the same (answer, solution) pair on two or more problems
 *                      whose statements differ. One of them is wearing the
 *                      other's key.
 *   B. KEY SWAP        a revision changed answer and/or solution while the
 *                      statement stayed byte-identical.
 *   C. KEY DELETED     a revision emptied a previously non-empty solution.
 *   D. NO HISTORY      the problem has no revisions, so nothing can be restored.
 */
import crypto from 'node:crypto';
import { readEncrypted } from './security.js';

const PAGE = 500;
export const DEFAULT_MIN_KEY_LENGTH = 40;

const normalize = (value) => String(value ?? '').replace(/\r\n/g, '\n').trim();

const fingerprint = (answer, solution) =>
  crypto
    .createHash('sha256')
    .update(`${normalize(answer)}\u0000${normalize(solution)}`)
    .digest('hex')
    .slice(0, 20);

const hasDelta = (delta) => delta && typeof delta === 'object' && ('old' in delta || 'new' in delta);

const pageAll = async (model, { orderBy, select }) => {
  const rows = [];
  for (let skip = 0; ; skip += PAGE) {
    const page = await model.findMany({ orderBy, skip, take: PAGE, select });
    if (!page.length) {
      rows.push(...page);
      break;
    }
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows;
};

export function buildAuditReport(problems, revisions, { minKeyLength = DEFAULT_MIN_KEY_LENGTH } = {}) {
  const organizations = new Map();
  for (const problem of problems) {
    if (problem.organizationName) organizations.set(problem.organizationId, problem.organizationName);
  }
  const byId = new Map(problems.map((problem) => [problem.id, problem]));
  const withHistory = new Set(revisions.map((revision) => revision.problemId));
  const orgName = (id) => organizations.get(id) || null;

  // A. duplicate key pairs
  const groups = new Map();
  for (const problem of problems) {
    if (problem.solution.length < minKeyLength) continue;
    const key = fingerprint(problem.answer, problem.solution);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(problem);
  }
  const duplicateKeys = [...groups.entries()]
    .filter(([, members]) => {
      if (members.length < 2) return false;
      return new Set(members.map((member) => member.latex)).size > 1;
    })
    .map(([key, members]) => ({
      fingerprint: key,
      problems: members.map((member) => ({
        id: member.id,
        displayId: member.displayId,
        organizationId: member.organizationId,
        organizationName: orgName(member.organizationId),
        authorId: member.authorId,
        statementLength: member.latex.length,
        solutionLength: member.solution.length,
        answer: member.answer,
      })),
    }));

  // B. key-only revisions, C. emptied solutions
  const keySwaps = [];
  const emptiedSolutions = [];
  for (const revision of revisions) {
    const changes = revision.changes || {};
    const problem = byId.get(revision.problemId);
    if (!problem) continue;

    const solutionDelta = changes.solution;
    const answerDelta = changes.answer;
    const latexDelta = changes.latex;
    const latexUntouched =
      !hasDelta(latexDelta) ||
      (latexDelta.old != null && latexDelta.new != null && latexDelta.old === latexDelta.new);

    if ((hasDelta(solutionDelta) || hasDelta(answerDelta)) && latexUntouched) {
      keySwaps.push({
        problemId: revision.problemId,
        displayId: problem.displayId,
        organizationId: problem.organizationId,
        organizationName: orgName(problem.organizationId),
        version: revision.version,
        userId: revision.userId,
        at: revision.createdAt,
        solutionChanged: hasDelta(solutionDelta),
        answerChanged: hasDelta(answerDelta),
        newAnswer: hasDelta(answerDelta) ? normalize(answerDelta.new).slice(0, 40) : null,
      });
    }

    if (hasDelta(solutionDelta)) {
      const before = normalize(solutionDelta.old);
      const after = normalize(solutionDelta.new);
      if (before.length >= minKeyLength && after.length === 0) {
        emptiedSolutions.push({
          problemId: revision.problemId,
          displayId: problem.displayId,
          organizationId: problem.organizationId,
          organizationName: orgName(problem.organizationId),
          version: revision.version,
          userId: revision.userId,
          at: revision.createdAt,
          lostLength: before.length,
        });
      }
    }
  }

  // D. problems with no restorable history
  const noHistory = problems
    .filter((problem) => !withHistory.has(problem.id))
    .map((problem) => ({
      id: problem.id,
      displayId: problem.displayId,
      organizationId: problem.organizationId,
      organizationName: orgName(problem.organizationId),
      createdAt: problem.createdAt,
    }));

  return {
    generatedAt: new Date().toISOString(),
    totals: {
      problems: problems.length,
      organizations: new Set(problems.map((problem) => problem.organizationId)).size,
      revisions: revisions.length,
      duplicateKeyGroups: duplicateKeys.length,
      keySwapRevisions: keySwaps.length,
      emptiedSolutions: emptiedSolutions.length,
      problemsWithoutHistory: noHistory.length,
    },
    duplicateKeys: duplicateKeys.slice(0, 200),
    keySwaps: keySwaps.slice(0, 200),
    emptiedSolutions: emptiedSolutions.slice(0, 200),
    noHistory: noHistory.slice(0, 200),
  };
}

export async function runKeyCorruptionAudit(db, { minKeyLength = DEFAULT_MIN_KEY_LENGTH } = {}) {
  const [problems, revisions, organizations] = await Promise.all([
    pageAll(db.problem, {
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        displayId: true,
        organizationId: true,
        authorId: true,
        latex: true,
        latexCiphertext: true,
        solution: true,
        solutionCiphertext: true,
        answer: true,
        answerCiphertext: true,
        createdAt: true,
      },
    }),
    pageAll(db.problemRevision, {
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        problemId: true,
        version: true,
        userId: true,
        changes: true,
        createdAt: true,
      },
    }),
    db.organization.findMany({ select: { id: true, name: true } }),
  ]);

  const names = new Map(organizations.map((organization) => [organization.id, organization.name]));
  const decrypted = problems.map((problem) => ({
    id: problem.id,
    displayId: problem.displayId || problem.id,
    organizationId: problem.organizationId,
    organizationName: names.get(problem.organizationId) || null,
    authorId: problem.authorId,
    createdAt: problem.createdAt,
    latex: normalize(readEncrypted(problem, 'latex', 'latexCiphertext', '')),
    solution: normalize(readEncrypted(problem, 'solution', 'solutionCiphertext', '')),
    answer: normalize(readEncrypted(problem, 'answer', 'answerCiphertext', '')),
  }));

  return buildAuditReport(decrypted, revisions, { minKeyLength });
}
