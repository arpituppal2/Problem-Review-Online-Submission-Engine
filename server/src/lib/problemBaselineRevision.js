import { buildRevisionSnapshot, revisionContentHash } from './revisionSnapshot.js';

// Marker on the first revision of a problem. History uses it to show the
// problem as it was written, and to distinguish that baseline from the first
// later edit (which, on older records, has no version before it).
export const CREATED_REVISION_KIND = 'created';

/**
 * Record version 1 for a freshly created problem.
 *
 * Revisions used to start at the first edit, so a problem's original statement
 * and key never appeared in history and could not be restored. The baseline is
 * best-effort: a failed snapshot must never undo the create itself.
 *
 * @param {object} prisma
 * @param {object} problem a Problem row including the secure ciphertext fields
 * @param {string} userId
 * @returns {Promise<object|null>}
 */
export const recordCreatedRevision = async (prisma, problem, userId) => {
  if (!problem?.id || !userId || !prisma?.problemRevision?.create) return null;
  const snapshot = buildRevisionSnapshot(problem);
  return prisma.problemRevision.create({
    data: {
      problemId: problem.id,
      userId,
      changes: { _meta: { kind: CREATED_REVISION_KIND, message: 'Created problem' } },
      snapshot,
      contentHash: revisionContentHash(snapshot),
      version: 1,
    },
  });
};
