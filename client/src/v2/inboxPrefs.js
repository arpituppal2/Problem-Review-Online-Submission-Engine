const STORAGE_KEY = 'prose.inboxPrefs.v1';

export const INBOX_GROUP_BY = [
  { value: 'day', label: 'Day' },
  { value: 'problem', label: 'Problem' },
  { value: 'sender', label: 'Sender' },
  { value: 'none', label: 'No grouping' },
];

export const INBOX_ORDER = [
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
];

export const INBOX_PREFS_DEFAULT = Object.freeze({
  unreadOnly: false,
  groupBy: 'day',
  order: 'newest',
  showRead: true,
  unreadFirst: false,
  showArchived: false,
});

const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);

const normalize = (value = {}) => ({
  unreadOnly: bool(value.unreadOnly, INBOX_PREFS_DEFAULT.unreadOnly),
  groupBy: INBOX_GROUP_BY.some((item) => item.value === value.groupBy)
    ? value.groupBy
    : INBOX_PREFS_DEFAULT.groupBy,
  order: INBOX_ORDER.some((item) => item.value === value.order)
    ? value.order
    : INBOX_PREFS_DEFAULT.order,
  showRead: bool(value.showRead, INBOX_PREFS_DEFAULT.showRead),
  unreadFirst: bool(value.unreadFirst, INBOX_PREFS_DEFAULT.unreadFirst),
  showArchived: bool(value.showArchived, INBOX_PREFS_DEFAULT.showArchived),
});

export function readInboxPrefs() {
  if (typeof window === 'undefined') return { ...INBOX_PREFS_DEFAULT };
  try {
    return normalize(JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '{}'));
  } catch {
    return { ...INBOX_PREFS_DEFAULT };
  }
}

export function writeInboxPrefs(patch = {}) {
  const next = normalize({ ...readInboxPrefs(), ...patch });
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Preferences are optional; the Inbox still works for this session.
    }
  }
  return next;
}