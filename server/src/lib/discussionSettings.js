export const DISCUSSION_ARCHIVE_DAY_OPTIONS = [3, 7, 14];
export const DEFAULT_DISCUSSION_ARCHIVE_DAYS = 7;

export const normalizeDiscussionArchiveDays = (value) => {
  const days = Number(value);
  return DISCUSSION_ARCHIVE_DAY_OPTIONS.includes(days) ? days : DEFAULT_DISCUSSION_ARCHIVE_DAYS;
};

export const getDiscussionArchiveDays = (settings) =>
  normalizeDiscussionArchiveDays(settings?.discussions?.archiveAfterDays);

export const discussionArchiveCutoff = (days, now = Date.now()) => {
  const safeDays = normalizeDiscussionArchiveDays(days);
  return new Date(now - safeDays * 24 * 60 * 60 * 1000);
};

export const discussionThreadPath = (postId) =>
  `/discussions?thread=${encodeURIComponent(String(postId || ''))}`;

export const discussionThreadUrl = (postId, baseUrl = process.env.CLIENT_URL || 'http://localhost:5173') => {
  const origin = String(baseUrl || 'http://localhost:5173').replace(/\/+$/, '');
  return `${origin}${discussionThreadPath(postId)}`;
};

export const discussionExcerpt = (text, maxLength = 280) => {
  const lines = String(text || '')
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 2)
    .join(' ')
    .trim();
  if (!lines) return '';
  return lines.length > maxLength ? `${lines.slice(0, maxLength - 1).trimEnd()}…` : lines;
};
