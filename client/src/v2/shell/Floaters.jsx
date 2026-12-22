import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Clock, X } from 'lucide-react';
import ThinkingOrb from '../scout/ThinkingOrb.jsx';
import api from '../../utils/api.js';
import { usePhoneViewport } from './usePhoneViewport.js';
import { useScoutUnreadThreads } from '../scout/scoutUnread.js';

/* Linear-style bottom bar: up to three recent thread pills (oldest to newest),
   the Scout toggle and the plain Chat history popover. Every control stays
   behind the hard-off gate. */
const ACTIVE_KEY = 'prose.scout.activeThread';
const RECENT_KEY = 'prose.scout.recentThreads';
const MAX_RECENT = 3;

const activeId = () => {
  try { return window.localStorage.getItem(ACTIVE_KEY) || ''; } catch { return ''; }
};
const setStoredActive = (id) => {
  try { if (id) window.localStorage.setItem(ACTIVE_KEY, id); else window.localStorage.removeItem(ACTIVE_KEY); } catch { /* private mode */ }
};
const readRecent = () => {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(RECENT_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    const ids = [];
    for (const id of parsed) {
      if (typeof id === 'string' && id && !ids.includes(id)) ids.push(id);
    }
    return ids.slice(-MAX_RECENT);
  } catch { return []; }
};
const storeRecent = (ids) => {
  try { window.localStorage.setItem(RECENT_KEY, JSON.stringify(ids)); } catch { /* private mode */ }
};

const relativeTime = (iso) => {
  const time = new Date(iso || 0).getTime();
  if (!Number.isFinite(time)) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000));
  if (seconds < 45) return 'now';
  if (seconds < 3600) return `${Math.max(1, Math.floor(seconds / 60))}m`;
  if (seconds < 86400) return `${Math.max(1, Math.floor(seconds / 3600))}h`;
  if (seconds < 7 * 86400) return `${Math.max(1, Math.floor(seconds / 86400))}d`;
  return `${Math.max(1, Math.floor(seconds / (7 * 86400)))}w`;
};

const dayGroup = (iso) => {
  const time = new Date(iso || 0);
  if (!Number.isFinite(time.getTime())) return 'Older';
  const now = new Date();
  const startOf = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.floor((startOf(now) - startOf(time)) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return 'Older';
};

export default function Floaters({
  onScout, scoutOpen = false, scoutEnabled = false,
  onOpenThread = null, currentThreadId = null, dockThreadId = null,
  scoutPage = false, hasScoutThread = false,
}) {
  const [threads, setThreads] = useState([]);
  const [active, setActive] = useState(activeId);
  const [recentIds, setRecentIds] = useState(readRecent);
  const [historyOpen, setHistoryOpen] = useState(false);
  const recentRef = useRef(recentIds);
  recentRef.current = recentIds;
  const pendingCreatedRef = useRef('');
  const prevScoutOpenRef = useRef(scoutOpen);
  const scoutOpenRef = useRef(scoutOpen);
  scoutOpenRef.current = scoutOpen;
  const phone = usePhoneViewport();
  const unreadThreads = useScoutUnreadThreads();

  const updateRecent = useCallback((updater) => {
    const previous = recentRef.current;
    const next = updater(previous).slice(-MAX_RECENT);
    if (next.length === previous.length && next.every((id, index) => id === previous[index])) return;
    recentRef.current = next;
    storeRecent(next);
    setRecentIds(next);
  }, []);
  const remember = useCallback((id) => {
    if (!id) return;
    updateRecent((previous) => [...previous.filter((item) => item !== id), id]);
  }, [updateRecent]);
  // Clicking or opening an existing thread keeps its place in the recent row.
  // Only sending a new message (or a newly created chat arriving) bumps it.
  const addIfMissing = useCallback((id) => {
    if (!id) return;
    updateRecent((previous) => (previous.includes(id) ? previous : [...previous, id]));
  }, [updateRecent]);
  const forget = useCallback((id) => {
    if (!id) return;
    updateRecent((previous) => previous.includes(id) ? previous.filter((item) => item !== id) : previous);
  }, [updateRecent]);

  const load = useCallback(() => {
    Promise.resolve(api.get('/ai/scout/threads', { params: { limit: 20 } }))
      .then((res) => {
        const rows = Array.isArray(res?.data?.threads) ? res.data.threads : [];
        setThreads(rows);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!scoutEnabled) return undefined;
    // A child chat effect can clear or set the stored thread before this
    // listener is attached (they run first on mount). Re-read the stored id
    // so the pills match the chat that is actually open after a reload.
    const storedActive = activeId();
    let storedRecent = readRecent();
    if (storedActive && !storedRecent.includes(storedActive)) {
      storedRecent = [...storedRecent, storedActive].slice(-MAX_RECENT);
      storeRecent(storedRecent);
    }
    recentRef.current = storedRecent;
    setRecentIds(storedRecent);
    setActive(storedActive);
    pendingCreatedRef.current = '';
    load();
    const changed = (event) => {
      load();
      const id = event?.detail?.id;
      if (event?.detail?.deleted) {
        if (id) forget(id);
        return;
      }
      if (id) {
        setActive(id);
        setStoredActive(id);
      }
    };
    const cleared = () => {
      setActive('');
      setStoredActive('');
    };
    const activated = (event) => {
      const id = event?.detail?.id;
      if (!id) return;
      setActive(id);
      setStoredActive(id);
      // A newly created chat stays in the Scout popup until that popup closes.
      if (event?.detail?.created && scoutOpenRef.current) {
        pendingCreatedRef.current = id;
        return;
      }
      pendingCreatedRef.current = '';
      addIfMissing(id);
    };
    const sent = (event) => {
      const id = event?.detail?.id;
      if (!id) return;
      // A newly created chat stays in the popup until the popup closes.
      if (pendingCreatedRef.current === id && scoutOpenRef.current) return;
      pendingCreatedRef.current = '';
      remember(id);
    };
    const dockClose = (event) => {
      const id = event?.detail?.id;
      if (!id) return;
      const mode = event?.detail?.mode || 'minimize';
      if (mode === 'dismiss') {
        if (recentRef.current.includes(id)) forget(id);
        else if (pendingCreatedRef.current === id) {
          pendingCreatedRef.current = '';
          remember(id);
        }
      } else {
        addIfMissing(id);
      }
    };
    window.addEventListener('prose:scout-threads-changed', changed);
    window.addEventListener('prose:scout-active-cleared', cleared);
    window.addEventListener('prose:scout-active', activated);
    window.addEventListener('prose:scout-message-sent', sent);
    window.addEventListener('prose:scout-dock-close', dockClose);
    return () => {
      window.removeEventListener('prose:scout-threads-changed', changed);
      window.removeEventListener('prose:scout-active-cleared', cleared);
      window.removeEventListener('prose:scout-active', activated);
      window.removeEventListener('prose:scout-message-sent', sent);
      window.removeEventListener('prose:scout-dock-close', dockClose);
    };
  }, [scoutEnabled, load, forget, remember, addIfMissing]);

  // Fallback for callers that close a popup without a dock-close event: a
  // newly created chat moves into the bottom row once the popup is closed.
  useEffect(() => {
    const wasOpen = prevScoutOpenRef.current;
    prevScoutOpenRef.current = scoutOpen;
    if (!scoutEnabled || !wasOpen || scoutOpen) return;
    const id = pendingCreatedRef.current;
    if (!id) return;
    pendingCreatedRef.current = '';
    if (!recentRef.current.includes(id)) remember(id);
  }, [scoutOpen, scoutEnabled, remember]);

  if (!scoutEnabled) return null;
  // On a phone the dock owns the whole screen (its header has its own close
  // controls), and the Scout page already is Scout. Keep the orb only when it
  // has a real job; on an open Scout chat it becomes the New chat action.
  if (phone && (scoutOpen || (scoutPage && !hasScoutThread))) return null;

  const openChipId = scoutOpen && dockThreadId && recentIds.includes(dockThreadId) ? dockThreadId : null;
  const newChatAction = phone && scoutPage && hasScoutThread;
  const resume = (id) => {
    const next = id || active;
    if (!next) return;
    setStoredActive(next);
    setActive(next);
    addIfMissing(next);
    setHistoryOpen(false);
    if (onOpenThread) onOpenThread(next);
    else onScout?.();
  };
  const dismiss = (id) => {
    forget(id);
    if (id === active) {
      setStoredActive('');
      setActive('');
    }
  };
  const groups = ['Today', 'Yesterday', 'Older'].map((label) => ({
    label,
    rows: threads.filter((row) => dayGroup(row.lastMessageAt) === label),
  })).filter((group) => group.rows.length);

  return (
    <div className={`v2-floaters${phone ? ' v2-floaters--orb-only' : ''}`}>
      {!phone && recentIds.map((id) => {
        const row = threads.find((item) => item.id === id);
        const title = row?.title || 'Scout chat';
        const threadOpen = id === openChipId;
        return (
          <span key={id} className={`v2-fl-thread${threadOpen ? ' on' : ''}`} data-thread-id={id}>
            <button type="button" className="v2-fl-thread-open" aria-current={threadOpen ? 'true' : undefined} onClick={() => resume(id)}>
              <span className="v2-fl-thread-title">{title}</span>
            </button>
            <button type="button" className="v2-fl-thread-x" aria-label={`Dismiss ${title}`} onClick={() => dismiss(id)}>
              <X size={12} aria-hidden />
            </button>
          </span>
        );
      })}
      <button
        type="button"
        className={`v2-fl v2-fl--scout${scoutOpen && !newChatAction && !openChipId ? ' on' : ''}`}
        aria-label={newChatAction ? 'New chat' : 'Scout'}
        aria-pressed={newChatAction ? undefined : scoutOpen}
        title={newChatAction ? 'New chat' : 'Scout'}
        onClick={onScout}
      >
        <ThinkingOrb state="idle" variant="default" size={15} className="v2-fl__orb" paused />
        <span className="v2-fl__label">Scout</span>
      </button>
      {!phone ? (
      <span className="v2-fl-history">
        <button type="button" className="v2-fl v2-fl--history" aria-label="Scout history"
          aria-expanded={historyOpen} onClick={() => { setHistoryOpen((open) => !open); if (!historyOpen) load(); }}>
          <Clock size={15} aria-hidden />
        </button>
        {historyOpen && typeof document !== 'undefined' ? createPortal(
          <div className="v2-fl-history-panel" role="menu" aria-label="Chat history">
            <p className="v2-fl-history-heading">Chat history</p>
            {groups.length ? groups.map((group) => (
              <div key={group.label} className="v2-fl-history-group">
                <p className="v2-fl-history-label">{group.label}</p>
                {group.rows.map((row) => (
                  <button key={row.id} type="button" role="menuitem"
                    className={`v2-fl-history-row${row.id === (currentThreadId || active) ? ' is-current' : ''}`}
                    onClick={() => resume(row.id)}>
                    <span className="v2-fl-history-title">{row.title || 'New chat'}</span>
                    {unreadThreads.includes(row.id) ? (
                      <span className="scout-thread-unread" data-scout="thread-unread" aria-label="Unread reply" title="Unread reply" />
                    ) : null}
                    <span className="v2-fl-history-time">{relativeTime(row.lastMessageAt)}</span>
                  </button>
                ))}
              </div>
            )) : <p className="v2-fl-history-empty">No Scout conversations yet.</p>}
          </div>,
          document.body
        ) : null}
      </span>
      ) : null}
    </div>
  );
}
