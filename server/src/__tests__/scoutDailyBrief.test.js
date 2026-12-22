import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  user: {
    findUnique: vi.fn(),
    update: vi.fn(),
    findMany: vi.fn(),
  },
  problem: { findMany: vi.fn() },
  feedback: { findMany: vi.fn(), count: vi.fn() },
  testsolveInvite: { findMany: vi.fn() },
  scoutProblemFinding: { findMany: vi.fn(), updateMany: vi.fn() },
}));

const canAdministerContent = vi.hoisted(() => vi.fn(() => true));

vi.mock('../lib/db.js', () => ({ default: db, privilegedDb: db }));
vi.mock('../lib/organization.js', () => ({ canAdministerContent }));
vi.mock('../lib/security.js', () => ({
  readEncrypted: (row, field, _cipherField, fallback = '') =>
    row?.[field] ?? fallback ?? '',
}));

const {
  SCOUT_DAILY_BRIEF_KEY,
  SCOUT_DAILY_BRIEF_PREF,
  SCOUT_DAILY_BRIEF_INTERVAL_MS,
  buildScoutDailyBrief,
  isScoutDailyBriefFresh,
  markScoutFindingsPrompted,
  publicScoutDailyBrief,
  refreshScoutDailyBriefForUser,
  removeScoutFindingFromCachedBrief,
  runScoutDailyBriefSweep,
  scoutDailyBriefAllowed,
  scoutDailyBriefChatContext,
  startScoutDailyBriefScheduler,
} = await import('../lib/scoutDailyBrief.js');
const {
  hashScoutContent,
  readScoutProblemContent,
} = await import('../lib/scoutProblemAudit.js');

const NOW = new Date('2026-12-21T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;

const preferences = (overrides = {}) => ({
  scoutEnabled: true,
  [SCOUT_DAILY_BRIEF_PREF]: true,
  scratchpad: {
    files: [
      { id: 'd1', name: 'Problem ideas', updatedAt: NOW.getTime() - 2 * HOUR_MS },
      { id: 'd2', name: 'Algebra draft', updatedAt: NOW.getTime() - HOUR_MS },
    ],
  },
  ...overrides,
});

const member = (overrides = {}) => ({
  id: 'u1',
  firstName: 'Ada',
  firstNameCiphertext: null,
  disabled: false,
  preferences: preferences(),
  activeOrganizationId: 'org-1',
  organizationMemberships: [
    {
      organizationId: 'org-1',
      role: 'owner',
      pageAccess: {},
      organization: { id: 'org-1', name: 'Riverside Open' },
    },
  ],
  ...overrides,
});

const freshBrief = (ageMs = HOUR_MS) => ({
  generatedAt: new Date(NOW.getTime() - ageMs).toISOString(),
  organizationId: 'org-1',
  greeting: 'Earlier brief',
  sections: [{ id: 'fyi', label: 'FYI', items: [{ id: 'old', title: 'Earlier' }] }],
});

beforeEach(() => {
  vi.clearAllMocks();
  canAdministerContent.mockReturnValue(true);
  db.user.update.mockResolvedValue({});
  db.user.findMany.mockResolvedValue([]);
  db.problem.findMany.mockResolvedValue([
    {
      id: 'p1',
      displayId: 'P-1',
      answer: '',
      answerCiphertext: null,
      solution: 'A proof.',
      solutionCiphertext: null,
      updatedAt: NOW,
    },
    {
      id: 'p2',
      displayId: 'P-2',
      answer: '42',
      answerCiphertext: null,
      solution: '',
      solutionCiphertext: null,
      updatedAt: NOW,
    },
  ]);
  db.feedback.findMany.mockResolvedValue([
    {
      id: 'f1',
      feedback: 'Check the edge case for n = 1.',
      feedbackCiphertext: null,
      createdAt: NOW,
      problem: { id: 'p1', displayId: 'P-1' },
    },
  ]);
  db.feedback.count.mockResolvedValue(1);
  db.scoutProblemFinding.findMany.mockResolvedValue([]);
  db.scoutProblemFinding.updateMany.mockResolvedValue({ count: 0 });
  db.testsolveInvite.findMany.mockResolvedValue([
    {
      id: 'ti1',
      createdAt: NOW,
      exam: { id: 'e1', name: 'Spring Open', nameCiphertext: null, timeLimit: 90 },
    },
  ]);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Daily Brief setting and freshness', () => {
  it('is opt-in and follows the Scout account switch', () => {
    expect(scoutDailyBriefAllowed({})).toBe(false);
    expect(scoutDailyBriefAllowed({ [SCOUT_DAILY_BRIEF_PREF]: 'true' })).toBe(false);
    expect(scoutDailyBriefAllowed({ [SCOUT_DAILY_BRIEF_PREF]: true })).toBe(true);
    expect(
      scoutDailyBriefAllowed({ [SCOUT_DAILY_BRIEF_PREF]: true, scoutEnabled: false })
    ).toBe(false);
  });

  it('treats a brief as fresh for less than 24 hours and stale after that', () => {
    expect(isScoutDailyBriefFresh(freshBrief(23 * HOUR_MS), NOW)).toBe(true);
    expect(isScoutDailyBriefFresh(freshBrief(24 * HOUR_MS), NOW)).toBe(false);
    expect(isScoutDailyBriefFresh(freshBrief(-HOUR_MS), NOW)).toBe(false);
    expect(isScoutDailyBriefFresh(null, NOW)).toBe(false);
  });

  it('only exposes a public brief when enabled and fresh', () => {
    const org = { now: NOW, organizationId: 'org-1' };
    expect(publicScoutDailyBrief(preferences(), org)).toBeNull();
    expect(
      publicScoutDailyBrief(
        preferences({ [SCOUT_DAILY_BRIEF_PREF]: false, [SCOUT_DAILY_BRIEF_KEY]: freshBrief() }),
        org
      )
    ).toBeNull();
    expect(
      publicScoutDailyBrief(
        preferences({ [SCOUT_DAILY_BRIEF_KEY]: freshBrief(23 * HOUR_MS) }),
        org
      )
    ).toMatchObject({ greeting: 'Earlier brief' });
    expect(
      publicScoutDailyBrief(
        preferences({ [SCOUT_DAILY_BRIEF_KEY]: freshBrief(24 * HOUR_MS) }),
        org
      )
    ).toBeNull();
  });

  it('hides a brief built for another active workspace', () => {
    const stored = preferences({
      [SCOUT_DAILY_BRIEF_KEY]: { ...freshBrief(), organizationId: 'org-1' },
    });
    expect(publicScoutDailyBrief(stored, { now: NOW, organizationId: 'org-1' })).toMatchObject({
      greeting: 'Earlier brief',
    });
    expect(publicScoutDailyBrief(stored, { now: NOW, organizationId: 'org-2' })).toBeNull();
  });

  it('hides a legacy brief with no workspace id when a workspace is active', () => {
    const { organizationId: _omit, ...legacy } = freshBrief();
    const stored = preferences({ [SCOUT_DAILY_BRIEF_KEY]: legacy });
    expect(publicScoutDailyBrief(stored, { now: NOW, organizationId: 'org-1' })).toBeNull();
  });
});

describe('buildScoutDailyBrief', () => {
  it('lists fixable workspace issues, checks, and drafts with safe internal links', async () => {
    const brief = await buildScoutDailyBrief({ db, user: member(), now: NOW });

    expect(brief.generatedAt).toBe(NOW.toISOString());
    expect(brief.greeting).toBe("Hey Ada, here's what today has in store");

    const byId = Object.fromEntries(brief.sections.map((section) => [section.id, section]));
    const top = byId['top-of-mind'].items;
    expect(top.map((item) => item.title)).toEqual([
      'Open feedback on P-1',
      'P-1 needs an answer',
      'P-2 needs a solution',
      'Test-solve Spring Open',
    ]);
    expect(top[0]).toMatchObject({
      detail: expect.stringContaining('Check the edge case'),
      to: '/problem/p1',
    });
    expect(top[3]).toMatchObject({
      detail: expect.stringContaining('90 minutes'),
      to: '/exams/e1/testsolve',
    });
    expect(top).toHaveLength(4);

    expect(byId.fyi.items[0]).toMatchObject({
      title: 'Scout checked 2 active problems',
      detail: '2 need an answer or solution.',
      to: '/inventory',
    });
    expect(byId.fyi.items[1]).toMatchObject({
      title: '1 open feedback item',
      to: '/profile',
    });

    expect(byId['looking-ahead'].items.map((item) => item.title)).toEqual([
      'Finish “Algebra draft”',
      'Finish “Problem ideas”',
    ]);
    expect(byId['looking-ahead'].items[0].to).toBe('/drafts/d2');

    expect(db.problem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: 'org-1', authorId: 'u1', archiveStatus: 'Active' },
      })
    );
    expect(db.feedback.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          resolved: false,
          isEndorsement: false,
          problem: expect.objectContaining({ organizationId: 'org-1', authorId: 'u1' }),
        }),
      })
    );
    expect(db.testsolveInvite.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: 'org-1', userId: 'u1' }),
      })
    );
  });

  it('reports an all-clear check and does not read general workspace problems without access', async () => {
    canAdministerContent.mockReturnValue(false);
    const user = member({
      organizationMemberships: [
        {
          organizationId: 'org-1',
          role: 'contributor',
          pageAccess: {},
          organization: { id: 'org-1', name: 'Riverside Open' },
        },
      ],
    });
    const brief = await buildScoutDailyBrief({ db, user, now: NOW });
    expect(db.problem.findMany).not.toHaveBeenCalled();
    expect(db.feedback.findMany).not.toHaveBeenCalled();
    expect(db.testsolveInvite.findMany).not.toHaveBeenCalled();
    expect(db.scoutProblemFinding.findMany).toHaveBeenCalled();
    expect(brief.sections.find((section) => section.id === 'fyi').items[0]).toMatchObject({
      title: 'Scout checked your workspace',
      detail: 'No active problems of yours need a check today.',
    });
    expect(brief.sections.some((section) => section.id === 'top-of-mind')).toBe(false);
  });

  it('maps each finding to its own problem code, detail, and link', async () => {
    const secondProblem = {
      ...auditProblem,
      id: 'p-other',
      displayId: 'P-0303',
      latex: 'Solve 2x = 6.',
      answer: '4',
      solution: 'Divide by 2: x = 3.',
      subtasks: [],
      examType: 'Numerical Answer',
    };
    const firstFinding = auditFinding({
      id: 'finding-a',
      problemId: 'p-audit',
      summary: 'First problem summary.',
      detail: 'First problem detail.',
      problem: auditProblem,
    });
    const secondFinding = {
      ...auditFinding({
        id: 'finding-b',
        problemId: 'p-other',
        summary: 'Second problem summary.',
        detail: 'Second problem detail.',
        problem: secondProblem,
      }),
      contentHash: hashScoutContent(readScoutProblemContent(secondProblem)),
    };
    db.scoutProblemFinding.findMany.mockResolvedValue([firstFinding, secondFinding]);
    const brief = await buildScoutDailyBrief({ db, user: member(), now: NOW });
    const items = brief.sections.find((entry) => entry.id === 'scout-errors').items;
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      findingId: 'finding-a',
      title: '[P-0202]:',
      detail: 'First problem summary.',
      more: 'First problem detail.',
      to: '/problem/p-audit',
    });
    expect(items[1]).toMatchObject({
      findingId: 'finding-b',
      title: '[P-0303]:',
      detail: 'Second problem summary.',
      more: 'Second problem detail.',
      to: '/problem/p-other',
    });
  });

  it('returns null when the member has no approved workspace', async () => {
    const brief = await buildScoutDailyBrief({
      db,
      user: member({ organizationMemberships: [] }),
      now: NOW,
    });
    expect(brief).toBeNull();
  });
});

const auditProblem = {
  id: 'p-audit',
  displayId: 'P-0202',
  archiveStatus: 'Active',
  stage: 'Idea',
  officialPlacements: [],
  latex: 'Find x when x + 1 = 3.',
  latexCiphertext: null,
  answer: '3',
  answerCiphertext: null,
  solution: 'Subtract 1 from both sides.',
  solutionCiphertext: null,
  subtasks: [],
  examType: 'Numerical Answer',
};
const auditFinding = (overrides = {}) => ({
  id: 'finding-1',
  problemId: 'p-audit',
  contentHash: hashScoutContent(readScoutProblemContent(auditProblem)),
  category: 'answer',
  summary: 'The stated answer should be 2.',
  detail: 'Subtracting 1 from both sides gives x = 2, not 3.',
  lastConfirmedAt: NOW,
  problem: auditProblem,
  ...overrides,
});

describe('Scout findings in the Daily Brief', () => {
  it('shows confirmed findings for active author problems in the active workspace', async () => {
    db.scoutProblemFinding.findMany.mockResolvedValue([auditFinding()]);
    const brief = await buildScoutDailyBrief({ db, user: member(), now: NOW });
    const section = brief.sections.find((entry) => entry.id === 'scout-errors');
    expect(section).toMatchObject({
      label: 'I believe I found an error on the following problems:',
    });
    expect(section.items).toHaveLength(1);
    expect(section.items[0]).toMatchObject({
      findingId: 'finding-1',
      title: '[P-0202]:',
      detail: 'The stated answer should be 2.',
      more: 'Subtracting 1 from both sides gives x = 2, not 3.',
      to: '/problem/p-audit',
    });
    expect(brief.sections[0].id).toBe('scout-errors');
    expect(brief.organizationId).toBe('org-1');
    expect(db.scoutProblemFinding.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          authorId: 'u1',
          organizationId: 'org-1',
          status: 'open',
          OR: expect.arrayContaining([
            { promptPending: true },
            { promptedAt: { gte: new Date(NOW.getTime() - 24 * HOUR_MS) } },
          ]),
          problem: expect.objectContaining({
            authorId: 'u1',
            organizationId: 'org-1',
            archiveStatus: 'Active',
            stage: { notIn: ['Archived', 'Published', 'Hall of Fame'] },
            officialPlacements: { none: {} },
          }),
        }),
      })
    );
  });

  it('drops a finding whose content hash no longer matches the problem', async () => {
    db.scoutProblemFinding.findMany.mockResolvedValue([
      auditFinding({ contentHash: 'old-hash' }),
    ]);
    const brief = await buildScoutDailyBrief({ db, user: member(), now: NOW });
    expect(brief.sections.some((entry) => entry.id === 'scout-errors')).toBe(false);
  });

  it('shows an author finding even without general problem-page access', async () => {
    canAdministerContent.mockReturnValue(false);
    db.scoutProblemFinding.findMany.mockResolvedValue([auditFinding()]);
    const user = member({
      organizationMemberships: [
        {
          organizationId: 'org-1',
          role: 'contributor',
          pageAccess: {},
          organization: { id: 'org-1', name: 'Riverside Open' },
        },
      ],
    });
    const brief = await buildScoutDailyBrief({ db, user, now: NOW });
    const section = brief.sections.find((entry) => entry.id === 'scout-errors');
    expect(section.items).toHaveLength(1);
    expect(section.items[0]).toMatchObject({ findingId: 'finding-1', title: '[P-0202]:' });
    expect(db.problem.findMany).not.toHaveBeenCalled();
  });

  it('marks a saved finding prompted and starts the seven-day clock', async () => {
    db.scoutProblemFinding.updateMany.mockResolvedValueOnce({ count: 1 });
    const count = await markScoutFindingsPrompted({
      db,
      userId: 'u1',
      brief: {
        sections: [
          { id: 'scout-errors', items: [{ findingId: 'finding-1' }] },
          { id: 'fyi', items: [{ id: 'other' }] },
        ],
      },
      now: NOW,
    });
    expect(count).toBe(1);
    expect(db.scoutProblemFinding.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['finding-1'] },
        authorId: 'u1',
        status: 'open',
        promptPending: true,
      },
      data: {
        promptPending: false,
        promptedAt: NOW,
        nextConfirmAt: new Date(NOW.getTime() + 7 * 24 * HOUR_MS),
      },
    });
  });
});

describe('refreshScoutDailyBriefForUser', () => {
  it('skips a fresh brief without writing or rebuilding it', async () => {
    db.user.findUnique.mockResolvedValueOnce(
      member({ preferences: preferences({ [SCOUT_DAILY_BRIEF_KEY]: freshBrief(23 * HOUR_MS) }) })
    );

    const result = await refreshScoutDailyBriefForUser({ db, userId: 'u1', now: NOW });
    expect(result).toMatchObject({ generated: false, reason: 'fresh' });
    expect(db.problem.findMany).not.toHaveBeenCalled();
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('rebuilds a brief that is 24 hours old and stores it in preferences', async () => {
    db.user.findUnique
      .mockResolvedValueOnce(
        member({ preferences: preferences({ [SCOUT_DAILY_BRIEF_KEY]: freshBrief(24 * HOUR_MS) }) })
      )
      .mockResolvedValueOnce({ preferences: preferences() });

    const result = await refreshScoutDailyBriefForUser({ db, userId: 'u1', now: NOW });
    expect(result.generated).toBe(true);
    expect(result.brief.generatedAt).toBe(NOW.toISOString());
    expect(db.scoutProblemFinding.updateMany).not.toHaveBeenCalled();
    expect(db.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: {
        preferences: expect.objectContaining({
          [SCOUT_DAILY_BRIEF_KEY]: expect.objectContaining({
            generatedAt: NOW.toISOString(),
            greeting: "Hey Ada, here's what today has in store",
          }),
        }),
      },
    });
  });

  it('does not revive a brief when the setting or Scout is off', async () => {
    db.user.findUnique.mockResolvedValueOnce(
      member({ preferences: preferences({ [SCOUT_DAILY_BRIEF_PREF]: false }) })
    );
    await expect(
      refreshScoutDailyBriefForUser({ db, userId: 'u1', now: NOW })
    ).resolves.toMatchObject({ generated: false, reason: 'disabled' });

    db.user.findUnique.mockResolvedValueOnce(
      member({ preferences: preferences({ scoutEnabled: false }) })
    );
    await expect(
      refreshScoutDailyBriefForUser({ db, userId: 'u1', now: NOW })
    ).resolves.toMatchObject({ generated: false, reason: 'scout_disabled' });
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('fails instead of caching a false all-clear when a check query fails', async () => {
    db.user.findUnique.mockResolvedValueOnce(member());
    db.feedback.findMany.mockRejectedValueOnce(new Error('database read failed'));

    await expect(
      refreshScoutDailyBriefForUser({ db, userId: 'u1', now: NOW })
    ).rejects.toThrow(/database read failed/);
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('keeps a fresh brief generated by another replica while it was building', async () => {
    db.user.findUnique
      .mockResolvedValueOnce(member())
      .mockResolvedValueOnce({
        preferences: preferences({ [SCOUT_DAILY_BRIEF_KEY]: freshBrief(10 * 60 * 1000) }),
      });

    const result = await refreshScoutDailyBriefForUser({ db, userId: 'u1', now: NOW });
    expect(result).toMatchObject({ generated: false, reason: 'fresh' });
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('force rebuilds a fresh brief for the active workspace and records its id', async () => {
    db.user.findUnique
      .mockResolvedValueOnce(
        member({ preferences: preferences({ [SCOUT_DAILY_BRIEF_KEY]: freshBrief(1 * HOUR_MS) }) })
      )
      .mockResolvedValueOnce({
        preferences: preferences({ [SCOUT_DAILY_BRIEF_KEY]: freshBrief(1 * HOUR_MS) }),
      });

    const result = await refreshScoutDailyBriefForUser({
      db,
      userId: 'u1',
      now: NOW,
      force: true,
    });
    expect(result.generated).toBe(true);
    expect(result.brief.organizationId).toBe('org-1');
    expect(db.user.update).toHaveBeenCalledTimes(1);
  });

  it('rebuilds a fresh brief from a different active workspace', async () => {
    db.user.findUnique
      .mockResolvedValueOnce(
        member({
          preferences: preferences({
            [SCOUT_DAILY_BRIEF_KEY]: { ...freshBrief(1 * HOUR_MS), organizationId: 'org-old' },
          }),
        })
      )
      .mockResolvedValueOnce({
        preferences: preferences({
          [SCOUT_DAILY_BRIEF_KEY]: {
            ...freshBrief(1 * HOUR_MS),
            organizationId: 'org-old',
          },
        }),
      });

    const result = await refreshScoutDailyBriefForUser({ db, userId: 'u1', now: NOW });
    expect(result.generated).toBe(true);
    expect(result.brief.organizationId).toBe('org-1');
    expect(db.user.update).toHaveBeenCalled();
  });
});

describe('background sweep', () => {
  it('generates only for stale opted-in members', async () => {
    db.user.findMany.mockResolvedValue([
      { id: 'due', preferences: preferences(), activeOrganizationId: 'org-1' },
      {
        id: 'already-fresh',
        activeOrganizationId: 'org-1',
        preferences: preferences({ [SCOUT_DAILY_BRIEF_KEY]: freshBrief(2 * HOUR_MS) }),
      },
      { id: 'off', preferences: { scoutEnabled: true }, activeOrganizationId: 'org-1' },
    ]);
    db.user.findUnique
      .mockResolvedValueOnce(member({ id: 'due' }))
      .mockResolvedValueOnce({ preferences: preferences() });

    const result = await runScoutDailyBriefSweep(db, { now: NOW });
    expect(result).toEqual({ scanned: 3, generated: 1, skipped: 2 });
    expect(db.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          disabled: false,
          preferences: { path: [SCOUT_DAILY_BRIEF_PREF], equals: true },
        },
      })
    );
    expect(db.user.update).toHaveBeenCalledTimes(1);
  });

  it('paginates past the first batch so later opted-in members are not starved', async () => {
    const firstPage = Array.from({ length: 2 }, (_, index) => ({
      id: `u-${index + 1}`,
      activeOrganizationId: 'org-1',
      preferences: preferences({ [SCOUT_DAILY_BRIEF_KEY]: freshBrief(2 * HOUR_MS) }),
    }));
    const secondPage = [
      { id: 'u-3', activeOrganizationId: 'org-1', preferences: preferences() },
      {
        id: 'u-4',
        activeOrganizationId: 'org-1',
        preferences: preferences({ [SCOUT_DAILY_BRIEF_KEY]: freshBrief(2 * HOUR_MS) }),
      },
    ];
    db.user.findMany.mockResolvedValueOnce(firstPage).mockResolvedValueOnce(secondPage);
    db.user.findUnique
      .mockResolvedValueOnce(member({ id: 'u-3' }))
      .mockResolvedValueOnce({ preferences: preferences() });

    const result = await runScoutDailyBriefSweep(db, { now: NOW, batchSize: 2 });
    expect(result).toEqual({ scanned: 4, generated: 1, skipped: 3 });
    expect(db.user.findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ take: 2, orderBy: { id: 'asc' } })
    );
    expect(db.user.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ take: 2, cursor: { id: 'u-2' }, skip: 1 })
    );
  });

  it('runs on a delayed, unref timer without blocking the process', async () => {
    vi.useFakeTimers();
    const scheduler = startScoutDailyBriefScheduler(db, {
      delayMs: 1000,
      intervalMs: 5000,
    });
    expect(db.user.findMany).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(db.user.findMany).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(db.user.findMany).toHaveBeenCalledTimes(2);
    clearTimeout(scheduler.initial);
    clearInterval(scheduler.timer);
  });
});

describe('dismissed findings in the cached brief', () => {
  it('removes only the dismissed finding and drops an empty error section', async () => {
    db.user.findUnique.mockResolvedValue({
      preferences: preferences({
        [SCOUT_DAILY_BRIEF_KEY]: {
          generatedAt: NOW.toISOString(),
          sections: [
            {
              id: 'scout-errors',
              label: 'I believe I found an error on the following problems:',
              items: [{ id: 'scout-finding-f1', findingId: 'f1', title: '[P-1]:' }],
            },
            { id: 'fyi', label: 'FYI', items: [{ id: 'other', title: 'Keep me' }] },
          ],
        },
      }),
    });
    const removed = await removeScoutFindingFromCachedBrief({
      db,
      userId: 'u1',
      findingId: 'f1',
    });
    expect(removed).toBe(true);
    const update = db.user.update.mock.calls[0][0];
    expect(update.data.preferences[SCOUT_DAILY_BRIEF_KEY].sections).toEqual([
      { id: 'fyi', label: 'FYI', items: [{ id: 'other', title: 'Keep me' }] },
    ]);
  });

  it('does nothing when the finding is not in the cached brief', async () => {
    db.user.findUnique.mockResolvedValue({
      preferences: preferences({
        [SCOUT_DAILY_BRIEF_KEY]: {
          generatedAt: NOW.toISOString(),
          sections: [{ id: 'fyi', items: [{ id: 'other' }] }],
        },
      }),
    });
    await expect(
      removeScoutFindingFromCachedBrief({ db, userId: 'u1', findingId: 'missing' })
    ).resolves.toBe(false);
    expect(db.user.update).not.toHaveBeenCalled();
  });
});

describe('Daily Brief interval constant', () => {
  it('matches a 24-hour regeneration window', () => {
    expect(SCOUT_DAILY_BRIEF_INTERVAL_MS).toBe(24 * 60 * 60 * 1000);
  });
});

describe('scoutDailyBriefChatContext', () => {
  it('keeps brief text and safe internal links without internal ids or unsafe paths', () => {
    const context = scoutDailyBriefChatContext({
      generatedAt: NOW.toISOString(),
      greeting: 'Hey Ada',
      organizationId: 'org-1',
      sections: [
        {
          id: 'scout-errors',
          label: 'Errors',
          items: [
            {
              id: 'scout-finding-f1',
              findingId: 'f1',
              title: '[P-1]:',
              detail: 'Wrong answer.',
              more: 'It should be 4.',
              category: 'answer',
              to: '/problem/p1',
            },
            { id: 'x', title: 'Unsafe', detail: 'x', to: 'https://evil.example' },
          ],
        },
      ],
    });
    expect(context.greeting).toBe('Hey Ada');
    expect(context.sections).toHaveLength(1);
    expect(context.sections[0].items[0]).toEqual({
      title: '[P-1]:',
      detail: 'Wrong answer.',
      more: 'It should be 4.',
      category: 'answer',
      to: '/problem/p1',
    });
    expect(context.sections[0].items[0]).not.toHaveProperty('findingId');
    expect(context.sections[0].items[0]).not.toHaveProperty('id');
    expect(context.sections[0].items[1].to).toBeUndefined();
    expect(context).not.toHaveProperty('organizationId');
  });
});
