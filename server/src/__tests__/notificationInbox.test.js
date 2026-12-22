import { describe, expect, it } from 'vitest';
import {
  bulkNotificationAction,
  createWelcomeNotification,
  notificationCategory,
} from '../lib/notificationInbox.js';

describe('notification inbox contract', () => {
  it('restores archived notifications by clearing archivedAt', () => {
    const result = bulkNotificationAction(
      { action: 'restore', ids: ['n1', 'n1'] },
      new Date('2026-11-07T12:00:00.000Z'),
    );
    expect(result).toEqual({
      action: 'restore',
      ids: ['n1'],
      data: { archivedAt: null },
    });
  });

  it('classifies endorsement and workspace notifications for the Inbox tabs', () => {
    expect(notificationCategory('endorsement_received')).toBe('Endorsements');
    expect(notificationCategory('workspace_invite')).toBe('Workspace');
    expect(notificationCategory('stage_changed')).toBe('Updates');
    expect(notificationCategory('feedback_received')).toBe('Reviews');
    expect(notificationCategory('welcome')).toBe('Workspace');
  });

  it('creates one welcome notification per user and workspace', async () => {
    const rows = [];
    const db = {
      notification: {
        findFirst: async ({ where }) =>
          rows.find(
            (row) =>
              row.userId === where.userId &&
              row.organizationId === where.organizationId &&
              row.type === where.type
          ) || null,
        create: async ({ data }) => {
          const row = { id: `n${rows.length + 1}`, ...data };
          rows.push(row);
          return row;
        },
      },
    };

    const first = await createWelcomeNotification(db, {
      userId: 'user-1',
      organizationId: 'org-1',
    });
    const second = await createWelcomeNotification(db, {
      userId: 'user-1',
      organizationId: 'org-1',
    });

    expect(rows).toHaveLength(1);
    expect(first).toMatchObject({
      title: 'Welcome to PROSE',
      type: 'welcome',
      actionPath: '/home',
    });
    expect(second.id).toBe(first.id);
    expect(await createWelcomeNotification(db, { userId: 'user-1', organizationId: '' })).toBeNull();
  });
});
