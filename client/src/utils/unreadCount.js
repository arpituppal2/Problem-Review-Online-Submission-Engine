import React from 'react';
import api from './api.js';

/*
  Live unread-notification count, shared by the sidebar's Inbox row and the
  notification bell without a second poll.

  Why a module store rather than context or prop-drilling: the producer is the
  bell (polls /user/notifications every 30s) and the consumer is the Sidebar's
  Inbox nav row — different subtrees of the shell. The Inbox page also writes
  (mark read / dismiss), so the freshest value can come from either surface.
  A tiny external store with useSyncExternalStore keeps every subscriber on the
  same number with no extra requests and no context re-render of the shell.
*/

let count = 0;
const listeners = new Set();

const emit = () => listeners.forEach((fn) => fn());

export const setUnreadCount = (next) => {
  const value = Number.isFinite(next) && next > 0 ? Math.floor(next) : 0;
  if (value === count) return;
  count = value;
  emit();
};

export const subscribeUnreadCount = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export const getUnreadCount = () => count;

/** React hook — mirrors the value the shell and the Inbox page last observed. */
export const useUnreadCount = () =>
  React.useSyncExternalStore(subscribeUnreadCount, getUnreadCount, getUnreadCount);

/*
  The producer. Shared by the sidebar's Inbox row without redundant requests.
  Runs a lightweight poll at 60s intervals when the tab is actively visible.
  Pauses completely when document is hidden / backgrounded, and does a single
  sync upon returning to the tab.
*/
export const useUnreadPoll = (userId) => {
  React.useEffect(() => {
    if (!userId) return undefined;
    let mounted = true;
    const load = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      try {
        const res = await api.get('/user/notifications?inbox=true&limit=1', { cache: false });
        if (mounted) setUnreadCount(res.data.unreadCount);
      } catch {
        /* non-fatal — the dot keeps its last value */
      }
    };
    load();
    const iv = setInterval(load, 60000);
    const handleVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden && mounted) {
        load();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }
    return () => {
      mounted = false;
      clearInterval(iv);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
    };
  }, [userId]);
};
