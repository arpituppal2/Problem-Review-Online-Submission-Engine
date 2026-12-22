import { buildRevisionSnapshot, decryptRevisionSnapshot } from './revisionSnapshot.js';

/* Restoring is content-only: stage, archive state and moderation metadata stay
   where they are. The same field list is used for the diff and the new revision
   that records the restore. */
export const REVISION_RESTORE_FIELDS = [
  'latex',
  'solution',
  'answer',
  'notes',
  'sourceNotes',
  'topics',
  'difficulty',
  'subtasks',
  'examType',
];

export function revisionRestoreValues(snapshot) {
  const value = (field) => snapshot?.[field] ?? null;
  return {
    latex: value('latex') ?? '',
    solution: value('solution') ?? '',
    answer: value('answer') ?? '',
    notes: value('notes') ?? '',
    sourceNotes: value('sourceNotes') ?? '',
    topics: Array.isArray(snapshot?.topics) ? snapshot.topics.map((topic) => String(topic)) : [],
    difficulty: value('difficulty'),
    subtasks: value('subtasks'),
    examType: value('examType'),
  };
}

/* Field-level delta between the live record and the selected snapshot. Built
   with the same snapshot format the revision writer uses, so ciphertext and
   legacy plaintext compare on equal terms. */
export function revisionChangesFrom(currentRecord, snapshot) {
  const before = decryptRevisionSnapshot(buildRevisionSnapshot(currentRecord)) || {};
  const changes = {};
  for (const field of REVISION_RESTORE_FIELDS) {
    const oldValue = before[field] ?? null;
    const newValue = snapshot?.[field] ?? null;
    if (JSON.stringify(oldValue) === JSON.stringify(newValue)) continue;
    changes[field] = { old: oldValue, new: newValue };
  }
  return changes;
}
