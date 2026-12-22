import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi } from 'vitest';
import {
  buildRevisionSnapshot,
  decryptRevisionSnapshot,
  revisionContentHash,
} from '../lib/revisionSnapshot.js';
import {
  approvalProjection,
  applyEndorsementApproval,
  checkPinApproval,
  clearApprovalForFeedback,
} from '../lib/problemApproval.js';

const fakeDb = ({ latest = null, candidate = null, problem = null, approvedFeedbackId = null } = {}) => {
  const db = {
    latest,
    candidate,
    problemRow: problem,
    approvedFeedbackId,
    lastProblemUpdate: null,
    problemRevision: {
      findFirst: vi.fn(async () => db.latest),
    },
    feedback: {
      findFirst: vi.fn(async () => db.candidate),
    },
    problem: {
      findUnique: vi.fn(async () => db.problemRow),
      update: vi.fn(async ({ data }) => {
        db.lastProblemUpdate = data;
        return data;
      }),
      updateMany: vi.fn(async ({ where, data }) => {
        if (db.approvedFeedbackId && where.approvedFeedbackId === db.approvedFeedbackId) {
          db.lastProblemUpdate = data;
          return { count: 1 };
        }
        return { count: 0 };
      }),
    },
  };
  return db;
};

describe('revision snapshot contract', () => {
  it('stores ciphertext, never the plaintext twin', () => {
    const snapshot = buildRevisionSnapshot({
      latex: 'plain statement',
      latexCiphertext: 'enc:v1:statement',
      solution: 'plain solution',
      solutionCiphertext: 'enc:v1:solution',
      answer: '42',
      answerCiphertext: 'enc:v1:answer',
      notes: '',
      sourceNotes: '',
      topics: ['algebra', 'number theory'],
      difficulty: '6',
      subtasks: null,
      examType: 'Shortlist',
    });
    expect(snapshot.latex).toBe('enc:v1:statement');
    expect(snapshot.solution).toBe('enc:v1:solution');
    expect(snapshot.answer).toBe('enc:v1:answer');
    expect(snapshot.topics).toEqual(['algebra', 'number theory']);
    expect(snapshot.examType).toBe('Shortlist');
    expect(JSON.stringify(snapshot)).not.toContain('plain statement');
  });

  it('hashes normalized content deterministically and keyed', () => {
    const base = { latex: '  x + 1  ', solution: 's', answer: '2', topics: ['b', 'a'] };
    const reordered = { ...base, latex: 'x + 1', topics: ['a', 'b'] };
    expect(revisionContentHash(base)).toBe(revisionContentHash(reordered));

    const oldKey = process.env.PROSE_FIELD_ENCRYPTION_KEY;
    process.env.PROSE_FIELD_ENCRYPTION_KEY = 'key-one';
    const one = revisionContentHash(base);
    process.env.PROSE_FIELD_ENCRYPTION_KEY = 'key-two';
    const two = revisionContentHash(base);
    if (oldKey === undefined) delete process.env.PROSE_FIELD_ENCRYPTION_KEY;
    else process.env.PROSE_FIELD_ENCRYPTION_KEY = oldKey;
    expect(one).not.toBe(two);
  });

  it('returns null for a legacy revision without a snapshot', () => {
    expect(decryptRevisionSnapshot(null)).toBeNull();
  });
});

describe('approval contract', () => {
  it('marks an approval stale when a newer revision exists', () => {
    const approval = approvalProjection({
      problem: {
        approvedRevisionId: 'r4',
        approvedRevision: { id: 'r4', version: 4 },
        approvedFeedback: {
          feedback: 'clear and original',
          createdAt: '2026-11-01T00:00:00.000Z',
          editedAt: null,
          user: { id: 'u1', firstName: 'Ada', lastName: 'Lovelace', initials: 'AL' },
        },
        stage: 'Needs Review',
      },
      latest: { id: 'r5', version: 5 },
    });
    expect(approval.version).toBe(4);
    expect(approval.isCurrent).toBe(false);
    expect(approval.actor.name).toBe('Ada Lovelace');
    expect(approval.rationale).toBe('clear and original');
  });

  it('marks the approval current when it points at the latest revision', () => {
    const approval = approvalProjection({
      problem: {
        approvedRevisionId: 'r4',
        approvedRevision: { id: 'r4', version: 4 },
        approvedFeedback: null,
        stage: 'Endorsed',
      },
      latest: { id: 'r4', version: 4 },
    });
    expect(approval.isCurrent).toBe(true);
    expect(approval.legacy).toBe(false);
  });

  it('renders a legacy endorsement as explicitly untracked', () => {
    const approval = approvalProjection({
      problem: { approvedRevisionId: null, stage: 'Endorsed' },
      latest: { id: 'r4', version: 4 },
    });
    expect(approval.legacy).toBe(true);
    expect(approval.revisionId).toBeNull();
  });

  it('does not let an older revision replace the current approval', async () => {
    const db = fakeDb({ latest: { id: 'r5', version: 5 } });
    await applyEndorsementApproval(db, {
      problemId: 'p1',
      feedbackId: 'f1',
      revisionId: 'r4',
    });
    expect(db.problem.update).not.toHaveBeenCalled();
  });

  it('sets pointers when endorsing the latest revision', async () => {
    const db = fakeDb({ latest: { id: 'r5', version: 5 } });
    await applyEndorsementApproval(db, {
      problemId: 'p1',
      feedbackId: 'f1',
      revisionId: 'r5',
    });
    expect(db.lastProblemUpdate).toEqual({
      approvedRevisionId: 'r5',
      approvedFeedbackId: 'f1',
    });
  });

  it('clears the pointer only when it still names the amended/withdrawn row', async () => {
    const db = fakeDb({ approvedFeedbackId: 'f1' });
    const count = await clearApprovalForFeedback(db, {
      problemId: 'p1',
      feedbackId: 'f1',
    });
    expect(count).toBe(1);
    expect(db.lastProblemUpdate).toEqual({
      approvedRevisionId: null,
      approvedFeedbackId: null,
    });
  });

  it('leaves a superseded endorsement\'s approval alone', async () => {
    const db = fakeDb({ approvedFeedbackId: 'f2' });
    const count = await clearApprovalForFeedback(db, {
      problemId: 'p1',
      feedbackId: 'f1',
    });
    expect(count).toBe(0);
    expect(db.lastProblemUpdate).toBeNull();
  });
});

describe('revision immutability', () => {
  it('has no route or service that mutates or deletes a revision', () => {
    const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const dirs = [path.join(serverRoot, 'src/routes'), path.join(serverRoot, 'src/lib')];
    const offenders = [];
    for (const dir of dirs) {
      for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.js'))) {
        const text = fs.readFileSync(path.join(dir, file), 'utf8');
        if (/problemRevision\.(update|updateMany|delete|deleteMany|upsert)/.test(text)) {
          offenders.push(`${path.basename(dir)}/${file}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('exam pin guard', () => {
  it('allows a revision-bound approval', async () => {
    const db = fakeDb({ problem: { id: 'p1', stage: 'Endorsed', approvedRevisionId: 'r4' } });
    const result = await checkPinApproval(db, { problemId: 'p1', revisionId: 'r4' });
    expect(result.ok).toBe(true);
    expect(result.approval).toBe('revision');
  });

  it('denies a legacy approval without an override', async () => {
    const db = fakeDb({ problem: { id: 'p1', stage: 'Endorsed', approvedRevisionId: null } });
    const result = await checkPinApproval(db, { problemId: 'p1', revisionId: 'r4' });
    expect(result.ok).toBe(false);
    expect(result.status).toBe(409);
    expect(result.code).toBe('APPROVAL_REQUIRED');
    expect(result.details.state).toBe('legacy');
  });

  it('requires a reason for an override', async () => {
    const db = fakeDb({ problem: { id: 'p1', stage: 'Endorsed', approvedRevisionId: null } });
    const noReason = await checkPinApproval(db, {
      problemId: 'p1',
      revisionId: 'r4',
      allowUnapproved: true,
      overrideReason: '   ',
    });
    expect(noReason.ok).toBe(false);
    expect(noReason.code).toBe('OVERRIDE_REASON_REQUIRED');

    const allowed = await checkPinApproval(db, {
      problemId: 'p1',
      revisionId: 'r4',
      allowUnapproved: true,
      overrideReason: 'Legacy item verified by two directors',
    });
    expect(allowed.ok).toBe(true);
    expect(allowed.approval).toBe('legacy-override');
  });
});
