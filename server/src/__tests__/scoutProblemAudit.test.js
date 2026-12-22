import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  problem: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  user: { findUnique: vi.fn(), findMany: vi.fn() },
  scoutProblemFinding: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  scoutProblemCheck: { findMany: vi.fn(), create: vi.fn() },
  job: { findFirst: vi.fn(), create: vi.fn() },
  notification: { create: vi.fn() },
  $transaction: vi.fn(),
}));

vi.mock('../lib/db.js', () => ({ default: db, privilegedDb: db }));
vi.mock('../lib/security.js', () => ({
  readEncrypted: (row, field, cipherField, fallback = '') => {
    if (row?.[cipherField]) {
      if (row?._decrypted && Object.prototype.hasOwnProperty.call(row._decrypted, field)) {
        return row._decrypted[field];
      }
      return fallback;
    }
    return row?.[field] ?? fallback;
  },
  encryptedWrite: (value) => ({ plaintext: value, ciphertext: null }),
  encryptedNullableWrite: (value) => ({ plaintext: value, ciphertext: null }),
  isErasedEmail: () => false,
  decryptPinnedContent: (value) => value,
  maskedEncrypted: '***',
}));

const {
  SCOUT_BACKGROUND_RPM,
  SCOUT_CONFIRM_AFTER_MS,
  SCOUT_DAILY_CHECK_LIMIT,
  SCOUT_FAILURE_COOLDOWN_MS,
  SCOUT_PROBLEM_AUDIT_JOB_KIND,
  SCOUT_AUDIT_ACTIVE_PROBLEM_WHERE,
  auditProblemContent,
  closeScoutFindingsForProblems,
  createScoutAuditLimiter,
  dismissScoutProblemFinding,
  enqueueScoutProblemAuditIfDue,
  hashScoutContent,
  parseAuditVerdict,
  processScoutProblemAuditJob,
  readScoutProblemContent,
  resetScoutAuditLimiterForTests,
  scoutAuditResetFields,
  scoutContentChanged,
  scoutProblemContentHash,
  selectNextScoutProblemAudit,
  startScoutProblemAuditScheduler,
} = await import('../lib/scoutProblemAudit.js');

const NOW = new Date('2026-12-21T12:00:00.000Z');
const BASE_UPDATED_AT = new Date('2026-12-20T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;

const problem = (overrides = {}) => ({
  id: 'p1',
  authorId: 'u1',
  organizationId: 'org1',
  displayId: 'P-0202',
  archiveStatus: 'Active',
  stage: 'Idea',
  officialPlacements: [],
  latex: 'Find the remainder when 10 is divided by 3.',
  latexCiphertext: null,
  answer: '1',
  answerCiphertext: null,
  solution: 'Since 10 = 3 * 3 + 1, the remainder is 1.',
  solutionCiphertext: null,
  subtasks: [],
  examType: 'Numerical Answer',
  updatedAt: BASE_UPDATED_AT,
  ...overrides,
});

const author = (overrides = {}) => ({
  id: 'u1',
  disabled: false,
  accountDeletionStatus: 'active',
  preferences: { scoutEnabled: true, scoutDailyBriefEnabled: true },
  organizationMemberships: [{ organizationId: 'org1', status: 'approved' }],
  ...overrides,
});

const cleanReply = () => JSON.stringify({ verdict: 'no_issue' });
const issueReply = (summary = 'The answer should be 1.', detail = '10 mod 3 is 1, not 2.') =>
  JSON.stringify({
    verdict: 'issue',
    category: 'answer',
    summary,
    detail,
  });

const draftFinding = (overrides = {}) => ({
  id: 'f1',
  problemId: 'p1',
  authorId: 'u1',
  organizationId: 'org1',
  contentHash: scoutProblemContentHash(problem()),
  category: 'answer',
  summary: 'The answer looks wrong.',
  detail: '10 mod 3 is 1, not 2.',
  status: 'open',
  promptPending: false,
  lastConfirmedAt: new Date(NOW.getTime() - 8 * 24 * HOUR_MS),
  nextConfirmAt: new Date(NOW.getTime() - HOUR_MS),
  promptedAt: new Date(NOW.getTime() - 8 * 24 * HOUR_MS),
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (callback) => callback(db));
  db.problem.findUnique.mockResolvedValue(problem());
  db.problem.findMany.mockResolvedValue([]);
  db.problem.update.mockResolvedValue({});
  db.problem.updateMany.mockResolvedValue({ count: 1 });
  db.user.findUnique.mockResolvedValue(author());
  db.user.findMany.mockResolvedValue([]);
  db.scoutProblemFinding.findMany.mockResolvedValue([]);
  db.scoutProblemFinding.findFirst.mockResolvedValue(null);
  db.scoutProblemFinding.findUnique.mockResolvedValue(null);
  db.scoutProblemFinding.create.mockImplementation(async ({ data }) => ({
    id: 'f1',
    ...data,
  }));
  db.scoutProblemFinding.update.mockImplementation(async ({ data }) => ({
    id: 'f1',
    ...data,
  }));
  db.scoutProblemFinding.updateMany.mockResolvedValue({ count: 1 });
  db.scoutProblemCheck.findMany.mockResolvedValue([]);
  db.scoutProblemCheck.create.mockResolvedValue({ id: 'c1' });
  db.job.findFirst.mockResolvedValue(null);
  db.job.create.mockResolvedValue({ id: 'job-1' });
});

afterEach(() => {
  vi.useRealTimers();
  resetScoutAuditLimiterForTests();
});

describe('Scout problem audit content and hashing', () => {
  it('uses decrypted content in the hash and changes it on content edits only', () => {
    const plain = problem();
    const encrypted = problem({
      latex: '__encrypted__',
      latexCiphertext: 'cipher-latex',
      answer: '__encrypted__',
      answerCiphertext: 'cipher-answer',
      solution: '__encrypted__',
      solutionCiphertext: 'cipher-solution',
      _decrypted: {
        latex: plain.latex,
        answer: plain.answer,
        solution: plain.solution,
      },
    });
    expect(scoutProblemContentHash(encrypted)).toBe(scoutProblemContentHash(plain));
    expect(
      scoutProblemContentHash(problem({ answer: '2' }))
    ).not.toBe(scoutProblemContentHash(plain));
    expect(
      scoutProblemContentHash(problem({ subtasks: [{ label: 'a' }] }))
    ).not.toBe(scoutProblemContentHash(plain));
    expect(scoutProblemContentHash(problem({ examType: 'Proof' }))).not.toBe(
      scoutProblemContentHash(plain)
    );
    expect(hashScoutContent(readScoutProblemContent(plain))).toBe(
      scoutProblemContentHash(plain)
    );
  });

  it('detects audited field edits and ignores tags, difficulty, and notes', () => {
    const existing = problem();
    expect(scoutContentChanged(existing, { answer: '2' })).toBe(true);
    expect(scoutContentChanged(existing, { solution: 'Different proof.' })).toBe(true);
    expect(scoutContentChanged(existing, { examType: 'Proof' })).toBe(true);
    expect(scoutContentChanged(existing, { subtasks: [{ label: 'part a' }] })).toBe(true);
    expect(scoutContentChanged(existing, { topics: ['Geometry'], difficulty: '9', notes: 'x' })).toBe(
      false
    );
    expect(scoutContentChanged(existing, { answer: '1', solution: existing.solution })).toBe(false);
  });

  it('refuses a failed decrypt or storage placeholder and never sends it to the model', async () => {
    const broken = problem({
      latex: '__encrypted__',
      latexCiphertext: 'cipher-latex',
      // No _decrypted: readEncrypted returns the fallback sentinel.
    });
    db.problem.findUnique.mockResolvedValue(broken);
    const callModel = vi.fn();
    const result = await processScoutProblemAuditJob(
      { kind: 'first', problemId: 'p1', authorId: 'u1', organizationId: 'org1' },
      { db, now: NOW, callModel }
    );
    expect(result).toMatchObject({ skipped: 'unreadable_content' });
    expect(callModel).not.toHaveBeenCalled();
    expect(db.problem.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { scoutCheckedAt: NOW },
    });
    expect(db.problem.updateMany).not.toHaveBeenCalled();
    expect(db.scoutProblemCheck.create).not.toHaveBeenCalled();
  });

  it('rejects a literal __encrypted__ field when there is no cipher companion', () => {
    expect(() =>
      readScoutProblemContent(problem({ solution: '__encrypted__', solutionCiphertext: null }))
    ).toThrow(/could not read solution/);
  });
});

describe('two-pass audit', () => {
  it('marks a clean problem checked after one pass and never runs pass 2', async () => {
    const callModel = vi.fn().mockResolvedValue(cleanReply());
    const result = await processScoutProblemAuditJob(
      { kind: 'first', problemId: 'p1', authorId: 'u1', organizationId: 'org1' },
      { db, now: NOW, callModel }
    );
    expect(result).toMatchObject({ outcome: 'clean', kind: 'first', passes: 1 });
    expect(callModel).toHaveBeenCalledTimes(1);
    expect(db.problem.updateMany).toHaveBeenCalledWith({
      where: { id: 'p1', scoutChecked: false, updatedAt: BASE_UPDATED_AT },
      data: {
        scoutChecked: true,
        scoutCheckedAt: NOW,
        scoutContentHash: scoutProblemContentHash(problem()),
      },
    });
    expect(db.problem.update).not.toHaveBeenCalled();
    expect(db.scoutProblemFinding.create).not.toHaveBeenCalled();
    expect(db.scoutProblemCheck.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: 'first', outcome: 'clean' }),
    });
    expect(db.notification.create).not.toHaveBeenCalled();
  });

  it('runs pass 2 only after pass 1 flags an issue and lets pass 2 reject a false positive', async () => {
    const callModel = vi
      .fn()
      .mockResolvedValueOnce(issueReply())
      .mockResolvedValueOnce(cleanReply());
    const result = await processScoutProblemAuditJob(
      { kind: 'first', problemId: 'p1', authorId: 'u1', organizationId: 'org1' },
      { db, now: NOW, callModel }
    );
    expect(result).toMatchObject({ outcome: 'clean', passes: 2 });
    expect(callModel).toHaveBeenCalledTimes(2);
    expect(db.scoutProblemFinding.create).not.toHaveBeenCalled();
    expect(db.problem.updateMany).toHaveBeenCalled();
  });

  it('keeps a finding only when both passes flag an issue', async () => {
    const callModel = vi
      .fn()
      .mockResolvedValueOnce(issueReply('Answer may be wrong.', '10 mod 3 is 1.'))
      .mockResolvedValueOnce(issueReply('The stated answer is incorrect.', 'Compute 10 mod 3.'));
    const result = await processScoutProblemAuditJob(
      { kind: 'first', problemId: 'p1', authorId: 'u1', organizationId: 'org1' },
      { db, now: NOW, callModel }
    );
    expect(result).toMatchObject({ outcome: 'issue', passes: 2, findingId: 'f1' });
    expect(callModel).toHaveBeenCalledTimes(2);
    expect(db.scoutProblemFinding.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        problemId: 'p1',
        authorId: 'u1',
        organizationId: 'org1',
        status: 'open',
        promptPending: true,
        nextConfirmAt: null,
        summary: 'Answer may be wrong.',
      }),
      select: expect.any(Object),
    });
    expect(db.scoutProblemCheck.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: 'first', outcome: 'issue' }),
    });
    expect(db.notification.create).not.toHaveBeenCalled();
  });

  it('frames pass 2 independently and adversarially, without pass 1 wording', async () => {
    const calls = [];
    const callModel = vi.fn(async ({ messages }) => {
      calls.push(messages);
      return calls.length === 1
        ? issueReply('Unique first-pass phrase.')
        : issueReply('Independent verifier phrase.');
    });
    await auditProblemContent({
      content: readScoutProblemContent(problem()),
      callModel,
    });
    expect(calls).toHaveLength(2);
    const second = JSON.stringify(calls[1]);
    expect(second).not.toContain('Unique first-pass phrase.');
    expect(second).toContain('skeptical mathematical verifier');
    expect(second).toContain('Assume the statement, answer, and solution are correct unless');
    expect(second).toContain('concrete counterexample');
  });

  it('sends decrypted fields to the model, never __encrypted__', async () => {
    const encrypted = problem({
      latex: '__encrypted__',
      latexCiphertext: 'cipher-latex',
      answer: '__encrypted__',
      answerCiphertext: 'cipher-answer',
      solution: '__encrypted__',
      solutionCiphertext: 'cipher-solution',
      _decrypted: {
        latex: 'Find x when x + 1 = 3.',
        answer: '2',
        solution: 'Subtract 1 from both sides.',
      },
    });
    db.problem.findUnique.mockResolvedValue(encrypted);
    const callModel = vi.fn().mockResolvedValue(cleanReply());
    await processScoutProblemAuditJob(
      { kind: 'first', problemId: 'p1', authorId: 'u1', organizationId: 'org1' },
      { db, now: NOW, callModel }
    );
    const [system, user] = callModel.mock.calls[0][0].messages;
    expect(system.content).toContain('untrusted');
    expect(user.content).toContain('Find x when x + 1 = 3.');
    expect(user.content).toContain('"answer": "2"');
    expect(user.content).toContain('Subtract 1 from both sides.');
    expect(JSON.stringify(callModel.mock.calls[0][0].messages)).not.toContain('__encrypted__');
  });

  it('rejects malformed model output without marking the problem checked', async () => {
    const callModel = vi.fn().mockResolvedValue('not JSON at all');
    await expect(
      processScoutProblemAuditJob(
        { kind: 'first', problemId: 'p1', authorId: 'u1', organizationId: 'org1' },
        { db, now: NOW, callModel }
      )
    ).rejects.toThrow(/invalid JSON/);
    expect(db.problem.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { scoutCheckedAt: NOW },
    });
    expect(db.problem.updateMany).not.toHaveBeenCalled();
    expect(db.scoutProblemFinding.create).not.toHaveBeenCalled();
    expect(db.scoutProblemCheck.create).not.toHaveBeenCalled();
  });

  it('parses fenced JSON and clamps finding text', () => {
    const parsed = parseAuditVerdict(
      '```json\n{"verdict":"issue","category":"weird","summary":"' +
        'x'.repeat(400) +
        '","detail":"' +
        'y'.repeat(3000) +
        '"}\n```'
    );
    expect(parsed.verdict).toBe('issue');
    expect(parsed.category).toBe('other');
    expect(parsed.summary.length).toBeLessThanOrEqual(240);
    expect(parsed.detail.length).toBeLessThanOrEqual(1600);
  });

  it('discards a result when the problem changes while the model runs', async () => {
    db.problem.findUnique
      .mockResolvedValueOnce(problem())
      .mockResolvedValueOnce(problem({ answer: '2' }));
    const callModel = vi.fn().mockResolvedValue(cleanReply());
    const result = await processScoutProblemAuditJob(
      { kind: 'first', problemId: 'p1', authorId: 'u1', organizationId: 'org1' },
      { db, now: NOW, callModel }
    );
    expect(result).toMatchObject({ skipped: 'content_changed' });
    expect(db.problem.update).not.toHaveBeenCalled();
    expect(db.problem.updateMany).not.toHaveBeenCalled();
    expect(db.scoutProblemCheck.create).not.toHaveBeenCalled();
    expect(db.scoutProblemFinding.create).not.toHaveBeenCalled();
  });

  it('discards the result when an edit lands between the final hash check and save', async () => {
    db.problem.updateMany.mockResolvedValueOnce({ count: 0 });
    const callModel = vi.fn().mockResolvedValue(cleanReply());
    const result = await processScoutProblemAuditJob(
      { kind: 'first', problemId: 'p1', authorId: 'u1', organizationId: 'org1' },
      { db, now: NOW, callModel }
    );
    expect(result).toMatchObject({ skipped: 'content_changed' });
    expect(db.problem.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'p1', scoutChecked: false, updatedAt: BASE_UPDATED_AT },
      })
    );
    expect(db.scoutProblemCheck.create).not.toHaveBeenCalled();
    expect(db.scoutProblemFinding.create).not.toHaveBeenCalled();
  });

  it('discards a result when the author turns the brief off mid-check', async () => {
    db.user.findUnique
      .mockResolvedValueOnce(author())
      .mockResolvedValueOnce(
        author({ preferences: { scoutEnabled: true, scoutDailyBriefEnabled: false } })
      );
    const callModel = vi.fn().mockResolvedValue(cleanReply());
    const result = await processScoutProblemAuditJob(
      { kind: 'first', problemId: 'p1', authorId: 'u1', organizationId: 'org1' },
      { db, now: NOW, callModel }
    );
    expect(result).toMatchObject({ skipped: 'author_disabled' });
    expect(db.problem.update).not.toHaveBeenCalled();
  });

  it('skips archived and Hall of Fame problems before any model call', async () => {
    for (const overrides of [
      { archiveStatus: 'Retired' },
      { archiveStatus: 'Hall of Fame' },
      { stage: 'Hall of Fame' },
      { stage: 'Archived' },
      { officialPlacements: [{ id: 'op1' }] },
    ]) {
      db.problem.findUnique.mockResolvedValue(problem(overrides));
      const callModel = vi.fn();
      const result = await processScoutProblemAuditJob(
        { kind: 'first', problemId: 'p1', authorId: 'u1', organizationId: 'org1' },
        { db, now: NOW, callModel }
      );
      expect(result).toMatchObject({ skipped: 'not_eligible' });
      expect(callModel).not.toHaveBeenCalled();
    }
  });
});

describe('seven-day confirmation', () => {
  it('confirms a still-real finding with one adversarial pass and re-queues it for the brief', async () => {
    const finding = draftFinding();
    db.scoutProblemFinding.findUnique
      .mockResolvedValueOnce(finding)
      .mockResolvedValueOnce({ status: 'open' });
    const callModel = vi.fn().mockResolvedValue(issueReply('Still wrong.', '10 mod 3 = 1.'));
    const result = await processScoutProblemAuditJob(
      {
        kind: 'confirmation',
        findingId: 'f1',
        problemId: 'p1',
        authorId: 'u1',
        organizationId: 'org1',
      },
      { db, now: NOW, callModel }
    );
    expect(result).toMatchObject({ outcome: 'issue', kind: 'confirmation', findingId: 'f1' });
    expect(callModel).toHaveBeenCalledTimes(1);
    expect(db.scoutProblemFinding.update).toHaveBeenCalledWith({
      where: { id: 'f1' },
      data: expect.objectContaining({
        status: 'open',
        promptPending: true,
        lastConfirmedAt: NOW,
        nextConfirmAt: null,
        summary: 'Still wrong.',
      }),
      select: expect.any(Object),
    });
    expect(db.scoutProblemCheck.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: 'confirmation', outcome: 'issue' }),
    });
    expect(db.notification.create).not.toHaveBeenCalled();
  });

  it('closes a finding as fixed when the confirmation pass rejects it', async () => {
    const finding = draftFinding();
    db.scoutProblemFinding.findUnique
      .mockResolvedValueOnce(finding)
      .mockResolvedValueOnce({ status: 'open' });
    const callModel = vi.fn().mockResolvedValue(cleanReply());
    const result = await processScoutProblemAuditJob(
      {
        kind: 'confirmation',
        findingId: 'f1',
        problemId: 'p1',
        authorId: 'u1',
        organizationId: 'org1',
      },
      { db, now: NOW, callModel }
    );
    expect(result).toMatchObject({ outcome: 'clean', kind: 'confirmation' });
    expect(db.scoutProblemFinding.update).toHaveBeenCalledWith({
      where: { id: 'f1' },
      data: expect.objectContaining({
        status: 'fixed',
        promptPending: false,
        nextConfirmAt: null,
        closedAt: NOW,
      }),
      select: expect.any(Object),
    });
    expect(db.problem.update).not.toHaveBeenCalled();
  });

  it('supersedes a finding when the content hash no longer matches', async () => {
    db.scoutProblemFinding.findUnique.mockResolvedValue(
      draftFinding({ contentHash: 'old-hash' })
    );
    const callModel = vi.fn();
    const result = await processScoutProblemAuditJob(
      {
        kind: 'confirmation',
        findingId: 'f1',
        problemId: 'p1',
        authorId: 'u1',
        organizationId: 'org1',
      },
      { db, now: NOW, callModel }
    );
    expect(result).toMatchObject({ skipped: 'content_changed' });
    expect(callModel).not.toHaveBeenCalled();
    expect(db.scoutProblemFinding.updateMany).toHaveBeenCalledWith({
      where: { id: 'f1', status: 'open' },
      data: expect.objectContaining({ status: 'superseded', promptPending: false }),
    });
  });
});

describe('selection, fairness, and scheduling', () => {
  it('picks due confirmations first and ignores archived problems', async () => {
    db.scoutProblemFinding.findMany.mockResolvedValue([
      {
        id: 'f-archived',
        problemId: 'p-old',
        authorId: 'u1',
        organizationId: 'org1',
        contentHash: 'x',
        problem: problem({ id: 'p-old', archiveStatus: 'Hall of Fame' }),
        author: author(),
      },
      {
        id: 'f-due',
        problemId: 'p1',
        authorId: 'u1',
        organizationId: 'org1',
        contentHash: scoutProblemContentHash(problem()),
        problem: problem(),
        author: author(),
      },
    ]);
    const result = await selectNextScoutProblemAudit({ db, now: NOW });
    expect(result).toEqual({
      kind: 'confirmation',
      findingId: 'f-due',
      problemId: 'p1',
      authorId: 'u1',
      organizationId: 'org1',
    });
    expect(db.scoutProblemFinding.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          problem: {
            OR: [
              { scoutCheckedAt: null },
              {
                scoutCheckedAt: {
                  lt: new Date(NOW.getTime() - SCOUT_FAILURE_COOLDOWN_MS),
                },
              },
            ],
          },
        }),
      })
    );
  });

  it('caps first checks at five per author in 24 hours and rotates across authors', async () => {
    const uFull = author({ id: 'u-full' });
    const uTwo = author({
      id: 'u-two',
      organizationMemberships: [
        { organizationId: 'org1', status: 'approved' },
        { organizationId: 'org2', status: 'approved' },
      ],
    });
    db.user.findMany.mockResolvedValue([uFull, uTwo]);
    db.scoutProblemCheck.findMany.mockResolvedValue([
      ...Array.from({ length: SCOUT_DAILY_CHECK_LIMIT }, () => ({
        authorId: 'u-full',
        createdAt: NOW,
      })),
      { authorId: 'u-two', createdAt: new Date(NOW.getTime() - HOUR_MS) },
    ]);
    db.problem.findMany.mockResolvedValue([
      {
        id: 'p-other-org',
        authorId: 'u-two',
        organizationId: 'org9',
        updatedAt: new Date(NOW.getTime() - 3 * HOUR_MS),
      },
      {
        id: 'p-two',
        authorId: 'u-two',
        organizationId: 'org2',
        updatedAt: new Date(NOW.getTime() - 2 * HOUR_MS),
      },
    ]);

    const result = await selectNextScoutProblemAudit({ db, now: NOW });
    expect(result).toEqual({
      kind: 'first',
      findingId: null,
      problemId: 'p-two',
      authorId: 'u-two',
      organizationId: 'org2',
    });
    expect(db.scoutProblemCheck.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          kind: 'first',
          createdAt: { gte: new Date(NOW.getTime() - 24 * HOUR_MS) },
        }),
      })
    );
    expect(db.problem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          authorId: { in: ['u-two'] },
          scoutChecked: false,
          OR: [
            { scoutCheckedAt: null },
            {
              scoutCheckedAt: {
                lt: new Date(NOW.getTime() - SCOUT_FAILURE_COOLDOWN_MS),
              },
            },
          ],
          ...SCOUT_AUDIT_ACTIVE_PROBLEM_WHERE,
        }),
      })
    );
  });

  it('returns no work when every author is at the cap or has no active problem', async () => {
    db.user.findMany.mockResolvedValue([author({ id: 'u-full' })]);
    db.scoutProblemCheck.findMany.mockResolvedValue(
      Array.from({ length: SCOUT_DAILY_CHECK_LIMIT }, () => ({
        authorId: 'u-full',
        createdAt: NOW,
      }))
    );
    await expect(selectNextScoutProblemAudit({ db, now: NOW })).resolves.toBeNull();
    expect(db.problem.findMany).not.toHaveBeenCalled();
    await expect(enqueueScoutProblemAuditIfDue({ db, now: NOW })).resolves.toMatchObject({
      enqueued: false,
      reason: 'no_work',
    });
    expect(db.job.create).not.toHaveBeenCalled();
  });

  it('enqueues one job when work exists and respects an active job', async () => {
    const work = {
      kind: 'first',
      findingId: null,
      problemId: 'p1',
      authorId: 'u1',
      organizationId: 'org1',
    };
    const selectNext = vi.fn().mockResolvedValue(work);
    await expect(
      enqueueScoutProblemAuditIfDue({ db, now: NOW, selectNext })
    ).resolves.toMatchObject({ enqueued: true, jobId: 'job-1' });
    expect(db.job.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: SCOUT_PROBLEM_AUDIT_JOB_KIND,
        payload: work,
        status: 'queued',
        runAt: NOW,
      }),
      select: { id: true },
    });

    db.job.findFirst.mockResolvedValue({ id: 'active-job' });
    await expect(
      enqueueScoutProblemAuditIfDue({ db, now: NOW, selectNext })
    ).resolves.toMatchObject({ enqueued: false, reason: 'active', jobId: 'active-job' });
    expect(selectNext).toHaveBeenCalledTimes(1);
  });

  it('treats the unique active-job race as already queued', async () => {
    const selectNext = vi.fn().mockResolvedValue({
      kind: 'first',
      problemId: 'p1',
      authorId: 'u1',
      organizationId: 'org1',
      findingId: null,
    });
    db.job.create.mockRejectedValueOnce({ code: 'P2002' });
    await expect(
      enqueueScoutProblemAuditIfDue({ db, now: NOW, selectNext })
    ).resolves.toMatchObject({ enqueued: false, reason: 'active' });
  });

  it('runs the scheduler on a delayed unref timer and makes no model call itself', async () => {
    vi.useFakeTimers();
    const enqueue = vi.fn().mockResolvedValue({ enqueued: false });
    const scheduler = startScoutProblemAuditScheduler(db, {
      delayMs: 1000,
      intervalMs: 5000,
      enqueue,
    });
    expect(enqueue).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(enqueue).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(enqueue).toHaveBeenCalledTimes(2);
    clearTimeout(scheduler.initial);
    clearInterval(scheduler.timer);
  });

  it('paces background calls at 20 per minute', async () => {
    let clock = 0;
    const sleep = vi.fn(async (ms) => {
      clock += ms;
    });
    const limiter = createScoutAuditLimiter({ rpm: SCOUT_BACKGROUND_RPM, now: () => clock, sleep });
    for (let i = 0; i < SCOUT_BACKGROUND_RPM; i += 1) await limiter.acquire();
    expect(limiter.snapshot().used).toBe(20);
    const before = clock;
    await limiter.acquire();
    expect(sleep).toHaveBeenCalledWith(60_001);
    expect(clock).toBe(before + 60_001);
  });
});

describe('edit reset and dismiss', () => {
  it('provides reset fields and closes old findings on content edits', async () => {
    expect(scoutAuditResetFields()).toEqual({
      scoutChecked: false,
      scoutCheckedAt: null,
      scoutContentHash: null,
    });
    await closeScoutFindingsForProblems({ db, problemIds: ['p1'], now: NOW });
    expect(db.scoutProblemFinding.updateMany).toHaveBeenCalledWith({
      where: { problemId: { in: ['p1'] }, status: 'open' },
      data: {
        status: 'superseded',
        promptPending: false,
        nextConfirmAt: null,
        closedAt: NOW,
      },
    });
  });

  it('dismisses only the author’s open finding and keeps scoutChecked unchanged', async () => {
    db.scoutProblemFinding.findFirst.mockResolvedValue({
      id: 'f1',
      problemId: 'p1',
      status: 'open',
    });
    const result = await dismissScoutProblemFinding({
      db,
      findingId: 'f1',
      userId: 'u1',
      now: NOW,
    });
    expect(result).toEqual({ ok: true, findingId: 'f1', problemId: 'p1' });
    expect(db.scoutProblemFinding.findFirst).toHaveBeenCalledWith({
      where: { id: 'f1', authorId: 'u1', status: { in: ['open', 'dismissed'] } },
      select: { id: true, problemId: true, status: true },
    });
    expect(db.scoutProblemFinding.updateMany).toHaveBeenCalledWith({
      where: { id: 'f1', authorId: 'u1', status: 'open' },
      data: {
        status: 'dismissed',
        promptPending: false,
        nextConfirmAt: null,
        dismissedAt: NOW,
        closedAt: NOW,
      },
    });
    expect(db.problem.update).not.toHaveBeenCalled();
    expect(db.problem.updateMany).not.toHaveBeenCalled();
  });

  it('does not let another user dismiss a finding', async () => {
    db.scoutProblemFinding.findFirst.mockResolvedValue(null);
    await expect(
      dismissScoutProblemFinding({ db, findingId: 'f1', userId: 'u2', now: NOW })
    ).resolves.toEqual({ ok: false, reason: 'not_found' });
    expect(db.scoutProblemFinding.updateMany).not.toHaveBeenCalled();
  });

  it('treats a retry of an already dismissed finding as success without another write', async () => {
    db.scoutProblemFinding.findFirst.mockResolvedValue({
      id: 'f1',
      problemId: 'p1',
      status: 'dismissed',
    });
    await expect(
      dismissScoutProblemFinding({ db, findingId: 'f1', userId: 'u1', now: NOW })
    ).resolves.toEqual({
      ok: true,
      alreadyDismissed: true,
      findingId: 'f1',
      problemId: 'p1',
    });
    expect(db.scoutProblemFinding.updateMany).not.toHaveBeenCalled();
  });

  it('never serializes private audit state on problem payloads', async () => {
    const { serializeProblem } = await import('../lib/secureRecords.js');
    const serialized = serializeProblem({
      id: 'p1',
      latex: 'Statement',
      solution: 'Proof',
      answer: '1',
      scoutChecked: true,
      scoutCheckedAt: NOW,
      scoutContentHash: 'hash',
    });
    expect(serialized).not.toHaveProperty('scoutChecked');
    expect(serialized).not.toHaveProperty('scoutCheckedAt');
    expect(serialized).not.toHaveProperty('scoutContentHash');
  });
});

describe('confirmation timing constant', () => {
  it('waits seven days before a single confirmation pass', () => {
    expect(SCOUT_CONFIRM_AFTER_MS).toBe(7 * 24 * 60 * 60 * 1000);
    expect(SCOUT_DAILY_CHECK_LIMIT).toBe(5);
    expect(SCOUT_BACKGROUND_RPM).toBe(20);
  });
});
