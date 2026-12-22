/**
 * PROSE Discord Webhook Integration
 *
 * Broadcasts workspace events directly into configured Discord channels:
 * - New problem proposals & idea dumps
 * - New reviews, feedback, and endorsements
 * - Logged testsolves and solve times
 * - Stale review alerts (> 7 days without review)
 */

import { discordGoUrl } from './discordLinks.js';

export const DISCORD_COLORS = {
  BLURPLE: 0x5865f2,
  EMERALD: 0x10b981,
  AMBER: 0xf59e0b,
  ROSE: 0xf43f5e,
  INDIGO: 0x6366f1,
  CYAN: 0x06b6d4,
};

// One canonical event catalog shared by the settings UI and the server
// dispatcher. Legacy keys (problemReady/examPublished/testsolveCompleted) are
// not server events and are not stored.
export const DISCORD_EVENT_CATALOG = [
  { key: 'newProblems', label: 'New problems' },
  { key: 'newReviews', label: 'New reviews and feedback' },
  { key: 'testsolves', label: 'Testsolves' },
  { key: 'staleAlerts', label: 'Stale review alerts' },
  { key: 'newDiscussionThread', label: 'New discussion threads' },
  { key: 'discussionReopened', label: 'Reopened discussions' },
];

export const DISCORD_EVENT_KEYS = DISCORD_EVENT_CATALOG.map((entry) => entry.key);

// Accept the old test-solve key so a switch saved before this change keeps
// controlling the server's `testsolves` notification.
const LEGACY_EVENT_ALIASES = {
  testsolves: 'testsolveCompleted',
};

export const normalizeDiscordEventMap = (input = {}, base = {}) => {
  const source = input && typeof input === 'object' ? input : {};
  const previous = base && typeof base === 'object' ? base : {};
  return DISCORD_EVENT_KEYS.reduce((next, key) => {
    const legacy = LEGACY_EVENT_ALIASES[key];
    const raw = source[key] !== undefined ? source[key] : legacy ? source[legacy] : undefined;
    next[key] = raw !== undefined ? !!raw : previous[key] !== undefined ? !!previous[key] : true;
    return next;
  }, {});
};

/**
 * Sends a raw Discord webhook payload via native fetch.
 * Returns { ok, status, error }. Never throws.
 */
export const postToDiscordWebhook = async (webhookUrl, payload) => {
  if (!webhookUrl || typeof webhookUrl !== 'string') {
    return { ok: false, error: 'Invalid Discord webhook URL.' };
  }
  if (!webhookUrl.startsWith('https://discord.com/api/webhooks/') &&
      !webhookUrl.startsWith('https://canary.discord.com/api/webhooks/') &&
      !webhookUrl.startsWith('https://ptb.discord.com/api/webhooks/')) {
    return { ok: false, error: 'Webhook URL must start with https://discord.com/api/webhooks/' };
  }

  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return { ok: false, status: res.status, error: `Discord responded with HTTP ${res.status}: ${text.slice(0, 150)}` };
    }
    return { ok: true, status: res.status };
  } catch (err) {
    return { ok: false, error: err.message || 'Network error reaching Discord.' };
  }
};

/**
 * High-level notification dispatcher. Checks org settings and fires asynchronously.
 * Never blocks API responses or throws unhandled errors.
 */
const logDiscordOutcome = (method, organizationId, event, outcome, details = {}) => {
  console[method]('[discord] notification', {
    organizationId: organizationId || null,
    event: event || null,
    outcome,
    ...details,
  });
};

export const sendDiscordNotification = async (prisma, organizationId, {
  event,
  title,
  description,
  fields = [],
  url = null,
  path = null,
  buttonLabel = 'Go',
  color = DISCORD_COLORS.BLURPLE,
  author = null,
}) => {
  logDiscordOutcome('info', organizationId, event, 'attempt');
  if (!prisma || !prisma.organization || !organizationId) {
    logDiscordOutcome('info', organizationId, event, 'skipped', { reason: 'missing_dispatch_context' });
    return;
  }

  try {
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true, settings: true },
    });
    if (!org) {
      logDiscordOutcome('info', organizationId, event, 'skipped', { reason: 'organization_not_found' });
      return;
    }

    const discord = org.settings?.discord;
    if (!discord || !discord.enabled || !discord.webhookUrl) {
      const reason = !discord
        ? 'discord_not_configured'
        : !discord.enabled
          ? 'discord_disabled'
          : 'webhook_missing';
      logDiscordOutcome('info', organizationId, event, 'skipped', { reason });
      return;
    }

    const events = discord.events || {};
    // If event is explicitly disabled, skip. Check the canonical key first,
    // then its legacy alias so older saved settings keep working.
    if (event) {
      const alias = LEGACY_EVENT_ALIASES[event];
      const disabled =
        events[event] !== undefined ? events[event] === false : alias ? events[alias] === false : false;
      if (disabled) {
        logDiscordOutcome('info', organizationId, event, 'skipped', { reason: 'event_disabled' });
        return;
      }
    }

    const embed = {
      title: String(title || 'PROSE Notification').slice(0, 256),
      color: Number(color) || DISCORD_COLORS.BLURPLE,
      timestamp: new Date().toISOString(),
      footer: {
        text: `PROSE • ${org.name || 'Math Contest Platform'}`,
      },
    };

    if (description) {
      embed.description = String(description).slice(0, 2048);
    }
    // Internal paths get a signed Go link so the click checks workspace
    // membership before the destination opens. Raw URLs stay supported for
    // callers that already provide an absolute link.
    const linkUrl = path
      ? discordGoUrl({
          organizationId,
          path,
          organizationName: org.name || '',
          baseUrl: process.env.CLIENT_URL,
        })
      : url;
    if (linkUrl) {
      embed.url = linkUrl;
    }
    if (author?.name) {
      embed.author = {
        name: String(author.name).slice(0, 256),
        icon_url: author.iconUrl || undefined,
      };
    }
    if (Array.isArray(fields) && fields.length > 0) {
      embed.fields = fields
        .filter((f) => f && f.name && f.value !== undefined)
        .map((f) => ({
          name: String(f.name).slice(0, 256),
          value: String(f.value || '—').slice(0, 1024),
          inline: Boolean(f.inline),
        }))
        .slice(0, 25);
    }

    const payload = {
      username: 'PROSE',
      embeds: [embed],
    };
    if (linkUrl && /^https?:\/\//i.test(linkUrl)) {
      payload.components = [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 5,
              label: String(buttonLabel || 'Go').trim().slice(0, 80) || 'Go',
              url: linkUrl,
            },
          ],
        },
      ];
    }

    const result = await postToDiscordWebhook(discord.webhookUrl, payload);
    if (!result.ok) {
      logDiscordOutcome('warn', organizationId, event, 'failed', {
        reason: result.status ? 'webhook_rejected' : 'delivery_failed',
        ...(result.status ? { status: result.status } : {}),
      });
      return;
    }
    logDiscordOutcome('info', organizationId, event, 'sent', { status: result.status });
  } catch {
    logDiscordOutcome('warn', organizationId, event, 'failed', { reason: 'dispatcher_error' });
  }
};
