import { DISCORD_COLORS, sendDiscordNotification } from '../../lib/discord.js';
import { discussionExcerpt, discussionThreadPath, discussionThreadUrl } from '../../lib/discussionSettings.js';

const tagLabel = (tags = []) =>
  (Array.isArray(tags) ? tags : [])
    .map((tag) => String(tag || '').trim())
    .filter(Boolean)
    .map((tag) => `#${tag}`)
    .join(' ');

const problemLabel = (codes = []) =>
  (Array.isArray(codes) ? codes : [])
    .map((code) => String(code || '').trim())
    .filter(Boolean)
    .join(', ');

// Replace raw `@[token]` markup with canonical mention labels (problem
// display IDs, exam names, or people) so Discord never shows internal tokens.
export const resolveMentionMarkup = (text, mentions = []) => {
  const labels = new Map();
  (Array.isArray(mentions) ? mentions : []).forEach((mention) => {
    if (!mention?.token) return;
    labels.set(
      String(mention.token).toLowerCase(),
      mention.problem?.displayId || mention.label || mention.token
    );
  });
  return String(text || '').replace(/@\[([^\]]+)\]/g, (_, token) => {
    const raw = String(token || '').trim();
    return labels.get(raw.toLowerCase()) || raw;
  });
};

export const buildThreadCreatedNotification = ({
  title,
  body,
  tags,
  authorName,
  problemCodes,
  mentions = [],
  postId,
  baseUrl,
}) => ({
  event: 'newDiscussionThread',
  title: `New thread: ${resolveMentionMarkup(title, mentions) || 'Untitled thread'}`,
  description:
    discussionExcerpt(resolveMentionMarkup(body, mentions)) ||
    'A new discussion thread was opened.',
  fields: [
    { name: 'Author', value: authorName || 'Member', inline: true },
    { name: 'Tags', value: tagLabel(tags) || 'None', inline: true },
    { name: 'Linked Problem', value: problemLabel(problemCodes) || 'None', inline: true },
  ],
  url: discussionThreadUrl(postId, baseUrl),
  path: discussionThreadPath(postId),
  color: DISCORD_COLORS.INDIGO,
  author: authorName ? { name: authorName } : null,
});

export const buildThreadReopenedNotification = ({
  title,
  tags,
  problemCodes,
  mentions = [],
  actorName,
  postId,
  baseUrl,
  viaReply = false,
}) => ({
  event: 'discussionReopened',
  title: `Thread reopened: ${resolveMentionMarkup(title, mentions) || 'Untitled thread'}`,
  description: `${actorName || 'A teammate'} reopened this archived thread${
    viaReply ? ' with a new reply' : ''
  }.`,
  fields: [
    { name: 'Reopened by', value: actorName || 'Member', inline: true },
    { name: 'Tags', value: tagLabel(tags) || 'None', inline: true },
    { name: 'Linked Problem', value: problemLabel(problemCodes) || 'None', inline: true },
  ],
  url: discussionThreadUrl(postId, baseUrl),
  path: discussionThreadPath(postId),
  color: DISCORD_COLORS.EMERALD,
  author: actorName ? { name: actorName } : null,
});

export const notifyThreadCreated = ({ prisma, organizationId, ...payload }) =>
  sendDiscordNotification(
    prisma,
    organizationId,
    buildThreadCreatedNotification(payload)
  ).catch(() => {});

export const notifyThreadReopened = ({ prisma, organizationId, ...payload }) =>
  sendDiscordNotification(
    prisma,
    organizationId,
    buildThreadReopenedNotification(payload)
  ).catch(() => {});
