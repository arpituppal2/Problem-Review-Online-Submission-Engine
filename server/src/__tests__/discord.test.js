import { describe, it, expect, vi } from 'vitest';
import {
  DISCORD_COLORS,
  postToDiscordWebhook,
  sendDiscordNotification,
} from '../lib/discord.js';
import { readDiscordGoToken } from '../lib/discordLinks.js';

describe('Discord Integration', () => {
  describe('postToDiscordWebhook validation', () => {
    it('rejects invalid or non-discord webhook URLs', async () => {
      const res1 = await postToDiscordWebhook(null, {});
      expect(res1.ok).toBe(false);

      const res2 = await postToDiscordWebhook('https://evil.com/api', {});
      expect(res2.ok).toBe(false);
      expect(res2.error).toContain('Webhook URL must start with');
    });

    it('accepts valid discord.com webhook URL format and catches fetch errors', async () => {
      // Mock global fetch
      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 204,
      });

      const res = await postToDiscordWebhook('https://discord.com/api/webhooks/123/abc', {
        content: 'test',
      });
      expect(res.ok).toBe(true);
      expect(res.status).toBe(204);

      global.fetch = originalFetch;
    });
  });

  describe('sendDiscordNotification', () => {
    it('skips when organization has no discord webhook configured or enabled', async () => {
      const mockPrisma = {
        organization: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'org-1',
            name: 'Math Team',
            settings: { discord: { enabled: false, webhookUrl: 'https://discord.com/api/webhooks/123/abc' } },
          }),
        },
      };

      const originalFetch = global.fetch;
      global.fetch = vi.fn();

      await sendDiscordNotification(mockPrisma, 'org-1', {
        event: 'newProblems',
        title: 'New Problem Added',
      });

      expect(global.fetch).not.toHaveBeenCalled();
      global.fetch = originalFetch;
    });

    it('skips when the specific event is disabled in settings.discord.events', async () => {
      const mockPrisma = {
        organization: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'org-1',
            name: 'Math Team',
            settings: {
              discord: {
                enabled: true,
                webhookUrl: 'https://discord.com/api/webhooks/123/abc',
                events: {
                  newProblems: false,
                  newReviews: true,
                },
              },
            },
          }),
        },
      };

      const originalFetch = global.fetch;
      const info = vi.spyOn(console, 'info').mockImplementation(() => {});
      global.fetch = vi.fn();

      try {
        await sendDiscordNotification(mockPrisma, 'org-1', {
          event: 'newProblems',
          title: 'New Problem Added',
        });

        expect(global.fetch).not.toHaveBeenCalled();
        expect(info).toHaveBeenCalledWith('[discord] notification', {
          organizationId: 'org-1',
          event: 'newProblems',
          outcome: 'skipped',
          reason: 'event_disabled',
        });
      } finally {
        global.fetch = originalFetch;
        info.mockRestore();
      }
    });

    it('sends formatted embed when event is enabled', async () => {
      const mockPrisma = {
        organization: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'org-1',
            name: 'Tournament Org',
            settings: {
              discord: {
                enabled: true,
                webhookUrl: 'https://discord.com/api/webhooks/123/abc',
                events: {
                  newProblems: true,
                  newReviews: true,
                },
              },
            },
          }),
        },
      };

      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
      });

      await sendDiscordNotification(mockPrisma, 'org-1', {
        event: 'newReviews',
        title: '✍️ New Review on [AU-0001]',
        description: 'Looks clean and ready for testsolving.',
        fields: [
          { name: 'Reviewer', value: 'Alice', inline: true },
          { name: 'Status', value: 'Ready', inline: true },
        ],
        url: 'https://prose.app/workspace/problems/p-1',
        color: DISCORD_COLORS.EMERALD,
      });

      expect(global.fetch).toHaveBeenCalledTimes(1);
      const call = global.fetch.mock.calls[0];
      expect(call[0]).toBe('https://discord.com/api/webhooks/123/abc');
      const body = JSON.parse(call[1].body);
      expect(body.embeds[0].title).toBe('✍️ New Review on [AU-0001]');
      expect(body.embeds[0].color).toBe(DISCORD_COLORS.EMERALD);
      expect(body.embeds[0].fields).toHaveLength(2);
      expect(body.embeds[0].footer.text).toBe('PROSE • Tournament Org');

      global.fetch = originalFetch;
    });

    it('sends newProblems when enabled and logs safe attempt and success outcomes', async () => {
      const mockPrisma = {
        organization: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'org-1',
            name: 'Tournament Org',
            settings: {
              discord: {
                enabled: true,
                webhookUrl: 'https://discord.com/api/webhooks/123/abc',
                events: { newProblems: true },
              },
            },
          }),
        },
      };
      const originalFetch = global.fetch;
      const info = vi.spyOn(console, 'info').mockImplementation(() => {});
      global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 204 });

      try {
        await sendDiscordNotification(mockPrisma, 'org-1', {
          event: 'newProblems',
          title: 'New Problem Proposed: [AU-0084]',
          description: 'A new problem proposal has been submitted.',
          fields: [
            { name: 'Author', value: 'Ada Lovelace', inline: true },
            { name: 'Difficulty', value: '5', inline: true },
          ],
        });

        expect(global.fetch).toHaveBeenCalledTimes(1);
        const body = JSON.parse(global.fetch.mock.calls[0][1].body);
        expect(body.embeds[0].title).toBe('New Problem Proposed: [AU-0084]');
        expect(body.embeds[0].fields).toEqual([
          { name: 'Author', value: 'Ada Lovelace', inline: true },
          { name: 'Difficulty', value: '5', inline: true },
        ]);
        expect(info).toHaveBeenCalledWith('[discord] notification', {
          organizationId: 'org-1',
          event: 'newProblems',
          outcome: 'attempt',
        });
        expect(info).toHaveBeenCalledWith('[discord] notification', {
          organizationId: 'org-1',
          event: 'newProblems',
          outcome: 'sent',
          status: 204,
        });
      } finally {
        global.fetch = originalFetch;
        info.mockRestore();
      }
    });

    it('adds a Go link button through the signed Discord gate for internal paths', async () => {
    const mockPrisma = {
      organization: {
        findUnique: vi.fn().mockResolvedValue({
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
    };
    const originalFetch = global.fetch;
    global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 204 });

    try {
      await sendDiscordNotification(mockPrisma, 'org-1', {
        event: 'staleAlerts',
        title: 'Review Reminder: [AP-0002] awaits committee review',
        path: '/feedback/AP-0002',
      });

      const body = JSON.parse(global.fetch.mock.calls[0][1].body);
      const button = body.components?.[0]?.components?.[0];
      expect(button).toMatchObject({ type: 2, style: 5, label: 'Go' });
      expect(button.url).toContain('/discord/go?token=');
      expect(body.embeds[0].url).toBe(button.url);
      const token = new URL(button.url).searchParams.get('token');
      expect(readDiscordGoToken(token)).toMatchObject({
        org: 'org-1',
        name: 'Los Angeles Math Tournament',
        path: '/feedback/AP-0002',
      });
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('logs only safe event details when Discord rejects a notification', async () => {
      const mockPrisma = {
        organization: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'org-1',
            name: 'Tournament Org',
            settings: {
              discord: {
                enabled: true,
                webhookUrl: 'https://discord.com/api/webhooks/123/abc',
                events: { newProblems: true },
              },
            },
          }),
        },
      };
      const originalFetch = global.fetch;
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        text: async () => 'unavailable',
      });

      try {
        await sendDiscordNotification(mockPrisma, 'org-1', {
          event: 'newProblems',
          title: 'New Problem Proposed: [AU-0084]',
        });

        expect(warn).toHaveBeenCalledWith('[discord] notification', {
          organizationId: 'org-1',
          event: 'newProblems',
          outcome: 'failed',
          reason: 'webhook_rejected',
          status: 503,
        });
        expect(JSON.stringify(warn.mock.calls)).not.toContain('https://discord.com/api/webhooks/123/abc');
        expect(JSON.stringify(warn.mock.calls)).not.toContain('unavailable');
      } finally {
        global.fetch = originalFetch;
        warn.mockRestore();
      }
    });
  });
});
