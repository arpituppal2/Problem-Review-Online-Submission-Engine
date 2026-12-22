/*
  Scout chat width.

  A display preference for the floating Scout dock and the full Scout page.
  The choice lives in localStorage, like the other appearance preferences, and
  is applied as a root data attribute so the CSS width variables update live
  without re-rendering the chat. "Normal" keeps the original 416px dock and
  688px transcript; "Wider" and "Widest" widen both the dock and page content.
*/

export const SCOUT_CHAT_WIDTH_KEY = 'prose:scout-chat-width';
export const SCOUT_CHAT_WIDTH_EVENT = 'prose:scout-chat-width-changed';
export const SCOUT_CHAT_WIDTH_ATTR = 'data-scout-chat-width';

export const SCOUT_CHAT_WIDTH_OPTIONS = Object.freeze([
  { value: 'normal', label: 'Normal' },
  { value: 'wider', label: 'Wider' },
  { value: 'widest', label: 'Widest' },
]);

export const DEFAULT_SCOUT_CHAT_WIDTH = 'normal';

const ALLOWED = new Set(SCOUT_CHAT_WIDTH_OPTIONS.map((option) => option.value));
let memoryWidth = DEFAULT_SCOUT_CHAT_WIDTH;
let storageBlocked = false;

export function normalizeScoutChatWidth(value) {
  return ALLOWED.has(value) ? value : DEFAULT_SCOUT_CHAT_WIDTH;
}

export function getScoutChatWidth() {
  if (storageBlocked || typeof localStorage === 'undefined') return memoryWidth;
  try {
    const raw = localStorage.getItem(SCOUT_CHAT_WIDTH_KEY);
    if (raw === null) return DEFAULT_SCOUT_CHAT_WIDTH;
    memoryWidth = normalizeScoutChatWidth(raw);
    return memoryWidth;
  } catch {
    storageBlocked = true;
    return memoryWidth;
  }
}

export function applyScoutChatWidth(
  value = getScoutChatWidth(),
  root = typeof document !== 'undefined' ? document.documentElement : null
) {
  const width = normalizeScoutChatWidth(value);
  if (root?.setAttribute) root.setAttribute(SCOUT_CHAT_WIDTH_ATTR, width);
  return width;
}

export function setScoutChatWidth(value) {
  const width = normalizeScoutChatWidth(value);
  memoryWidth = width;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SCOUT_CHAT_WIDTH_KEY, width);
      storageBlocked = false;
    }
  } catch {
    /* Private mode: the current session still uses the chosen width. */
    storageBlocked = true;
  }
  applyScoutChatWidth(width);
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(SCOUT_CHAT_WIDTH_EVENT));
  }
  return width;
}
