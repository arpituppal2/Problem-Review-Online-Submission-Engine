import { afterEach, describe, it, expect, vi } from 'vitest';
import { readDiscordGoToken } from '../lib/discordLinks.js';
import {
  STALE_REVIEW_NOTIFICATION_TYPE,
  isProblemActive,
  isProblemEndorsed,
  isProblemStaleReview,
  buildStaleReviewNotification,
  archiveLegacyReviewReminders,
  runStaleReviewSweep,
  startStaleReviewNotifier,
} from '../lib/staleReviewNotifier.js';

describe('isProblemActive', () => {
  it('returns false for archived or officially placed problems', () => {
    expect(isProblemActive({ stage: 'Archived', archiveStatus: 'Active' })).toBe(false);
    expect(isProblemActive({ stage: 'Active', archiveStatus: 'Archived' })).toBe(false);
    expect(isProblemActive({ stage: 'Active', archiveStatus: 'Retired' })).toBe(false);
    expect(isProblemActive({ stage: 'Hall of Fame', archiveStatus: 'Active' })).toBe(false);
    expect(isProblemActive({ stage: 'Published', archiveStatus: 'Active' })).toBe(false);
    expect(isProblemActive({ stage: 'Active', archiveStatus: 'Active', officialPlacements: [{ id: 'p1' }] })).toBe(false);
  });

  it('returns true for active, non-archived problems', () => {
    expect(isProblemActive({ stage: 'Idea', archiveStatus: 'Active', officialPlacements: [] })).toBe(true);
    expect(isProblemActive({ stage: 'Active', archiveStatus: 'Active', officialPlacements: [] })).toBe(true);
    expect(isProblemActive({ stage: 'Needs Review', archiveStatus: 'Active' })).toBe(true);
  });
});

describe('isProblemEndorsed', () => {
  it('returns true when stage is Endorsed, endorsements count > 0, or has endorsement feedback', () => {
    expect(isProblemEndorsed({ stage: 'Endorsed', endorsements: 0, feedbacks: [] })).toBe(true);
    expect(isProblemEndorsed({ stage: 'Active', endorsements: 1, feedbacks: [] })).toBe(true);
    expect(
      isProblemEndorsed({
        stage: 'Active',
        endorsements: 0,
        feedbacks: [{ isEndorsement: true }],
      })
    ).toBe(true);
  });

  it('returns false when problem has no endorsements', () => {
    expect(isProblemEndorsed({ stage: 'Idea', endorsements: 0, feedbacks: [] })).toBe(false);
    expect(
      isProblemEndorsed({
        stage: 'Active',
        endorsements: 0,
        feedbacks: [{ isEndorsement: false, resolved: true }],
      })
    ).toBe(false);
  });
});

describe('isProblemStaleReview', () => {
  const NOW = 1700000000000;
  const EIGHT_DAYS_AGO = new Date(NOW - 8 * 24 * 60 * 60 * 1000).toISOString();
  const THREE_DAYS_AGO = new Date(NOW - 3 * 24 * 60 * 60 * 1000).toISOString();

  it('returns false if problem is not active or is endorsed', () => {
    expect(
      isProblemStaleReview(
        { stage: 'Archived', archiveStatus: 'Archived', createdAt: EIGHT_DAYS_AGO, feedbacks: [] },
        NOW
      )
    ).toBe(false);
    expect(
      isProblemStaleReview(
        { stage: 'Endorsed', archiveStatus: 'Active', createdAt: EIGHT_DAYS_AGO, feedbacks: [] },
        NOW
      )
    ).toBe(false);
  });

  it('returns false if problem has unresolved reviews (someone is actively reviewing/editing)', () => {
    expect(
      isProblemStaleReview(
        {
          stage: 'Active',
          archiveStatus: 'Active',
          createdAt: EIGHT_DAYS_AGO,
          feedbacks: [{ isEndorsement: false, resolved: false, createdAt: EIGHT_DAYS_AGO }],
        },
        NOW
      )
    ).toBe(false);
  });

  it('returns true for 0 reviews when created > 7 days ago', () => {
    expect(
      isProblemStaleReview(
        {
          stage: 'Idea',
          archiveStatus: 'Active',
          createdAt: EIGHT_DAYS_AGO,
          endorsements: 0,
          feedbacks: [],
        },
        NOW
      )
    ).toBe(true);
  });

  it('returns false for 0 reviews when created < 7 days ago', () => {
    expect(
      isProblemStaleReview(
        {
          stage: 'Idea',
          archiveStatus: 'Active',
          createdAt: THREE_DAYS_AGO,
          endorsements: 0,
          feedbacks: [],
        },
        NOW
      )
    ).toBe(false);
  });

  it('does not prompt again after any review has been filed, even if it was resolved over a week ago', () => {
    expect(
      isProblemStaleReview(
        {
          stage: 'Active',
          archiveStatus: 'Active',
          createdAt: EIGHT_DAYS_AGO,
          endorsements: 0,
          feedbacks: [
            { id: 'f1', isEndorsement: false, resolved: true, createdAt: EIGHT_DAYS_AGO, updatedAt: EIGHT_DAYS_AGO },
          ],
        },
        NOW
      )
    ).toBe(false);
  });

  it('returns false when all reviews are resolved but a review happened within the last 7 days', () => {
    expect(
      isProblemStaleReview(
        {
          stage: 'Active',
          archiveStatus: 'Active',
          createdAt: EIGHT_DAYS_AGO,
          endorsements: 0,
          feedbacks: [
            { id: 'f1', isEndorsement: false, resolved: true, createdAt: THREE_DAYS_AGO, updatedAt: THREE_DAYS_AGO },
          ],
        },
        NOW
      )
    ).toBe(false);
  });
});

describe('buildStaleReviewNotification', () => {
  it('formats title, message, difficulty, tags, and call-to-action path', () => {
    const notif = buildStaleReviewNotification({
      id: 'prob-123',
      displayId: 'I-0042',
      difficulty: 'Medium',
      topics: ['Algebra', 'Number Theory'],
    });

    expect(notif.type).toBe(STALE_REVIEW_NOTIFICATION_TYPE);
    expect(notif.title).toBe('[I-0042] needs a reviewer');
    expect(notif.message).toBe(
      'You have solved problems here before. [I-0042] is still waiting for a review — difficulty [Medium], tags [Algebra, Number Theory].'
    );
    expect(notif.actionPath).toBe('/feedback/I-0042');
  });

  it('handles fallback difficulty and missing topics gracefully', () => {
    const notif = buildStaleReviewNotification({
      id: 'prob-999',
      displayId: null,
      difficulty: '',
      topics: [],
    });

    expect(notif.title).toBe('[prob-999] needs a reviewer');
    expect(notif.message).toBe(
      'You have solved problems here before. [prob-999] is still waiting for a review — difficulty [Unrated], tags [General].'
    );
    expect(notif.actionPath).toBe('/feedback/prob-999');
  });
});

describe('runStaleReviewSweep', () => {
  const NOW = 1700000000000;
  const EIGHT_DAYS_AGO = new Date(NOW - 8 * 24 * 60 * 60 * 1000).toISOString();

  it('sends targeted reminders only to known solvers, never the author or an existing reviewer', async () => {
    const createdNotifications = [];
    let recipientQuery = null;

    const mockDb = {
      problem: {
        findMany: async () => [
          {
            id: 'p1',
            displayId: 'I-0001',
            organizationId: 'org-1',
            authorId: 'author-1',
            stage: 'Idea',
            archiveStatus: 'Active',
            endorsements: 0,
            difficulty: 'Easy',
            topics: ['Algebra'],
            createdAt: EIGHT_DAYS_AGO,
            feedbacks: [],
            officialPlacements: [],
          },
        ],
      },
      notification: {
        findFirst: async () => null, // No recent notifications
        createMany: async ({ data }) => {
          createdNotifications.push(...data);
          return { count: data.length };
        },
      },
      user: {
        findMany: async (args) => {
          recipientQuery = args;
          return [{ id: 'solver-1' }, { id: 'solver-2' }];
        },
      },
    };

    const result = await runStaleReviewSweep(mockDb, { organizationId: 'org-1', now: NOW });

    expect(result.notifiedProblems.length).toBe(1);
    expect(result.notifiedProblems[0].displayId).toBe('I-0001');
    expect(result.notifiedProblems[0].recipientsCount).toBe(2);
    expect(result.notificationsSent).toBe(2);

    expect(recipientQuery.where.id).toEqual({ not: 'author-1' });
    expect(recipientQuery.where.feedbacks).toEqual({ none: { problemId: 'p1' } });
    expect(recipientQuery.where.organizationMemberships).toEqual({
      some: { organizationId: 'org-1', status: 'approved' },
    });
    expect(recipientQuery.where.OR).toEqual([
      { reviewAttempts: { some: { organizationId: 'org-1' } } },
      { feedbacks: { some: { problem: { organizationId: 'org-1' } } } },
    ]);

    expect(createdNotifications.map((row) => row.userId)).toEqual(['solver-1', 'solver-2']);
    expect(createdNotifications[0].title).toBe('[I-0001] needs a reviewer');
    expect(createdNotifications[0].message).toBe(
      'You have solved problems here before. [I-0001] is still waiting for a review — difficulty [Easy], tags [Algebra].'
    );
    expect(createdNotifications[0].actionPath).toBe('/feedback/I-0001');
  });

  it('adds a signed Go button to the Discord review reminder', async () => {
    const originalFetch = global.fetch;
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 204 });
    global.fetch = fetchMock;
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const mockDb = {
      problem: {
        findMany: async () => [
          {
            id: 'p1',
            displayId: 'AP-0002',
            organizationId: 'org-1',
            authorId: 'author-1',
            stage: 'Idea',
            archiveStatus: 'Active',
            endorsements: 0,
            difficulty: 3,
            topics: ['Combinatorics', 'Geometry'],
            createdAt: EIGHT_DAYS_AGO,
            feedbacks: [],
            officialPlacements: [],
          },
        ],
      },
      organization: {
        findUnique: async () => ({
          id: 'org-1',
          name: 'Los Angeles Math Tournament',
          settings: {
            discord: {
              enabled: true,
              webhookUrl: 'https://discord.com/api/webhooks/123/abc',
              events: { staleAlerts: true },
            },
          },
        }),
      },
      notification: {
        findFirst: async () => null,
        createMany: async () => ({ count: 1 }),
      },
      user: { findMany: async () => [{ id: 'solver-1' }] },
    };

    try {
      await runStaleReviewSweep(mockDb, { organizationId: 'org-1', now: NOW });
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      const body = JSON.parse(fetchMock.mock.calls[0][1].body);
      const button = body.components?.[0]?.components?.[0];
      expect(button).toMatchObject({ type: 2, style: 5, label: 'Go' });
      expect(button.url).toContain('/discord/go?token=');
      const token = new URL(button.url).searchParams.get('token');
      expect(readDiscordGoToken(token)).toMatchObject({
        org: 'org-1',
        name: 'Los Angeles Math Tournament',
        path: '/feedback/AP-0002',
      });
    } finally {
      global.fetch = originalFetch;
      info.mockRestore();
    }
  });

  it('sends nothing when no eligible solvers exist', async () => {
    const mockDb = {
      problem: {
        findMany: async () => [
          {
            id: 'p1',
            displayId: 'I-0001',
            organizationId: 'org-1',
            authorId: 'author-1',
            stage: 'Idea',
            archiveStatus: 'Active',
            endorsements: 0,
            difficulty: 'Easy',
            topics: ['Algebra'],
            createdAt: EIGHT_DAYS_AGO,
            feedbacks: [],
            officialPlacements: [],
          },
        ],
      },
      notification: {
        findFirst: async () => null,
        createMany: async () => {
          throw new Error('should not create notifications without eligible solvers');
        },
      },
      user: { findMany: async () => [] },
    };

    const result = await runStaleReviewSweep(mockDb, { organizationId: 'org-1', now: NOW });

    expect(result.notifiedProblems.length).toBe(0);
    expect(result.notificationsSent).toBe(0);
  });

  it('skips problems that were already notified within the 7-day cooldown', async () => {
    const createdNotifications = [];

    const mockDb = {
      problem: {
        findMany: async () => [
          {
            id: 'p1',
            displayId: 'I-0001',
            organizationId: 'org-1',
            stage: 'Idea',
            archiveStatus: 'Active',
            endorsements: 0,
            difficulty: 'Easy',
            topics: ['Algebra'],
            createdAt: EIGHT_DAYS_AGO,
            feedbacks: [],
            officialPlacements: [],
          },
        ],
      },
      notification: {
        findFirst: async () => ({ id: 'existing-notif' }), // Already notified recently!
        createMany: async ({ data }) => {
          createdNotifications.push(...data);
          return { count: data.length };
        },
      },
      user: {
        findMany: async () => [{ id: 'solver-1' }],
      },
    };

    const result = await runStaleReviewSweep(mockDb, { organizationId: 'org-1', now: NOW });

    expect(result.notifiedProblems.length).toBe(0);
    expect(result.notificationsSent).toBe(0);
    expect(createdNotifications.length).toBe(0);
  });
});

describe('startStaleReviewNotifier', () => {
  afterEach(() => vi.useRealTimers());

  it('cleans up at boot but waits six hours before the first review sweep', async () => {
    vi.useFakeTimers();
    const cleanupQueries = [];
    const problemQueries = [];
    const mockDb = {
      problem: {
        findMany: async (args) => {
          problemQueries.push(args);
          return [];
        },
      },
      notification: {
        updateMany: async (args) => {
          cleanupQueries.push(args);
          return { count: 0 };
        },
      },
    };

    const notifier = startStaleReviewNotifier(mockDb);
    await vi.advanceTimersByTimeAsync(0);

    expect(cleanupQueries).toHaveLength(1);
    expect(cleanupQueries[0].where.title).toEqual({ endsWith: 'needs a review!' });
    expect(problemQueries).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000 - 1);
    expect(problemQueries).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1);
    expect(problemQueries).toHaveLength(1);
    expect(problemQueries[0].include.feedbacks).toBeTruthy();

    clearTimeout(notifier.initial);
    clearInterval(notifier.timer);
  });
});

describe('archiveLegacyReviewReminders', () => {
  it('archives, rather than deletes, only the old broadcast reminders', async () => {
    let update = null;
    const now = new Date('2026-11-13T12:00:00.000Z');
    const mockDb = {
      notification: {
        updateMany: async (args) => {
          update = args;
          return { count: 4 };
        },
      },
    };

    const archived = await archiveLegacyReviewReminders(mockDb, now);

    expect(archived).toBe(4);
    expect(update.where).toEqual({
      type: STALE_REVIEW_NOTIFICATION_TYPE,
      archivedAt: null,
      title: { endsWith: 'needs a review!' },
    });
    expect(update.data).toEqual({ archivedAt: now, isRead: true });
  });
});
