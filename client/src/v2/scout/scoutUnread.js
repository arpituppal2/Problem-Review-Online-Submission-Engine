import { useEffect, useState } from 'react';

// Per-thread unread markers for replies that finished while the member was
// looking elsewhere. Shared by the sidebar dot, the Scout header history menu,
// the dock recent list and the bottom-bar history popover.
const KEY = 'prose.scout.unreadThreads';
const CHANGE = 'prose:scout-unread-changed';
const MAX_UNREAD = 20;

const readRaw = () => {
  try { return window.localStorage.getItem(KEY) || ''; } catch { return ''; }
};
const parse = (raw) => {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const ids = [];
    for (const id of parsed) {
      if (typeof id === 'string' && id && !ids.includes(id)) ids.push(id);
    }
    return ids.slice(-MAX_UNREAD);
  } catch {
    return [];
  }
};
let cachedRaw = null;
let cached = [];

export const getScoutUnreadThreads = () => {
  const raw = readRaw();
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cached = parse(raw);
  }
  return cached;
};

const notify = () => {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGE));
};

const store = (ids) => {
  try {
    if (ids.length) window.localStorage.setItem(KEY, JSON.stringify(ids));
    else window.localStorage.removeItem(KEY);
  } catch { /* private mode */ }
  cachedRaw = ids.length ? JSON.stringify(ids) : '';
  cached = ids;
  notify();
};

export const markScoutThreadUnread = (id) => {
  const threadId = String(id || '').trim();
  if (!threadId) return;
  const current = getScoutUnreadThreads();
  if (current.includes(threadId)) return;
  store([...current, threadId].slice(-MAX_UNREAD));
};

export const clearScoutThreadUnread = (id) => {
  const threadId = String(id || '').trim();
  if (!threadId) return;
  const current = getScoutUnreadThreads();
  if (!current.includes(threadId)) return;
  store(current.filter((item) => item !== threadId));
};

export const clearAllScoutUnread = () => {
  if (getScoutUnreadThreads().length) store([]);
  else if (cachedRaw !== null && cachedRaw !== '' && readRaw() === '') {
    cachedRaw = '';
    cached = [];
  }
};

export const isScoutThreadUnread = (id) => {
  const threadId = String(id || '').trim();
  return Boolean(threadId && getScoutUnreadThreads().includes(threadId));
};

export function useScoutUnreadThreads() {
  const [ids, setIds] = useState(getScoutUnreadThreads);
  useEffect(() => {
    const update = () => setIds(getScoutUnreadThreads());
    update();
    window.addEventListener(CHANGE, update);
    return () => window.removeEventListener(CHANGE, update);
  }, []);
  return ids;
}
