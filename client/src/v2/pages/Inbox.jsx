// Vitest compiles this component with the classic JSX runtime.
// eslint-disable-next-line no-unused-vars, unused-imports/no-unused-imports
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Archive,
  Bell,
  Box,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileCheck,
  Inbox as InboxIcon,
  Layers,
  ListFilter,
  MailCheck,
  MessageCircle,
  MoreHorizontal,
  RotateCcw,
  SlidersHorizontal,
  Star,
  UserRound,
} from 'lucide-react';
import api from '../../utils/api.js';
import { useOptionalDemo } from '../../utils/DemoContext.jsx';
import notificationTarget from '../../utils/notificationTarget.js';
import { notificationActor, notificationKind, notificationTitle } from '../notifications.js';
import { getUnreadCount, setUnreadCount } from '../../utils/unreadCount.js';
import Header from '../shell/Header.jsx';
import UserLink from '../components/UserLink.jsx';
import TagPill from '../components/TagPill.jsx';
import KatexRenderer from '../../components/KatexRenderer.jsx';
import { stripStatementMedia } from '../../lib/latexPreview.js';
import { SkeletonList, useDelayedLoading } from '../ui/Skeleton.jsx';
import {
  INBOX_GROUP_BY,
  INBOX_ORDER,
  readInboxPrefs,
  writeInboxPrefs,
} from '../inboxPrefs.js';
import './Inbox.css';

const PAGE_SIZE = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const EMPTY_COUNTS = {
  activeCount: 0,
  unreadCount: 0,
  scopeTotal: 0,
  categoryCounts: {},
};
const inboxConfig = (offset = 0) => ({
  params: {
    // One unfiltered page of both shelves. Every control below narrows it
    // locally, so a filter click never costs a request.
    inbox: true,
    limit: PAGE_SIZE,
    offset,
    state: 'all',
  },
});

/* Reuse the page the rail or a previous visit already read. The request still
   runs on mount so a seeded disk snapshot can revalidate, but a warm cache
   paints the rows before that promise settles. */
function readCachedInbox() {
  const data = api.peek?.('/user/notifications', inboxConfig(0))?.data;
  if (!data) return null;
  const list = Array.isArray(data.notifications) ? data.notifications : [];
  return {
    feed: list,
    counts: {
      activeCount: data.activeCount ?? list.length,
      unreadCount: data.unreadCount ?? list.filter(isUnread).length,
      scopeTotal: data.scopeTotal ?? data.activeCount ?? list.length,
      categoryCounts: data.categoryCounts || {},
    },
    hasMore: Boolean(data.hasMore),
  };
}

/* Folded left rails add their reclaimed width to the selector. Resize math
   works in the saved base width, not the visually extended one. */
const inboxRailExtra = () => {
  const app = document.querySelector('.v2-app');
  if (!app || app.getAttribute('data-collapsed') !== '1') return 0;
  if (app.getAttribute('data-side') === 'right') return 0;
  const style = getComputedStyle(app);
  const side = parseFloat(style.getPropertyValue('--side')) || 0;
  const frame = parseFloat(style.getPropertyValue('--shell-frame-pad')) || 0;
  return Math.max(0, side - frame);
};

const FILTERS = [
  { key: '', label: 'All', icon: InboxIcon },
  { key: 'Comments', label: 'Mentions', icon: MessageCircle },
  { key: 'Reviews', label: 'Reviews', icon: FileCheck },
  { key: 'Exams', label: 'Exams', icon: Layers },
  { key: 'Endorsements', label: 'Endorsements', icon: Star },
  { key: 'Workspace', label: 'Workspace', icon: Layers },
];

const FILTER_SECTIONS = [
  { key: 'type', label: 'Notification type', icon: Bell },
  { key: 'unread', label: 'Read state', icon: MailCheck },
  { key: 'from', label: 'From', icon: UserRound },
  { key: 'problem', label: 'Problem', icon: Box },
  { key: 'stage', label: 'Stage', icon: Layers },
  { key: 'time', label: 'Time', icon: Clock },
];

const EMPTY_FILTERS = { from: '', problem: '', stage: '', time: '' };

const readableStage = (stage) =>
  String(stage || '').replace(/_/g, ' ').replace(/^./, (char) => char.toUpperCase());

const STUBS = [
  {
    id: 'stub-1',
    title: 'Akilan left a review',
    message: 'Check the system of equations, it isn’t right.',
    type: 'feedback_received',
    isRead: false,
    createdAt: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
    actorName: 'Akilan Paramasivam',
    actorInitials: 'AP',
    problem: { id: 'p1', displayId: 'AU-0014' },
    actionPath: '/problem/p1',
    stem: 'Two weights $a$ and $b$ satisfy $3a + 2b = 31$ and $a + 2b = 13$. Find $a^2 + 3ab - b$.',
    att: 'Answered 41.6 · Work Matrix bash',
  },
  {
    id: 'stub-2',
    title: 'Chloe mentioned you',
    message: 'Can you take a look at the induction step?',
    type: 'discussion_mention',
    isRead: false,
    createdAt: new Date(Date.now() - 4 * 3600 * 1000).toISOString(),
    actorName: 'Chloe Park',
    actorInitials: 'CP',
    problem: { id: 'p2', displayId: 'ALG-0042' },
    actionPath: '/discussions',
  },
  {
    id: 'stub-3',
    title: 'Reached Ready',
    message: 'AU-0018 moved to Ready.',
    type: 'stage_changed',
    isRead: false,
    createdAt: new Date(Date.now() - 5 * 3600 * 1000).toISOString(),
    actorName: 'Maya Lin',
    actorInitials: 'ML',
    problem: { id: 'p3', displayId: 'AU-0018' },
    actionPath: '/inventory',
  },
  {
    id: 'stub-4',
    title: 'David invited you',
    message: 'Join the Riverside Open workspace.',
    type: 'exam_invite',
    isRead: false,
    createdAt: new Date(Date.now() - 6 * 3600 * 1000).toISOString(),
    actorName: 'David Reyes',
    actorInitials: 'DR',
    problem: { displayId: 'RMT' },
    actionPath: '/settings',
  },
  {
    id: 'stub-5',
    title: 'Rohan left a review',
    message: 'Nice approach — one edge case left.',
    type: 'feedback_received',
    isRead: true,
    createdAt: new Date(Date.now() - 7 * DAY_MS).toISOString(),
    actorName: 'Rohan Mehta',
    actorInitials: 'RM',
    problem: { id: 'p5', displayId: 'CP-0031' },
    actionPath: '/problem/p5',
  },
  {
    id: 'stub-6',
    title: 'Ethan mentioned you',
    message: 'See the circle inversion note.',
    type: 'discussion_mention',
    isRead: true,
    createdAt: new Date(Date.now() - 6 * DAY_MS).toISOString(),
    actorName: 'Ethan Brooks',
    actorInitials: 'EB',
    problem: { id: 'p6', displayId: 'GEO-0008' },
    actionPath: '/discussions',
  },
  {
    id: 'stub-7',
    title: 'Sofia left a review',
    message: 'The answer key looks off by a sign.',
    type: 'feedback_received',
    isRead: true,
    createdAt: new Date(Date.now() - 5 * DAY_MS).toISOString(),
    actorName: 'Sofia Alvarez',
    actorInitials: 'SA',
    problem: { id: 'p7', displayId: 'SA-0015' },
    actionPath: '/problem/p7',
  },
];

const startOfDay = (date) => {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy.getTime();
};

const groupLabel = (createdAt) => {
  const then = new Date(createdAt);
  if (Number.isNaN(then.getTime())) return 'Earlier';
  const diff = Math.round((startOfDay(new Date()) - startOfDay(then)) / DAY_MS);
  if (diff <= 0) return 'Today';
  return 'Earlier';
};

const relativeWhen = (createdAt) => {
  const then = new Date(createdAt);
  if (Number.isNaN(then.getTime())) return '';
  const mins = Math.round((Date.now() - then.getTime()) / 60000);
  if (mins < 60) return `${Math.max(1, mins)}m`;
  if (mins < 24 * 60) return `${Math.round(mins / 60)}h`;
  if (startOfDay(then) === startOfDay(new Date()) - DAY_MS) return 'Yest';
  return then.toLocaleDateString(undefined, { weekday: 'short' });
};

const relativeLong = (createdAt) => {
  const then = new Date(createdAt);
  if (Number.isNaN(then.getTime())) return '';
  const mins = Math.round((Date.now() - then.getTime()) / 60000);
  if (mins < 60) return `${Math.max(1, mins)} minutes ago`;
  if (mins < 24 * 60) {
    const h = Math.round(mins / 60);
    return h === 1 ? '1 hour ago' : `${h} hours ago`;
  }
  return then.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

const isUnread = (n) => !(n.read || n.isRead);

const primaryAction = (item) => {
  const target = notificationTarget(item);
  const type = String(item.type || '').toLowerCase();
  const ref = item.problem?.displayId || item.problem?.id || item.problemId;
  if (type.includes('feedback') || type.includes('review') || target.includes('/mine')) {
    return { label: 'Open problem', path: ref ? `/problem/${encodeURIComponent(ref)}` : target };
  }
  if (type.includes('mention') || type.includes('discussion') || type.includes('comment')) {
    return { label: 'Open discussion', path: target };
  }
  if (type.includes('testsolve') || type.includes('test-solve')) {
    return { label: 'Start test-solve', path: target };
  }
  if (type.includes('exam') || type.includes('placement') || type.includes('assign')) {
    return { label: 'Open exam', path: target };
  }
  return { label: 'Open', path: target };
};

/* A notification's linked problem is the reason the row exists, so the detail
   pane states its facts instead of repeating the writer's sentence. */
const problemTags = (item) => {
  const raw = item?.problem?.topics || item?.problem?.tags || item?.topics || [];
  return Array.isArray(raw) ? raw.map((tag) => String(tag)).filter(Boolean) : [];
};

const problemElo = (item) => {
  const value =
    item?.problem?.eloRating ?? item?.problem?.elo ?? item?.eloRating ?? item?.elo;
  const rating = Number(value);
  return Number.isFinite(rating) && rating > 0 ? Math.round(rating) : null;
};

/* Stale-review notices are generated: the sentence repeats the title and
   spells tags and difficulty as bracket tokens. The pane shows those as pills
   and the problem's Elo, so the machine line is dropped. */
const detailMessage = (item) => {
  const message = String(item?.message || '').trim();
  if (!message) return '';
  if (notificationKind(item).key === 'review-needed') return '';
  return message;
};

export default function Inbox() {
  const navigate = useNavigate();
  const { isDemo } = useOptionalDemo() || {};
  const initialSnapshot = useMemo(readCachedInbox, []);
  const [feed, setFeed] = useState(initialSnapshot?.feed || []);
  const [loading, setLoading] = useState(!initialSnapshot);
  const showSkeleton = useDelayedLoading(loading);
  const [error, setError] = useState('');
  const [usingStubs, setUsingStubs] = useState(false);
  const initialPrefs = useMemo(() => readInboxPrefs(), []);
  const [category, setCategory] = useState('');
  const [filters, setFilters] = useState({ ...EMPTY_FILTERS });
  const [filterSection, setFilterSection] = useState(null);
  const [selected, setSelected] = useState(null);
  const [checked, setChecked] = useState([]);
  const [selectMode, setSelectMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [counts, setCounts] = useState(initialSnapshot?.counts || EMPTY_COUNTS);
  const [hasMore, setHasMore] = useState(Boolean(initialSnapshot?.hasMore));
  const [rowMenuId, setRowMenuId] = useState(null);
  const [detailMenuOpen, setDetailMenuOpen] = useState(false);
  const [showArchived, setShowArchived] = useState(initialPrefs.showArchived);
  const [unreadOnly, setUnreadOnly] = useState(initialPrefs.unreadOnly);
  const [archiveCount, setArchiveCount] = useState(0);
  const [donePrompt, setDonePrompt] = useState(null);
  const [undoDone, setUndoDone] = useState(null);
  const [resolving, setResolving] = useState(false);
  const [activePanel, setActivePanel] = useState(null);
  const [panelPhase, setPanelPhase] = useState('closed');
  const [groupBy, setGroupBy] = useState(initialPrefs.groupBy);
  const [order, setOrder] = useState(initialPrefs.order);
  const [unreadFirst, setUnreadFirst] = useState(initialPrefs.unreadFirst);
  const [showRead, setShowRead] = useState(initialPrefs.showRead);
  const toolsRef = useRef(null);
  const detailMenuRef = useRef(null);
  const previewCache = useRef(new Map());
  const [previewProblem, setPreviewProblem] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const requestId = useRef(0);
  const inboxRef = useRef(null);
  const listRef = useRef(null);
  const resizeRef = useRef({ startX: 0, startWidth: 0 });
  const [listWidth, setListWidth] = useState(() => {
    try {
      const saved = Number(window.localStorage.getItem('prose.inbox.listWidth'));
      return saved >= 240 ? Math.min(saved, 560) : null;
    } catch {
      return null;
    }
  });
  const [resizing, setResizing] = useState(false);

  // The inbox fetches one unfiltered page of both shelves, and every control
  // below shapes it locally. A filter click must not become a request: the
  // toolbar is for reading the list, not for re-querying it.
  const items = useMemo(
    () => feed.filter((item) => (showArchived ? Boolean(item.archivedAt) : !item.archivedAt)),
    [feed, showArchived]
  );
  useEffect(() => {
    writeInboxPrefs({
      unreadOnly,
      groupBy,
      order,
      showRead,
      unreadFirst,
      showArchived,
    });
  }, [unreadOnly, groupBy, order, showRead, unreadFirst, showArchived]);

  // Undo is a safety net, not a permanent shelf: it stays long enough to catch
  // a misclick, then gets out of the way.
  useEffect(() => {
    if (!undoDone) return undefined;
    const timer = window.setTimeout(() => setUndoDone(null), 12000);
    return () => window.clearTimeout(timer);
  }, [undoDone]);

  useEffect(() => {
    if (!donePrompt) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape' && !busy) setDonePrompt(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [donePrompt, busy]);

  const clampListWidth = useCallback((width) => {
    const root = inboxRef.current;
    if (!root) return Math.round(width);
    const max = Math.max(240, Math.min(560, root.clientWidth - 240));
    return Math.round(Math.min(max, Math.max(240, width)));
  }, []);

  useEffect(() => {
    if (!listWidth) return undefined;
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem('prose.inbox.listWidth', String(listWidth));
      } catch {
        // Storage is optional; resizing still works without it.
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [listWidth]);

  useEffect(() => {
    if (!resizing) return undefined;
    const move = (event) => {
      const { startX, startWidth } = resizeRef.current;
      setListWidth(clampListWidth(startWidth + event.clientX - startX));
      const resizer = inboxRef.current?.querySelector(".v2-inbox-resizer");
      const rect = resizer?.getBoundingClientRect();
      if (resizer && rect) {
        resizer.style.setProperty("--resize-y", `${Math.max(0, event.clientY - rect.top)}px`);
      }
    };
    const stop = () => setResizing(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
  }, [resizing, clampListWidth]);

  const beginResize = (event) => {
    if (event.button !== 0) return;
    const list = listRef.current;
    if (!list) return;
    event.preventDefault();
    event.currentTarget.focus();
    resizeRef.current = {
      startX: event.clientX,
      startWidth: list.getBoundingClientRect().width - inboxRailExtra(),
    };
    setResizing(true);
  };

  const resizeBy = (delta) => {
    const current =
      listWidth ??
      (listRef.current?.getBoundingClientRect().width ?? 340) - inboxRailExtra();
    setListWidth(clampListWidth(current + delta));
  };

  const onResizeKeyDown = (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    resizeBy(event.key === 'ArrowLeft' ? -16 : 16);
  };

  const load = useCallback(
    async (offset = 0) => {
      const id = ++requestId.current;
      setLoading(true);
      try {
        const res = await api.get('/user/notifications', inboxConfig(offset));
        if (id !== requestId.current) return;
        const list = res.data.notifications || [];
        setFeed((current) =>
          offset
            ? [...current, ...list.filter((n) => !current.some((old) => old.id === n.id))]
            : list
        );
        setCounts({
          activeCount: res.data.activeCount ?? list.length,
          unreadCount: res.data.unreadCount ?? list.filter(isUnread).length,
          scopeTotal: res.data.scopeTotal ?? res.data.activeCount ?? list.length,
          categoryCounts: res.data.categoryCounts || {},
        });
        setUnreadCount(res.data.unreadCount);
        setArchiveCount(res.data.archiveCount || 0);
        setHasMore(Boolean(res.data.hasMore));
        setUsingStubs(false);
        setError('');
      } catch {
        if (id !== requestId.current) return;
        if (offset === 0) {
          if (isDemo) {
            setFeed(STUBS);
            setCounts({
              activeCount: STUBS.filter((n) => !n.archivedAt).length,
              unreadCount: STUBS.filter((n) => !n.archivedAt && isUnread(n)).length,
              scopeTotal: STUBS.length,
              categoryCounts: {},
            });
            setUsingStubs(true);
            setHasMore(false);
            setError('');
          } else {
            setFeed([]);
            setCounts({ activeCount: 0, unreadCount: 0, scopeTotal: 0, categoryCounts: {} });
            setUsingStubs(false);
            setHasMore(false);
            setError("Couldn't load notifications. Check your connection and try again.");
          }
        } else {
          setError("Couldn't load more notifications. Check your connection and try again.");
        }
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [isDemo]
  );

  useEffect(() => {
    setSelected(null);
    setDetailMenuOpen(false);
    setChecked([]);
    if (!initialSnapshot) {
      setFeed([]);
      setLoading(true);
    }
    const timer = setTimeout(() => load(), initialSnapshot ? 0 : 120);
    return () => {
      clearTimeout(timer);
      requestId.current += 1;
    };
  }, [load, initialSnapshot]);

  useEffect(() => {
    if (!detailMenuOpen) return undefined;
    const onDoc = (e) => {
      if (detailMenuRef.current && !detailMenuRef.current.contains(e.target)) {
        setDetailMenuOpen(false);
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setDetailMenuOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [detailMenuOpen]);

  const openPanel = useCallback((panel) => {
    setFilterSection(null);
    setActivePanel(panel);
    setPanelPhase('open');
  }, []);
  const closePanel = useCallback(() => {
    setPanelPhase((phase) => (phase === 'open' ? 'closing' : phase));
  }, []);
  const finishPanelClose = useCallback(() => {
    setPanelPhase('closed');
    setActivePanel(null);
  }, []);

  useEffect(() => {
    if (panelPhase !== 'open') return undefined;
    const onDoc = (e) => {
      if (toolsRef.current && !toolsRef.current.contains(e.target)) closePanel();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') closePanel();
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [panelPhase, closePanel]);

  // Reduced motion collapses the exit to nearly zero; this fallback also
  // covers an animation that never reports its end.
  useEffect(() => {
    if (panelPhase !== 'closing') return undefined;
    const timer = window.setTimeout(finishPanelClose, 260);
    return () => window.clearTimeout(timer);
  }, [panelPhase, finishPanelClose]);

  const filterValues = useMemo(() => {
    const from = new Set();
    const problem = new Set();
    const stage = new Set();
    for (const item of items) {
      /* Only a real person is a sender. A sentence is not a name: parsing the
         title produced From entries like “Placed on exam”. */
      const actor = notificationActor(item);
      if (actor) from.add(actor);
      const problemId = item.problem?.displayId || item.problem?.id;
      if (problemId) problem.add(String(problemId));
      if (item.problem?.stage) stage.add(String(item.problem.stage));
    }
    return {
      from: [...from].sort((a, b) => a.localeCompare(b)),
      problem: [...problem].sort((a, b) => a.localeCompare(b)),
      stage: [...stage].sort((a, b) => readableStage(a).localeCompare(readableStage(b))),
      time: ['Today', 'Earlier'],
    };
  }, [items]);

  const groups = useMemo(() => {
    const ordered = [...items]
      .filter((item) => (unreadOnly ? isUnread(item) : true))
      .filter((item) => (category ? item.category === category : true))
      .filter((item) => showRead || isUnread(item))
      .filter((item) => {
        if (filters.from && notificationActor(item) !== filters.from) return false;
        const problemId = item.problem?.displayId || item.problem?.id;
        if (filters.problem && String(problemId || '') !== filters.problem) return false;
        if (filters.stage && String(item.problem?.stage || '') !== filters.stage) return false;
        if (filters.time && groupLabel(item.createdAt) !== filters.time) return false;
        return true;
      })
      .sort((a, b) => {
        if (unreadFirst && isUnread(a) !== isUnread(b)) return isUnread(a) ? -1 : 1;
        const at = new Date(a.createdAt).getTime() || 0;
        const bt = new Date(b.createdAt).getTime() || 0;
        return order === 'oldest' ? at - bt : bt - at;
      });
    if (groupBy === 'none') {
      return ordered.length ? [{ label: '', items: ordered }] : [];
    }
    const buckets = new Map();
    for (const item of ordered) {
      const label =
        groupBy === 'problem'
          ? String(item.problem?.displayId || item.problem?.id || 'No problem')
          : groupBy === 'sender'
            ? notificationActor(item) || 'Workspace'
            : groupLabel(item.createdAt);
      if (!buckets.has(label)) buckets.set(label, []);
      buckets.get(label).push(item);
    }
    return [...buckets].map(([label, items]) => ({ label, items }));
  }, [category, filters, groupBy, items, order, unreadFirst, showRead, unreadOnly]);

  const _filterCounts = useMemo(() => {
    const by = {
      '': counts.scopeTotal ?? counts.activeCount ?? items.length,
      Comments: counts.categoryCounts?.Comments ?? 0,
      Reviews: counts.categoryCounts?.Reviews ?? 0,
      Exams: counts.categoryCounts?.Exams ?? 0,
      Endorsements: counts.categoryCounts?.Endorsements ?? 0,
      Workspace: counts.categoryCounts?.Workspace ?? 0,
    };
    if (!Object.keys(counts.categoryCounts || {}).length) {
      for (const item of items) {
        const t = String(item.type || item.category || '').toLowerCase();
        if (t.includes('mention') || t.includes('comment') || t.includes('discussion') || item.category === 'Comments') {
          by.Comments += 1;
        } else if (t.includes('feedback') || t.includes('review') || item.category === 'Reviews') {
          by.Reviews += 1;
        } else if (t.includes('exam') || t.includes('placement') || t.includes('assign') || item.category === 'Exams') {
          by.Exams += 1;
        } else if (t.includes('endors') || item.category === 'Endorsements') {
          by.Endorsements += 1;
        } else if (t.includes('invite') || t.includes('owner') || t.includes('trial') || t.includes('billing') || item.category === 'Workspace') {
          by.Workspace += 1;
        }
      }
    }
    if (usingStubs) {
      by.Comments = STUBS.filter((n) => /mention|discussion/i.test(n.type)).length;
      by.Reviews = STUBS.filter((n) => /feedback|review/i.test(n.type)).length;
      by.Exams = STUBS.filter((n) => /exam|placement/i.test(n.type)).length;
      by.Endorsements = STUBS.filter((n) => /endors/i.test(n.type)).length;
      by.Workspace = STUBS.filter((n) => /invite|owner|trial|billing/i.test(n.type)).length;
      by[''] = STUBS.length;
    }
    return by;
  }, [counts.activeCount, counts.categoryCounts, counts.scopeTotal, items, usingStubs]);

  const selectedProblemKey = selected
    ? selected.problem?.displayId || selected.problem?.id || selected.problemId || null
    : null;

  /* The notification carries only the problem's identity. The statement lives
     behind the normal problem read so access, blind-review redaction and
     encryption stay in one place; this pane renders the text only, never the
     answer or solution. */
  useEffect(() => {
    if (!selected || !selectedProblemKey) {
      setPreviewProblem(null);
      setPreviewLoading(false);
      return undefined;
    }
    if (selected.stem) {
      setPreviewProblem(null);
      setPreviewLoading(false);
      return undefined;
    }
    const cached = previewCache.current.get(selectedProblemKey);
    if (cached) {
      setPreviewProblem(cached);
      setPreviewLoading(false);
      return undefined;
    }
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewProblem(null);
    api
      .get(`/problems/${encodeURIComponent(selectedProblemKey)}`)
      .then((res) => {
        if (cancelled) return;
        const problem = res.data?.problem || res.data || null;
        if (problem) previewCache.current.set(selectedProblemKey, problem);
        setPreviewProblem(problem);
      })
      .catch(() => {
        if (!cancelled) setPreviewProblem(null);
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selected?.id, selectedProblemKey, selected?.stem]);

  const previewStatementText = previewProblem
    ? stripStatementMedia(previewProblem.latex || previewProblem.title || '')
    : selected?.stem || '';

  const selectItem = async (item) => {
    if (selectMode) {
      setChecked((current) =>
        current.includes(item.id) ? current.filter((id) => id !== item.id) : [...current, item.id]
      );
      return;
    }
    setSelected(item);
    setRowMenuId(null);
    setDetailMenuOpen(false);
    if (!isUnread(item) || usingStubs) return;
    const readItem = { ...item, isRead: true, read: true };
    setSelected(readItem);
    setFeed((current) => current.map((n) => (n.id === item.id ? readItem : n)));
    try {
      await api.patch(`/user/notifications/${encodeURIComponent(item.id)}/read`, { isRead: true });
      setCounts((c) => ({ ...c, unreadCount: Math.max(0, (c.unreadCount || 1) - 1) }));
      /* Decrement the shared store rather than this render's snapshot, so a
         quick second read cannot leave the rail one behind. */
      setUnreadCount(Math.max(0, getUnreadCount() - 1));
    } catch {
      /* keep optimistic read */
    }
  };

  // J / K walk the list the way every mail client does; the panel follows.
  useEffect(() => {
    const onKey = (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const key = String(event.key || '').toLowerCase();
      if (!['j', 'k', 'u', 'e', 'x'].includes(key)) return;
      const target = event.target;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      const flat = groups.flatMap((group) => group.items);
      if (!flat.length) return;

      // U / E / X act on the focused notification; they never depend on the
      // pointer having visited the row first.
      if (key === 'x') {
        event.preventDefault();
        const item = selected || flat[0];
        setSelectMode(true);
        setChecked((current) =>
          current.includes(item.id) ? current.filter((id) => id !== item.id) : [...current, item.id]
        );
        return;
      }
      if (key === 'u' || key === 'e') {
        if (!selected) return;
        event.preventDefault();
        if (key === 'u') bulkAction(isUnread(selected) ? 'read' : 'unread', [selected.id]);
        else if (selected.archivedAt) {
          bulkAction('restore', [selected.id]);
          setSelected(null);
        } else {
          setDonePrompt(selected);
        }
        return;
      }

      event.preventDefault();
      const at = selected ? flat.findIndex((item) => item.id === selected.id) : -1;
      const next = key === 'j' ? Math.min(flat.length - 1, at + 1) : Math.max(0, at - 1);
      const item = flat[next];
      if (!item) return;
      selectItem(item);
      const node = document.querySelector(`[data-inbox-id="${String(item.id).replace(/"/g, '\\"')}"]`);
      node?.scrollIntoView({ block: 'nearest' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const bulkAction = async (action, ids = checked) => {
    if (!ids.length || busy) return false;
    const archivedItems = feed.filter((item) => ids.includes(item.id));
    setBusy(true);
    try {
      if (!usingStubs) {
        await api.post('/user/notifications/bulk', { ids, action });
      }
      if (action === 'read' || action === 'unread') {
        const flag = action === 'read';
        setFeed((current) =>
          current.map((n) => (ids.includes(n.id) ? { ...n, isRead: flag, read: flag } : n))
        );
        setSelected((current) =>
          current && ids.includes(current.id) ? { ...current, isRead: flag, read: flag } : current
        );
      } else if (action === 'archive' || action === 'restore') {
        const archivedAt = action === 'archive' ? new Date().toISOString() : null;
        setFeed((current) =>
          current.map((n) => (ids.includes(n.id) ? { ...n, archivedAt } : n))
        );
        if (selected && ids.includes(selected.id)) setSelected(null);
        if (action === 'archive') {
          setArchiveCount((count) => count + ids.length);
          setUndoDone({
            ids,
            count: ids.length,
            item: archivedItems.length === 1 ? archivedItems[0] : null,
          });
        } else {
          setArchiveCount((count) => Math.max(0, count - ids.length));
          setUndoDone((current) =>
            current && current.ids.some((id) => ids.includes(id)) ? null : current
          );
        }
      }
      setChecked([]);
      if (!usingStubs) await load();
      return true;
    } catch {
      setError('Could not update the selection.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const switchShelf = (done) => {
    setShowArchived(done);
    setSelected(null);
    setDetailMenuOpen(false);
    setRowMenuId(null);
    setChecked([]);
    setSelectMode(false);
    if (done) {
      // Done is a recovery shelf: never hide an item behind a leftover filter.
      setUnreadOnly(false);
      setShowRead(true);
      setCategory('');
      setFilters({ ...EMPTY_FILTERS });
    }
  };

  const confirmDone = async () => {
    if (!donePrompt) return;
    const item = donePrompt;
    const archived = await bulkAction('archive', [item.id]);
    if (archived) {
      setDonePrompt(null);
      setDetailMenuOpen(false);
      setRowMenuId(null);
    }
  };

  const undoArchive = async () => {
    if (!undoDone) return;
    const pending = undoDone;
    const restored = await bulkAction('restore', pending.ids);
    if (!restored) return;
    setUndoDone(null);
    setShowArchived(false);
    if (pending.item) setSelected({ ...pending.item, archivedAt: null });
  };

  const archiveAllRead = async () => {
    setBusy(true);
    try {
      if (!usingStubs) {
        await api.delete('/user/notifications');
        setChecked([]);
        setSelected(null);
        await load();
      } else {
        await bulkAction('archive', items.filter((item) => !isUnread(item)).map((item) => item.id));
      }
    } catch {
      setError('Could not archive read notifications.');
    } finally {
      setBusy(false);
      closePanel();
    }
  };

  const markAllRead = async () => {
    setBusy(true);
    try {
      if (!usingStubs) await api.post('/user/notifications/read-all', { isRead: true });
      setFeed((current) => current.map((n) => ({ ...n, isRead: true, read: true })));
      setSelected((current) => (current ? { ...current, isRead: true, read: true } : current));
      setCounts((c) => ({ ...c, unreadCount: 0 }));
      setUnreadCount(0);
    } catch {
      setError('Could not mark all read.');
    } finally {
      setBusy(false);
      closePanel();
    }
  };

  // A "fixed / ready for re-check" alert can be closed out from inside Pane 2:
  // approving archives the to-do, reopening puts it back in the unread queue.
  const resolutionKind = (item) => {
    const type = String(item?.type || '').toLowerCase();
    if (/reopen|rejected|not_fixed/.test(type)) return 'reopened';
    if (/fix|ready|recheck|resolved/.test(type)) return 'fixed';
    return null;
  };

  const resolveNotice = async (kind) => {
    if (!selected || resolving) return;
    setResolving(true);
    try {
      if (kind === 'approve') {
        await bulkAction('archive', [selected.id]);
        setSelected(null);
      } else {
        await bulkAction('unread', [selected.id]);
        await bulkAction('read', [selected.id]);
      }
    } finally {
      setResolving(false);
    }
  };

  const action = selected ? primaryAction(selected) : null;
  const selectedKind = selected ? notificationKind(selected) : null;
  const inspectorDisplayId =
    selected?.problem?.displayId ||
    selected?.problemId ||
    previewProblem?.displayId ||
    null;
  const inspectorStage = selected?.problem?.stage || previewProblem?.stage || '';
  const inspectorElo = selected
    ? problemElo(selected) ?? problemElo({ problem: previewProblem })
    : null;
  const rawEndorsements =
    selected?.endorsements ??
    selected?.problem?.endorsements ??
    previewProblem?.endorsements;
  const inspectorEndorsements = Array.isArray(rawEndorsements)
    ? rawEndorsements.length
    : Number.isFinite(Number(rawEndorsements)) && rawEndorsements !== null && rawEndorsements !== ''
      ? Number(rawEndorsements)
      : null;
  const inspectorExam = selected?.examName || selected?.problem?.examName || previewProblem?.examName || '';
  const inspectorTags = selected
    ? [...new Set([...problemTags(selected), ...problemTags({ problem: previewProblem })])]
    : [];
  const hasProblemMeta = Boolean(
    inspectorDisplayId ||
      inspectorStage ||
      inspectorElo ||
      Number.isFinite(inspectorEndorsements) ||
      inspectorExam ||
      inspectorTags.length
  );
  const inspectorActor = selected ? notificationActor(selected) : '';
  const receivedLabel = selected?.createdAt
    ? new Date(selected.createdAt).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '';
  const actionLabel =
    action && action.label.toLowerCase().includes('problem') ? 'Open Problem' : action?.label;
  const unreadNew = counts.unreadCount || items.filter(isUnread).length;
  const showChecks = selectMode || checked.length > 0;
  const visibleItems = groups.flatMap((group) => group.items);
  const allVisibleSelected =
    visibleItems.length > 0 && visibleItems.every((item) => checked.includes(item.id));
  const activeFilterCount = [
    category,
    unreadOnly,
    filters.from,
    filters.problem,
    filters.stage,
    filters.time,
  ].filter(Boolean).length;

  const filterValueFor = (key) => {
    if (key === 'type') return category;
    if (key === 'unread') return unreadOnly ? 'unread' : '';
    return filters[key] || '';
  };
  const filterLabelFor = (key) => {
    if (key === 'type') return FILTERS.find((item) => item.key === category)?.label || 'Any';
    if (key === 'unread') return unreadOnly ? 'Unread only' : 'Any';
    if (key === 'stage') return filters.stage ? readableStage(filters.stage) : 'Any';
    if (key === 'time') return filters.time || 'Any';
    return filters[key] || 'Any';
  };
  const filterOptionsFor = (key) => {
    if (key === 'type') {
      return [
        { value: '', label: 'Any type' },
        ...FILTERS.filter((item) => item.key).map(({ key: value, label }) => ({ value, label })),
      ];
    }
    if (key === 'from') {
      return [
        { value: '', label: 'Any sender' },
        ...filterValues.from.map((value) => ({ value, label: value })),
      ];
    }
    if (key === 'problem') {
      return [
        { value: '', label: 'Any problem' },
        ...filterValues.problem.map((value) => ({ value, label: value })),
      ];
    }
    if (key === 'unread') {
      return [
        { value: '', label: 'Any notification' },
        { value: 'unread', label: 'Unread only' },
      ];
    }
    if (key === 'stage') {
      return [
        { value: '', label: 'Any stage' },
        ...filterValues.stage.map((value) => ({ value, label: readableStage(value) })),
      ];
    }
    return [
      { value: '', label: 'Any time' },
      ...filterValues.time.map((value) => ({ value, label: value })),
    ];
  };
  const applyFilter = (key, value) => {
    if (key === 'type') setCategory(value);
    else if (key === 'unread') setUnreadOnly(value === 'unread');
    else setFilters((current) => ({ ...current, [key]: value }));
    setFilterSection(null);
  };
  const clearFilters = () => {
    setCategory('');
    setUnreadOnly(false);
    setFilters({ ...EMPTY_FILTERS });
    setFilterSection(null);
  };
  const currentFilterSection = FILTER_SECTIONS.find((item) => item.key === filterSection);

  return (
    <div
      className="v2-inbox-shell"
      style={listWidth ? { '--inbox-list-base': `${listWidth}px` } : undefined}
    >
      <Header
        className="v2-hdr--inbox"
        title="Inbox"
        crumbs={<b>Inbox</b>}
        actions={
          <div className="v2-inbox-tools" ref={toolsRef}>
            <button
              type="button"
              className={`ib v2-inbox-tool${unreadOnly ? ' is-on' : ''}`}
              aria-label="Show unread only"
              aria-pressed={unreadOnly}
              title="Show unread only"
              onClick={() => setUnreadOnly((value) => !value)}
            >
              <InboxIcon size={15} strokeWidth={1.7} />
            </button>
            <button
              type="button"
              className={`ib v2-inbox-tool${activeFilterCount ? ' has-filter' : ''}`}
              aria-label="Add filter"
              aria-haspopup="menu"
              aria-expanded={activePanel === 'filter' && panelPhase === 'open'}
              title="Add filter"
              onClick={() => {
                if (activePanel === 'filter' && panelPhase === 'open') closePanel();
                else openPanel('filter');
              }}
            >
              <ListFilter size={15} strokeWidth={1.7} />
              {activeFilterCount ? <span className="v2-inbox-tool__count">{activeFilterCount}</span> : null}
            </button>
            <button
              type="button"
              className="ib v2-inbox-tool"
              aria-label="Inbox options"
              aria-haspopup="dialog"
              aria-expanded={activePanel === 'settings' && panelPhase === 'open'}
              title="Inbox options"
              onClick={() => {
                if (activePanel === 'settings' && panelPhase === 'open') closePanel();
                else openPanel('settings');
              }}
            >
              <SlidersHorizontal size={15} strokeWidth={1.7} />
            </button>
            {activePanel && panelPhase !== 'closed' ? (
              <div
                className={`v2-inbox-display__menu v2-inbox-panel${panelPhase === 'closing' ? ' is-closing' : ''}${activePanel === 'filter' ? ' is-filter' : ' is-options'}`}
                role={activePanel === 'filter' ? 'menu' : 'dialog'}
                aria-label={activePanel === 'filter' ? 'Inbox filters' : 'Inbox options'}
                onAnimationEnd={(event) => {
                  if (event.target === event.currentTarget && panelPhase === 'closing') finishPanelClose();
                }}
              >
                {activePanel === 'filter' ? (
                  <>
                    <div className="v2-inbox-filter__head">
                      <span>{currentFilterSection ? currentFilterSection.label : 'Add Filter…'}</span>
                      {activeFilterCount ? (
                        <button type="button" className="v2-inbox-filter__clear" onClick={clearFilters}>
                          Clear
                        </button>
                      ) : null}
                    </div>
                    {currentFilterSection ? (
                      <>
                        <button
                          type="button"
                          className="v2-inbox-filter__back"
                          onClick={() => setFilterSection(null)}
                        >
                          <ChevronLeft size={13} strokeWidth={1.8} />
                          {currentFilterSection.label}
                        </button>
                        <div
                          className="v2-inbox-filter__options"
                          role="group"
                          aria-label={currentFilterSection.label}
                        >
                          {filterOptionsFor(filterSection).map((option) => {
                            const on = filterValueFor(filterSection) === option.value;
                            return (
                              <button
                                key={`${filterSection}-${option.value || 'any'}`}
                                type="button"
                                role="menuitemradio"
                                aria-checked={on}
                                className={on ? 'on' : ''}
                                onClick={() => applyFilter(filterSection, option.value)}
                              >
                                <span>{option.label}</span>
                                {on ? <Check size={12} strokeWidth={2} /> : null}
                              </button>
                            );
                          })}
                        </div>
                      </>
                    ) : (
                      <div className="v2-inbox-filter__list">
                        {FILTER_SECTIONS.map(({ key, label, icon: Icon }) => {
                          const value = filterValueFor(key);
                          return (
                            <button
                              key={key}
                              type="button"
                              role="menuitem"
                              className="v2-inbox-filter__row"
                              onClick={() => setFilterSection(key)}
                            >
                              <Icon size={15} strokeWidth={1.7} />
                              <span>{label}</span>
                              {value ? (
                                <span className="v2-inbox-filter__value">{filterLabelFor(key)}</span>
                              ) : null}
                              <ChevronRight size={13} strokeWidth={1.7} />
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="v2-inbox-options">
                    <div className="v2-inbox-options__group">
                      <label className="v2-inbox-options__row" htmlFor="inbox-group-by">
                        <span>Group unreads by</span>
                        <select
                          id="inbox-group-by"
                          value={groupBy}
                          onChange={(event) => setGroupBy(event.target.value)}
                        >
                          {INBOX_GROUP_BY.map((option) => (
                            <option key={option.value} value={option.value}>{option.label}</option>
                          ))}
                        </select>
                      </label>
                      <label className="v2-inbox-options__row" htmlFor="inbox-order">
                        <span>Ordering</span>
                        <select
                          id="inbox-order"
                          value={order}
                          onChange={(event) => setOrder(event.target.value)}
                        >
                          {INBOX_ORDER.map((option) => (
                            <option key={option.value} value={option.value}>{option.label}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className="v2-inbox-options__group">
                      {[
                        ['showRead', 'Show read', showRead, setShowRead],
                        ['unreadFirst', 'Show unread first', unreadFirst, setUnreadFirst],
                        ['showArchived', 'Show archived', showArchived, setShowArchived],
                      ].map(([key, label, on, setter]) => (
                        <button
                          key={key}
                          type="button"
                          role="switch"
                          aria-checked={on}
                          className="v2-inbox-options__row v2-inbox-options__toggle"
                          onClick={() => setter((value) => !value)}
                        >
                          <span>{label}</span>
                          <span className={`v2-inbox-options__switch${on ? ' on' : ''}`} aria-hidden="true">
                            <i />
                          </span>
                        </button>
                      ))}
                    </div>
                    <div className="v2-inbox-options__group v2-inbox-options__quick">
                      <button
                        type="button"
                        disabled={busy || unreadNew === 0 || showArchived}
                        onClick={markAllRead}
                      >
                        Mark all read
                      </button>
                      <button
                        type="button"
                        disabled={busy || !items.length}
                        onClick={() => {
                          setSelectMode(true);
                          closePanel();
                        }}
                      >
                        Select
                      </button>
                      <button
                        type="button"
                        disabled={busy || showArchived}
                        onClick={archiveAllRead}
                      >
                        Archive read
                      </button>
                    </div>
                    <button
                      type="button"
                      className="v2-inbox-options__link"
                      onClick={() => {
                        closePanel();
                        navigate('/settings?section=Inbox');
                      }}
                    >
                      <SlidersHorizontal size={14} strokeWidth={1.7} />
                      <span>Open inbox settings</span>
                      <ChevronRight size={13} strokeWidth={1.7} />
                    </button>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        }
      />

      <span className="v2-inbox-divider" aria-hidden="true" />

      <div className="v2-page" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div
          ref={inboxRef}
          className={`v2-inbox${resizing ? ' is-resizing' : ''}`}
          data-detail={selected && !selectMode ? '1' : '0'}
        >
          <div ref={listRef} className="v2-inbox-list" role="list">
            <div className="v2-inbox-shelfbar" role="group" aria-label="Inbox shelf">
              <button
                type="button"
                className={`v2-inbox-tab${showArchived ? '' : ' on'}`}
                aria-pressed={!showArchived}
                aria-label={`Inbox, ${counts.activeCount || 0} active`}
                onClick={() => switchShelf(false)}
              >
                <InboxIcon size={13} strokeWidth={1.8} aria-hidden="true" />
                <span>Inbox</span>
                <span className="n" aria-hidden="true">{counts.activeCount || 0}</span>
              </button>
              <button
                type="button"
                className={`v2-inbox-tab${showArchived ? ' on' : ''}`}
                aria-pressed={showArchived}
                aria-label={`Done, ${archiveCount} done`}
                onClick={() => switchShelf(true)}
              >
                <Archive size={13} strokeWidth={1.8} aria-hidden="true" />
                <span>Done</span>
                <span className="n" aria-hidden="true">{archiveCount}</span>
              </button>
            </div>
            {error ? (
              <div className="v2-inbox-note" role="alert">
                {error}{' '}
                <button type="button" className="ghost" onClick={() => load()}>
                  Retry
                </button>
              </div>
            ) : null}
            {showSkeleton && !items.length ? <SkeletonList count={8} label="Loading notifications…" /> : null}
            {!loading && !groups.length ? (
              <div className="v2-inbox-note">
                {showArchived
                  ? 'Nothing in Done yet.'
                  : unreadOnly
                    ? 'No unread notifications right now.'
                    : activeFilterCount
                      ? 'No notifications match these filters.'
                      : 'No notifications'}
                {activeFilterCount ? (
                  <button type="button" className="ghost" onClick={clearFilters}>
                    Show all notifications
                  </button>
                ) : null}
              </div>
            ) : null}
            {showChecks ? (
              <div className="v2-inbox-selectall">
                <button
                  type="button"
                  className={`v2-inbox-cb${allVisibleSelected ? ' on' : ''}`}
                  aria-label="Select all notifications"
                  onClick={() =>
                    setChecked((current) =>
                      allVisibleSelected
                        ? current.filter((id) => !visibleItems.some((item) => item.id === id))
                        : [...new Set([...current, ...visibleItems.map((item) => item.id)])]
                    )
                  }
                >
                  {allVisibleSelected ? <Check size={11} strokeWidth={2.4} /> : null}
                </button>
                <span>Select all</span>
                <span>{checked.length} of {visibleItems.length}</span>
              </div>
            ) : null}
            {groups.map((group) => (
              <section key={group.label || 'all'}>
                {group.label ? (
                  <div className="v2-inbox-day">
                    <span>{group.label}</span>
                    <em>{group.items.length}</em>
                  </div>
                ) : null}
                {group.items.map((item) => {
                  const unread = isUnread(item);
                  const on = selected?.id === item.id;
                  const picked = checked.includes(item.id);
                  const kind = notificationKind(item);
                  return (
                    <div key={item.id} className="v2-inbox-row-item" style={{ position: 'relative' }}>
                      <button
                        type="button"
                        role="listitem"
                        data-inbox-id={item.id}
                        className={`v2-inbox-row${on ? ' on' : ''}${unread ? ' unread' : ''}${picked ? ' picked' : ''}`}
                        onClick={() => selectItem(item)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setRowMenuId(item.id);
                        }}
                      >
                        {showChecks ? (
                          <span
                            className={`v2-inbox-cb${picked ? ' on' : ''}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setChecked((current) =>
                                current.includes(item.id)
                                  ? current.filter((id) => id !== item.id)
                                  : [...current, item.id]
                              );
                            }}
                            aria-hidden="true"
                          >
                            {picked ? <Check size={11} strokeWidth={2.4} /> : null}
                          </span>
                        ) : null}
                        <span
                          className={`av v2-inbox-av kind-${kind.key}`}
                          aria-hidden="true"
                        >
                          <kind.Icon size={13} strokeWidth={1.8} />
                        </span>
                        <span className="ttl">{notificationTitle(item)}</span>
                        <span className="v2-inbox-meta">
                          <span className="when">{relativeWhen(item.createdAt)}</span>
                          <span className="ud" aria-hidden="true" />
                        </span>
                      </button>
                      {rowMenuId === item.id ? (
                        <div
                          className="menu"
                          style={{
                            position: 'absolute',
                            right: 12,
                            top: 40,
                            zIndex: 12,
                            width: 200,
                            background: 'var(--raised)',
                            border: 'var(--hairline) solid var(--line-2)',
                            borderRadius: 'var(--r)',
                            boxShadow: 'var(--shadow)',
                            padding: 4,
                          }}
                        >
                          <button
                            type="button"
                            className="ghost"
                            style={{ width: '100%', justifyContent: 'flex-start' }}
                            onClick={() => {
                              bulkAction(isUnread(item) ? 'read' : 'unread', [item.id]);
                              setRowMenuId(null);
                            }}
                          >
                            {isUnread(item) ? 'Mark read' : 'Mark unread'}
                          </button>
                          <button
                            type="button"
                            className="ghost"
                            style={{ width: '100%', justifyContent: 'flex-start' }}
                            onClick={() => {
                              if (item.archivedAt) bulkAction('restore', [item.id]);
                              else setDonePrompt(item);
                              setRowMenuId(null);
                            }}
                          >
                            {item.archivedAt ? 'Restore' : 'Mark done'}
                          </button>
                          <button
                            type="button"
                            className="ghost"
                            style={{ width: '100%', justifyContent: 'flex-start' }}
                            onClick={() => setRowMenuId(null)}
                          >
                            Mute this problem
                          </button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </section>
            ))}
            {hasMore && !error ? (
              <div className="v2-inbox-note">
                <button type="button" className="btn secondary" disabled={loading} onClick={() => load(feed.length)}>
                  {loading ? 'Loading…' : 'Load more'}
                </button>
              </div>
            ) : null}
          </div>

          <div
            className="v2-inbox-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize notification list"
            aria-valuemin={240}
            aria-valuemax={560}
            aria-valuenow={listWidth ?? undefined}
            tabIndex={0}
            onPointerDown={beginResize}
            onPointerMove={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              event.currentTarget.style.setProperty(
                "--resize-y",
                `${Math.max(0, event.clientY - rect.top)}px`,
              );
            }}
            onKeyDown={onResizeKeyDown}
          />

          <div className="v2-inbox-detail">
            {checked.length > 1 && selectMode ? (
              <div className="v2-inbox-empty">
                <div className="v2-inbox-empty__label">{checked.length} selected</div>
              </div>
            ) : !selected ? (
              <div className="v2-inbox-empty">
                <svg className="v2-inbox-empty__icon" viewBox="0 0 64 64" fill="none" aria-hidden="true">
                  <path d="M20.5 13h23L50 32v12.5a4.5 4.5 0 0 1-4.5 4.5h-27A4.5 4.5 0 0 1 14 44.5V32l6.5-19Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
                  <path d="M14 32h10.5l3 6h9l3-6H50" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <div className="v2-inbox-empty__label">
                  {showArchived
                    ? items.length === 0
                      ? 'Done is empty'
                      : 'No done message selected'
                    : items.length === 0
                      ? 'Inbox is empty'
                      : 'No notification selected'}
                </div>
              </div>
            ) : (
              <>
                <header className="v2-inbox-detail__top">
                  {/* The breadcrumb is a label, not a control: a click here must
                      not close the notification or navigate anywhere. */}
                  <div
                    className="v2-inbox-detail__bar"
                    aria-label="Breadcrumb"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <span className="v2-inbox-back">
                      <ChevronLeft size={14} strokeWidth={1.8} aria-hidden="true" />
                      <span>Inbox</span>
                    </span>
                    <ChevronRight className="v2-inbox-crumb-chev" size={12} strokeWidth={1.8} aria-hidden="true" />
                    <span className="v2-inbox-crumb-kind">{selectedKind?.label}</span>
                    {inspectorDisplayId ? (
                      <>
                        <span className="v2-inbox-crumb-sep" aria-hidden="true">/</span>
                        <span className="v2-inbox-crumb-current mono">{inspectorDisplayId}</span>
                      </>
                    ) : (
                      <span className="v2-inbox-crumb-current">{notificationTitle(selected)}</span>
                    )}
                  </div>

                  <div className="v2-inbox-detail__bar-actions">
                    <button
                      type="button"
                      className="btn secondary"
                      disabled={busy}
                      onClick={() => {
                        if (selected.archivedAt) bulkAction('restore', [selected.id]);
                        else setDonePrompt(selected);
                      }}
                    >
                      {selected.archivedAt ? 'Restore' : 'Mark done'}
                    </button>
                    {action ? (
                      <button
                        type="button"
                        className="btn primary v2-inbox-open"
                        onClick={() => navigate(action.path)}
                      >
                        {actionLabel}
                      </button>
                    ) : null}
                    <div style={{ position: 'relative' }} ref={detailMenuRef}>
                      <button
                        type="button"
                        className="ib"
                        aria-label="Row menu"
                        aria-haspopup="menu"
                        aria-expanded={detailMenuOpen}
                        onClick={() => {
                          setRowMenuId(null);
                          setDetailMenuOpen((open) => !open);
                        }}
                      >
                        <MoreHorizontal size={16} strokeWidth={1.6} />
                      </button>
                      {detailMenuOpen ? (
                        <div
                          className="menu"
                          role="menu"
                          aria-label="Notification actions"
                          style={{
                            position: 'absolute',
                            right: 0,
                            top: '100%',
                            marginTop: 4,
                            zIndex: 20,
                            width: 200,
                            background: 'var(--raised)',
                            border: 'var(--hairline) solid var(--line-2)',
                            borderRadius: 'var(--r)',
                            boxShadow: 'var(--shadow)',
                            padding: 4,
                          }}
                        >
                          <button
                            type="button"
                            role="menuitem"
                            className="ghost"
                            style={{ width: '100%', justifyContent: 'flex-start' }}
                            onClick={() => {
                              bulkAction(isUnread(selected) ? 'read' : 'unread', [selected.id]);
                              setDetailMenuOpen(false);
                            }}
                          >
                            {isUnread(selected) ? 'Mark read' : 'Mark unread'}
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="ghost"
                            style={{ width: '100%', justifyContent: 'flex-start' }}
                            onClick={() => {
                              if (selected.archivedAt) bulkAction('restore', [selected.id]);
                              else setDonePrompt(selected);
                              setDetailMenuOpen(false);
                            }}
                          >
                            {selected.archivedAt ? 'Restore' : 'Mark done'}
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </header>

                <div className="v2-inbox-detail__body">
                  <div className="v2-inbox-main">
                    <div className="v2-inbox-headline">
                      <h2>{notificationTitle(selected)}</h2>
                      <div className="v2-inbox-sub">
                        {inspectorActor ? (
                          <>
                            <b>
                              <UserLink
                                userId={selected.actorId || selected.actor?.id}
                                name={inspectorActor}
                              />
                            </b>
                            <span aria-hidden="true">·</span>
                          </>
                        ) : null}
                        <time dateTime={selected.createdAt}>{relativeLong(selected.createdAt)}</time>
                      </div>
                    </div>

                    {detailMessage(selected) ? (
                      <div className="v2-inbox-quote">{detailMessage(selected)}</div>
                    ) : null}
                    {notificationKind(selected).key === 'review-needed' ? (
                      <div className="v2-inbox-quote">
                        This problem has not received a review yet. Read it and leave notes,
                        or mark it done.
                      </div>
                    ) : null}

                    {previewLoading ? (
                      <div className="v2-inbox-preview-loading" aria-label="Loading problem preview">
                        <span />
                        <span />
                      </div>
                    ) : previewStatementText ? (
                      <section className="v2-inbox-statement v2-inbox-preview" aria-label="Problem preview">
                        <div className="v2-inbox-section-label">Problem statement</div>
                        <div className="v2-inbox-stem">
                          <KatexRenderer latex={previewStatementText} block />
                        </div>
                      </section>
                    ) : null}

                    {Array.isArray(selected.diff) && selected.diff.length ? (
                      <div className="v2-inbox-diff" aria-label="Revisions since your last review">
                        <div className="v2-inbox-diff__head">
                          <span>Changed since your last review</span>
                          <em>
                            {selected.diff.filter((line) => line.type === 'add').length} added ·{' '}
                            {selected.diff.filter((line) => line.type === 'del').length} removed
                          </em>
                        </div>
                        <div className="v2-inbox-diff__body">
                          {selected.diff.slice(0, 40).map((line, index) => (
                            <div key={`${line.type}-${index}`} className={`v2-inbox-diff__line ${line.type}`}>
                              <span className="sigil">{line.type === 'add' ? '+' : line.type === 'del' ? '−' : ' '}</span>
                              <span>{line.text}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {resolutionKind(selected) ? (
                      <div className="v2-inbox-resolve" role="group" aria-label="Resolve this review">
                        <div>
                          <b>
                            {resolutionKind(selected) === 'fixed'
                              ? 'The author reports this fixed.'
                              : 'This was reopened after your approval.'}
                          </b>
                          <p>
                            {resolutionKind(selected) === 'fixed'
                              ? 'Approve to resolve the to-do and clear it from the queue, or reopen it to send it back.'
                              : 'Reopening returns the item to the author’s fix queue and marks it unread for you.'}
                          </p>
                        </div>
                        <div className="v2-inbox-resolve__actions">
                          <button
                            type="button"
                            className="btn primary"
                            disabled={resolving}
                            onClick={() => resolveNotice('approve')}
                          >
                            {resolutionKind(selected) === 'fixed' ? 'Approve fix' : 'Approve re-check'}
                          </button>
                          <button
                            type="button"
                            className="btn secondary"
                            disabled={resolving}
                            onClick={() => resolveNotice('reopen')}
                          >
                            Reopen to-do
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {selected.att ? (
                      <div className="v2-inbox-att">
                        {selected.att.split(' · ').map((part, i) => {
                          const [label, ...rest] = part.split(' ');
                          const value = rest.join(' ');
                          return (
                            <span key={part}>
                              {i > 0 ? ' · ' : null}
                              {label} {value ? <b>{value}</b> : null}
                            </span>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>

                  <aside className="v2-inbox-inspector" aria-label="Notification metadata">
                    {hasProblemMeta ? (
                    <section className="v2-inbox-inspector__section">
                      <div className="v2-inbox-inspector__heading">
                        <span>Problem</span>
                        {inspectorDisplayId ? (
                          <span className="v2-inbox-inspector__code mono">{inspectorDisplayId}</span>
                        ) : null}
                      </div>

                      {inspectorStage ? (
                        <div className="v2-inbox-property">
                          <span className="v2-inbox-property__label">Status</span>
                          <span className="v2-inbox-property__value">
                            {readableStage(inspectorStage)}
                          </span>
                        </div>
                      ) : null}

                      {inspectorElo ? (
                        <div className="v2-inbox-property">
                          <span className="v2-inbox-property__label">Elo rating</span>
                          <span className="v2-inbox-property__value">{inspectorElo}</span>
                        </div>
                      ) : null}

                      {Number.isFinite(inspectorEndorsements) ? (
                        <div className="v2-inbox-property">
                          <span className="v2-inbox-property__label">Endorsements</span>
                          <span className="v2-inbox-property__value">
                            {inspectorEndorsements} of 3
                          </span>
                        </div>
                      ) : null}

                      {inspectorExam ? (
                        <div className="v2-inbox-property">
                          <span className="v2-inbox-property__label">Exam</span>
                          <span className="v2-inbox-property__value">{inspectorExam}</span>
                        </div>
                      ) : null}

                      {inspectorTags.length ? (
                        <div className="v2-inbox-inspector__tags" aria-label="Problem tags">
                          {inspectorTags.map((tag) => (
                            <TagPill key={tag} tag={tag} className="v2-inbox-tag" />
                          ))}
                        </div>
                      ) : null}
                    </section>
                    ) : null}

                    <section className="v2-inbox-inspector__section">
                      <div className="v2-inbox-inspector__heading">
                        <span>Notification</span>
                      </div>

                      <div className="v2-inbox-property">
                        <span className="v2-inbox-property__label">Type</span>
                        <span className="v2-inbox-property__value">{selectedKind?.label}</span>
                      </div>
                      {inspectorActor ? (
                        <div className="v2-inbox-property">
                          <span className="v2-inbox-property__label">From</span>
                          <span className="v2-inbox-property__value">
                            <UserLink
                              userId={selected.actorId || selected.actor?.id}
                              name={inspectorActor}
                            />
                          </span>
                        </div>
                      ) : null}
                      {receivedLabel ? (
                        <div className="v2-inbox-property">
                          <span className="v2-inbox-property__label">Received</span>
                          <time className="v2-inbox-property__value" dateTime={selected.createdAt}>
                            {receivedLabel}
                          </time>
                        </div>
                      ) : null}
                      <div className="v2-inbox-property">
                        <span className="v2-inbox-property__label">State</span>
                        <span className="v2-inbox-property__value">
                          {isUnread(selected) ? 'Unread' : 'Read'}
                        </span>
                      </div>
                    </section>
                  </aside>
                </div>
              </>
            )}
          </div>

          {checked.length > 0 ? (
            <div className="v2-inbox-bulk" aria-label="Bulk actions">
              <b>{checked.length} selected</b>
              <span className="sep" />
              <button type="button" disabled={busy} onClick={() => bulkAction('read')}>
                <Check size={14} strokeWidth={1.6} /> Mark read
              </button>
              <button type="button" disabled={busy} onClick={() => bulkAction('unread')}>
                Mark unread
              </button>
              <button type="button" disabled={busy} onClick={() => bulkAction(showArchived ? 'restore' : 'archive')}>
                {showArchived ? <RotateCcw size={14} strokeWidth={1.6} /> : <Archive size={14} strokeWidth={1.6} />}
                {showArchived ? 'Restore' : 'Mark done'}
              </button>
              <span className="sep" />
              <button
                type="button"
                aria-label="Clear selection"
                onClick={() => {
                  setChecked([]);
                  setSelectMode(false);
                }}
              >
                ×
              </button>
            </div>
          ) : null}
        </div>

        {undoDone ? (
          <div className="v2-inbox-undo" role="status" aria-live="polite">
            <span>
              <b>{undoDone.count} {undoDone.count === 1 ? 'message' : 'messages'}</b>{' '}
              moved to Done. You can restore {undoDone.count === 1 ? 'it' : 'them'} anytime.
            </span>
            <button
              type="button"
              className="v2-inbox-undo__view"
              onClick={() => {
                setUndoDone(null);
                switchShelf(true);
              }}
            >
              View Done
            </button>
            <button type="button" className="v2-inbox-undo__action" disabled={busy} onClick={undoArchive}>
              Undo
            </button>
            <button
              type="button"
              className="v2-inbox-undo__close"
              aria-label="Dismiss"
              onClick={() => setUndoDone(null)}
            >
              ×
            </button>
          </div>
        ) : null}

        {donePrompt ? (
          <div
            className="v2-inbox-confirm-backdrop"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !busy) setDonePrompt(null);
            }}
          >
            <section
              className="v2-inbox-confirm"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="inbox-done-title"
              aria-describedby="inbox-done-copy"
            >
              <h2 id="inbox-done-title">Mark this message done?</h2>
              <p id="inbox-done-copy">
                It leaves Inbox and moves to Done. Nothing is deleted — you can restore it from
                Done or with Undo.
              </p>
              <div className="v2-inbox-confirm__actions">
                <button
                  type="button"
                  className="btn secondary"
                  disabled={busy}
                  onClick={() => setDonePrompt(null)}
                  autoFocus
                >
                  Cancel
                </button>
                <button type="button" className="btn primary" disabled={busy} onClick={confirmDone}>
                  {busy ? 'Moving…' : 'Mark done'}
                </button>
              </div>
            </section>
          </div>
        ) : null}
      </div>
    </div>
  );
}
