// Vitest compiles this component with the classic JSX runtime.
// eslint-disable-next-line no-unused-vars, unused-imports/no-unused-imports
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Archive,
  Bell,
  BellOff,
  CheckCircle2,
  ChevronRight,
  Copy,
  Gauge,
  History,
  Layers,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  Send,
  Trophy,
  User,
  X,
} from 'lucide-react';
import api from '../../utils/api.js';
import { personName as formatPersonName } from '../../utils/personName.js';
import { useAuth } from '../../utils/AuthContext.jsx';
import Header from '../shell/Header.jsx';
import KatexRenderer from '../../components/KatexRenderer.jsx';
import { useProblemAccess } from '../../components/RevealAnswerSolution.jsx';
import UserLink from '../components/UserLink.jsx';
import TagPill from '../components/TagPill.jsx';
import { TagInput } from '../components/PropertyBar.jsx';
import { shortRevisionHash } from '../lib/revisionHash.js';
import { reviewCommentText } from '../lib/reviewText.js';
import { diffLines } from '../lib/lineDiff.js';
import { Menu } from '../ui/Menu.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { SkeletonDesk, useDelayedLoading } from '../ui/Skeleton.jsx';
import { stageDotKind, toUiStage } from '../domain/stages.js';
import './ProblemDetail.css';
import { setScoutPageContext } from '../scout/liveContext.js';

const SUBSCRIPTION_KEY = 'prose:problem-subscriptions';

const FIELD_LABELS = {
  latex: 'statement',
  solution: 'solution',
  answer: 'answer',
  notes: 'author notes',
  sourceNotes: 'source notes',
  topics: 'tags',
  difficulty: 'difficulty',
  stage: 'stage',
  subtasks: 'subtasks',
};

function formatWhen(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatFull(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function timeAgo(iso) {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return '';
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.round(months / 12)}y ago`;
}

function personName(person) {
  return formatPersonName(person);
}

function initialsOf(value) {
  const text = String(value || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!text) return '?';
  return text
    .split(' ')
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();
}

function avatarInitials(person) {
  return person?.initials || initialsOf(personName(person));
}

function revisionFields(changes) {
  if (!changes || typeof changes !== 'object') return [];
  return Object.keys(changes).filter(
    (key) => !key.startsWith('_') && changes[key] && typeof changes[key] === 'object'
  );
}

function fieldLabel(field) {
  return FIELD_LABELS[field] || String(field || '').replace(/([A-Z])/g, ' $1').toLowerCase();
}

function readSubscriptions() {
  try {
    const raw = JSON.parse(localStorage.getItem(SUBSCRIPTION_KEY) || '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

function writeSubscriptions(next) {
  try {
    localStorage.setItem(SUBSCRIPTION_KEY, JSON.stringify(next));
  } catch {
    // Storage can be unavailable in private browsing; the visual state still updates.
  }
}

async function writeClipboard(value) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const field = document.createElement('textarea');
  field.value = value;
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.appendChild(field);
  field.select();
  const copied = document.execCommand('copy');
  document.body.removeChild(field);
  if (!copied) throw new Error('Copy failed');
}

function ProblemActions({
  canEdit,
  isAuthor,
  authorId,
  displayId,
  revisionLabel,
  copied,
  subscribed,
  reviewed,
  archived,
  canArchive,
  archiveBusy,
  onCopy,
  onAuthor,
  onHistory,
  onEdit,
  onReview,
  onSubscribe,
  onArchive,
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const moreRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const items = [
    { id: 'copy-id', label: 'Copy problem ID', icon: <Copy size={15} strokeWidth={1.7} />, hint: displayId },
  ];
  if (authorId) {
    items.push({ id: 'author', label: 'Open author profile', icon: <User size={15} strokeWidth={1.7} /> });
  }
  if (revisionLabel) {
    items.push({
      id: 'history',
      label: 'Version history',
      icon: <History size={15} strokeWidth={1.7} />,
      hint: revisionLabel,
      separator: true,
    });
  }
  if (canEdit) {
    items.push({ id: 'edit', label: 'Open editor', icon: <Pencil size={15} strokeWidth={1.7} />, separator: true });
  }
  // The review/testsolve action already sits in the top bar; repeating it in
  // the overflow menu is what made Testsolve appear twice.
  if (canArchive) {
    items.push({
      id: 'archive',
      label: archived ? 'Restore problem' : 'Archive problem',
      icon: <Archive size={15} strokeWidth={1.7} />,
      hint: archived ? 'Back to Idea' : 'Move to Archive',
      disabled: archiveBusy,
      separator: true,
    });
  }
  items.push({
    id: 'subscribe',
    label: isAuthor ? 'Subscribed' : subscribed ? 'Unsubscribe' : 'Subscribe',
    icon: isAuthor || subscribed ? <BellOff size={15} strokeWidth={1.7} /> : <Bell size={15} strokeWidth={1.7} />,
    hint: isAuthor ? 'Own problem' : undefined,
    disabled: isAuthor,
    title: isAuthor ? "You're subscribed to your own problems and can't unsubscribe." : undefined,
    separator: true,
  });

  const choose = (action) => {
    if (action === null) {
      setOpen(false);
      moreRef.current?.focus();
      return;
    }
    setOpen(false);
    if (action === 'copy-id') onCopy();
    else if (action === 'author') onAuthor();
    else if (action === 'history') onHistory();
    else if (action === 'edit') onEdit();
    else if (action === 'review') onReview();
    else if (action === 'archive') onArchive();
    else if (action === 'subscribe') onSubscribe();
    requestAnimationFrame(() => moreRef.current?.focus());
  };

  return (
    <div className="v2-pd-actions" ref={rootRef}>
      {canEdit ? (
        <button type="button" className="v2-pd-action" onClick={onEdit} aria-label="Edit problem" title="Edit problem">
          <Pencil size={14} strokeWidth={1.7} />
          <span>Edit</span>
        </button>
      ) : null}
      {/* An archived problem is out of circulation, so it offers no review or
          testsolve entry point; the overflow menu keeps Restore and History. */}
      {!isAuthor && !archived ? (
        <button
          type="button"
          className="v2-pd-action"
          onClick={onReview}
          aria-label={reviewed ? 'View your review — open it to make changes' : canEdit ? 'Testsolve this problem' : 'Review this problem'}
          title={reviewed ? 'View your review' : canEdit ? 'Testsolve this problem' : 'Review this problem'}
        >
          {reviewed ? <CheckCircle2 size={14} strokeWidth={1.7} /> : <MessageSquare size={14} strokeWidth={1.7} />}
          <span>{reviewed ? 'View review' : canEdit ? 'Testsolve' : 'Review'}</span>
        </button>
      ) : null}

      <div className="v2-pd-more">
        <button
          ref={moreRef}
          type="button"
          className="v2-pd-iconbtn"
          title="More problem actions"
          aria-label="More problem actions"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <MoreHorizontal size={16} strokeWidth={1.7} />
        </button>
        {open ? (
          <div className="v2-pd-more__pop">
            <Menu
              items={items}
              label="Problem actions"
              className="v2-pd-menu"
              autoFocus
              onSelect={choose}
            />
          </div>
        ) : null}
      </div>

      <span className="v2-pd-sr" role="status">
        {copied === 'id' ? 'Problem ID copied' : ''}
      </span>
    </div>
  );
}

function SubscribeButton({ isAuthor, subscribed, onToggle }) {
  const title = isAuthor
    ? "You're subscribed to your own problems and can't unsubscribe."
    : subscribed
      ? 'Unsubscribe from this problem'
      : 'Subscribe to activity on this problem';
  return (
    <button
      type="button"
      className={`v2-pd-sub${isAuthor ? ' is-locked' : ''}`}
      aria-pressed={subscribed}
      aria-disabled={isAuthor || undefined}
      title={title}
      onClick={isAuthor ? undefined : onToggle}
    >
      {subscribed || isAuthor ? <BellOff size={13} strokeWidth={1.7} /> : <Bell size={13} strokeWidth={1.7} />}
      <span>{isAuthor || subscribed ? 'Subscribed' : 'Subscribe'}</span>
    </button>
  );
}

function ActivityRow({
  event,
  editing = false,
  editDraft = '',
  onEditDraft,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  editBusy = false,
  confirmingDelete = false,
  onAskDelete,
  onCancelDelete,
  onConfirmDelete,
  deleteBusy = false,
}) {
  return (
    <li className="v2-pd-act__row">
      <span className={`v2-pd-act__avatar${event.anonymous ? ' is-anon' : ''}`} aria-hidden="true">
        {event.anonymous ? <User size={11} strokeWidth={1.8} /> : event.initials}
      </span>
      <div className="v2-pd-act__content">
        <p className="v2-pd-act__text">
          <b>
            <UserLink userId={event.actorId} name={event.actorName} />
          </b>{" "}
          {event.action}
          {event.resolved ? (
            <span className="v2-pd-act__resolved-badge">Resolved</span>
          ) : null}
          {event.shortHash ? (
            <span className="v2-pd-act__version" title={event.hashTitle}>
              {event.shortHash}
            </span>
          ) : null}
          {event.at ? (
            <time className="v2-pd-act__time" dateTime={event.at} title={timeAgo(event.at)}>
              · {formatFull(event.at)}
            </time>
          ) : null}
          {event.editedAt ? (
            <span className="v2-pd-act__edited">· edited {formatFull(event.editedAt)}</span>
          ) : null}
        </p>
        {event.ratings && typeof event.ratings === 'object' && (typeof event.ratings.creativity === 'number' || typeof (event.ratings.quality ?? event.ratings.polish) === 'number' || typeof event.ratings.difficulty === 'number') ? (
          <div className="v2-pd-act__ratings">
            {typeof event.ratings.creativity === 'number' ? (
              <span className="v2-pd-act__rating-pill">Creativity <b>{event.ratings.creativity}/10</b></span>
            ) : null}
            {typeof (event.ratings.quality ?? event.ratings.polish) === 'number' ? (
              <span className="v2-pd-act__rating-pill">Polish <b>{event.ratings.quality ?? event.ratings.polish}/10</b></span>
            ) : null}
            {typeof event.ratings.difficulty === 'number' ? (
              <span className="v2-pd-act__rating-pill">Perceived diff <b>{event.ratings.difficulty}/10</b></span>
            ) : null}
          </div>
        ) : null}
        {editing ? (
          <div className="v2-pd-act__edit">
            <textarea
              value={editDraft}
              onChange={(input) => onEditDraft?.(input.target.value)}
              aria-label="Edit comment"
              rows={3}
            />
            <div className="v2-pd-act__edit-actions">
              <button type="button" onClick={onCancelEdit} disabled={editBusy}>Cancel</button>
              <button
                type="button"
                className="is-save"
                onClick={onSaveEdit}
                disabled={editBusy || !editDraft.trim()}
              >
                {editBusy ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        ) : event.body ? (
          <p className={`v2-pd-act__body${event.kind === 'comment' ? ' is-comment' : ' is-review'}`}>{event.body}</p>
        ) : null}
        {event.kind === 'comment' && !event.deleted && !editing ? (
          confirmingDelete ? (
            <div className="v2-pd-act__confirm">
              <span>Delete this comment?</span>
              <button type="button" onClick={onCancelDelete} disabled={deleteBusy}>Cancel</button>
              <button type="button" className="is-danger" onClick={onConfirmDelete} disabled={deleteBusy}>
                {deleteBusy ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          ) : event.canEdit || event.canDelete ? (
            <div className="v2-pd-act__tools">
              {event.canEdit ? <button type="button" onClick={() => onStartEdit?.(event)}>Edit</button> : null}
              {event.canDelete ? <button type="button" onClick={() => onAskDelete?.(event)}>Delete</button> : null}
            </div>
          ) : null
        ) : null}
      </div>
    </li>
  );
}

/* Answer and Solution stay folded by default. A reader who has solved or
   authored the problem opens them directly; everyone else gets one warning
   and can still read them. Not every reviewer has been through every problem,
   and that is allowed — it just should not happen by accident. */
function RevealFold({ label, needsReview, canReveal, onReveal, children }) {
  const [open, setOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const warn = !canReveal && !confirmed;

  const toggle = () => {
    if (open) {
      setOpen(false);
      setConfirmed(false);
      setError('');
      return;
    }
    // Opening the fold is the explicit reveal: fetch the key when the page
    // can show it, so Scout receives the solution only after this click.
    if (canReveal && onReveal) void onReveal();
    setOpen(true);
  };

  const revealAnyway = async () => {
    setError('');
    setBusy(true);
    try {
      if (onReveal) await onReveal();
      setConfirmed(true);
    } catch (err) {
      setError(err?.response?.data?.error?.message || 'Could not fetch it just now. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const keepHidden = () => {
    setOpen(false);
    setConfirmed(false);
    setError('');
  };

  return (
    <section className={`v2-pd-fold${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="v2-pd-fold__head"
        aria-expanded={open}
        onClick={toggle}
      >
        <ChevronRight className="v2-pd-fold__chev" size={14} strokeWidth={1.8} />
        <span>{label}</span>
        <span className="v2-pd-fold__hint">Reveal</span>
      </button>
      {open ? (
        <div className="v2-pd-fold__body">
          {warn ? (
            <div className="v2-pd-fold__warning" role="alert">
              <p>
                <AlertTriangle size={15} strokeWidth={1.8} aria-hidden="true" />
                {needsReview
                  ? "Revealing the answer and solution won't affect your review. Show them anyway?"
                  : "You haven't solved this problem yet. Do you want to see it anyway?"}
              </p>
              <div className="v2-pd-fold__warning-actions">
                <button
                  type="button"
                  className="v2-btn v2-btn--primary"
                  onClick={revealAnyway}
                  disabled={busy}
                >
                  {busy ? 'Revealing…' : 'Reveal anyway'}
                </button>
                <button
                  type="button"
                  className="v2-btn v2-btn--quiet"
                  onClick={keepHidden}
                  disabled={busy}
                >
                  Keep it hidden
                </button>
              </div>
              {error ? <p className="v2-pd-fold__error">{error}</p> : null}
            </div>
          ) : (
            children
          )}
        </div>
      ) : null}
    </section>
  );
}

const diffText = (value) => {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value.every((item) => typeof item === 'string' || typeof item === 'number')
      ? value.join('\n')
      : JSON.stringify(value, null, 2);
  }
  if (typeof value === 'object') return JSON.stringify(value, null, 2);
  return String(value);
};

/* One field of a revision: a line diff when highlighting is on, the two raw
   values when it is off. The diff is computed from the values the API already
   returned, so switching versions never needs another request. */
function DiffField({ entry, highlight }) {
  const before = diffText(entry.before);
  const after = diffText(entry.after);
  const rows = highlight ? diffLines(before, after) : [];
  const added = rows.filter((row) => row.type === 'add').length;
  const removed = rows.filter((row) => row.type === 'del').length;

  return (
    <section className="v2-pd-diff__field">
      <header>
        <span>{fieldLabel(entry.field)}</span>
        {highlight && (added || removed) ? (
          <em>
            <span className="is-add">+{added}</span>{' '}
            <span className="is-del">−{removed}</span>
          </em>
        ) : null}
      </header>
      {highlight ? (
        <div className="v2-pd-diff__lines">
          {rows.map((row, index) => (
            <div key={index} className={`v2-pd-diff__line is-${row.type}`}>
              <span className="v2-pd-diff__mark" aria-hidden="true">
                {row.type === 'add' ? '+' : row.type === 'del' ? '−' : ' '}
              </span>
              <span className="v2-pd-diff__text">{row.text || ' '}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="v2-pd-diff__plain">
          <pre>{before || '(empty)'}</pre>
          <pre>{after || '(empty)'}</pre>
        </div>
      )}
    </section>
  );
}

/* A problem's own page. Every action here is gated the same way the API gates
   it: the author, a content manager, or a role granted `content.editAny` may
   open the editor; everyone else reads the request-for-changes trail. */
export default function ProblemDetail() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth() || {};
  const [problem, setProblem] = useState(null);
  const [loading, setLoading] = useState(true);
  const showSkeleton = useDelayedLoading(loading);
  const [error, setError] = useState('');
  const [revisions, setRevisions] = useState([]);
  const [revisionState, setRevisionState] = useState('idle');
  const [, setDiffOpen] = useState(false);
  const [diff, setDiff] = useState(null);
  const [diffState, setDiffState] = useState('idle');
  const [diffError, setDiffError] = useState('');
  const [selectedVersion, setSelectedVersion] = useState(null);
  const [diffHighlight, setDiffHighlight] = useState(true);
  const [restoreConfirm, setRestoreConfirm] = useState(false);
  const [restoreState, setRestoreState] = useState('idle');
  const [restoreError, setRestoreError] = useState('');
  const [restoreNotice, setRestoreNotice] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [comments, setComments] = useState([]);
  const [commentsState, setCommentsState] = useState('idle');
  const [commentDraft, setCommentDraft] = useState('');
  const [commentBusy, setCommentBusy] = useState(false);
  const [commentError, setCommentError] = useState('');
  const [editingCommentId, setEditingCommentId] = useState(null);
  const [commentEditDraft, setCommentEditDraft] = useState('');
  const [commentEditBusy, setCommentEditBusy] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [commentDeleteBusy, setCommentDeleteBusy] = useState(false);
  const [commentActionError, setCommentActionError] = useState('');
  const [tagEditing, setTagEditing] = useState(false);
  const [tagDraft, setTagDraft] = useState([]);
  const [tagSaving, setTagSaving] = useState(false);
  const [tagError, setTagError] = useState('');
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [archiveError, setArchiveError] = useState('');
  const [eloAppealOpen, setEloAppealOpen] = useState(false);
  const [eloAppealDirection, setEloAppealDirection] = useState('unsure');
  const [eloAppealReason, setEloAppealReason] = useState('');
  const [eloAppealProposal, setEloAppealProposal] = useState(null);
  const [eloAppealBusy, setEloAppealBusy] = useState(false);
  const [eloAppealError, setEloAppealError] = useState('');
  const [activityExpanded, setActivityExpanded] = useState(false);
  const [reviewsExpanded, setReviewsExpanded] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [copied, setCopied] = useState('');
  const [subscribed, setSubscribed] = useState(false);
  const [revealData, setRevealData] = useState(null);
  const revealDataRef = useRef(null);
  const scrollerRef = useRef(null);
  const activityRef = useRef(null);
  const copyTimerRef = useRef(null);
  const commentRef = useRef(null);

  // Publish the problem in view so the Scout dock can answer "this problem"
  // even before the page has been saved or reloaded.
  useEffect(() => {
    if (!problem?.id) {
      setScoutPageContext(null);
      return undefined;
    }
    const statement = problem.latex || problem.text || '';
    const answerRevealed = revealData?.answer != null;
    const solutionRevealed = revealData?.solution != null;
    const tikzMatch = statement.match(/\\begin\{tikzpicture\*?\}[\s\S]*?\\end\{tikzpicture\*?\}/);
    setScoutPageContext({
      page: `/problem/${problem.id}`,
      problemId: problem.id,
      latex: statement,
      answerRevealed,
      solutionRevealed,
      ...(answerRevealed ? { answer: revealData.answer } : {}),
      ...(solutionRevealed ? { solution: revealData.solution } : {}),
      ...(problem.tikzSource || tikzMatch?.[0] ? { tikzSource: problem.tikzSource || tikzMatch[0] } : {}),
      displayId: problem.displayId || problem.id,
      problem: {
        id: problem.id,
        displayId: problem.displayId || problem.id,
        latex: statement,
        topics: Array.isArray(problem.topics) ? problem.topics : [],
        stage: problem.stage || '',
        difficulty: problem.difficulty ?? null,
        eloRating: Number.isFinite(Number(problem.eloRating)) ? Number(problem.eloRating) : null,
      },
    });
    return () => setScoutPageContext(null);
  }, [problem, revealData]);

  const authorId = problem?.authorId || problem?.author?.id || null;
  const isAuthor = Boolean(problem?._isAuthor || (user?.id && authorId && String(user.id) === String(authorId)));
  const archived = String(problem?._displayStatus || problem?.stage || '') === 'Archived';
  // The archive routes accept the author or a content manager, not every
  // content.editAny holder, so the menu follows the route's own rule.
  const canArchive = Boolean(problem && (isAuthor || problem._isAdmin));
  // The appeal routes accept the author or a content manager (the same rule
  // as archive), not every content.editAny holder.
  const canAdjustElo = canArchive;
  // Solving or reviewing the problem (or authoring it) reveals the answer and
  // solution without a prompt; everyone else is warned first.
  const { hasSolved } = useProblemAccess(problem);
  const canEdit = useMemo(() => {
    if (!problem) return false;
    return Boolean(
      isAuthor ||
        problem._isAdmin ||
        user?.membership?.permissions?.['content.editAny'] ||
        user?.permissions?.['content.editAny']
    );
  }, [problem, user, isAuthor]);
  // Review notes and endorsements can quote the solution. Keep them out of the
  // page until the reader has solved or reviewed the problem, even if an older
  // API response still carries the feedback rows.
  const canReadFeedback =
    Boolean(problem?._canSeeSolution) || isAuthor || hasSolved || canEdit;
  // The fold warns before it asks for this, so reading the key without having
  // reviewed the problem stays an explicit choice, never part of the first load.
  const requestReveal = async (field = 'answer') => {
    const current = revealDataRef.current || { answer: null, solution: null };
    if (current[field] != null) return current;
    const res = await api.get(`/problems/${encodeURIComponent(problem.id || id)}`, {
      params: { reveal: 1, field },
    });
    const data = res.data || {};
    const next = {
      ...current,
      ...(field === 'answer' ? { answer: data.answer ?? null } : { solution: data.solution ?? null }),
    };
    revealDataRef.current = next;
    setRevealData(next);
    return next;
  };
  const feedbacks = useMemo(
    () => (canReadFeedback && Array.isArray(problem?.feedbacks) ? problem.feedbacks : []),
    [canReadFeedback, problem?.feedbacks]
  );
  // Every review belongs on the page, not only the unresolved ones: once an
  // author acts on a note it stays part of the problem's record, and an
  // endorsement is a review too.
  const reviews = useMemo(
    () =>
      feedbacks
        .slice()
        .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)),
    [feedbacks]
  );
  const rubricAverages = useMemo(() => {
    let creativitySum = 0, creativityCount = 0;
    let polishSum = 0, polishCount = 0;
    let difficultySum = 0, difficultyCount = 0;

    feedbacks.forEach((fb) => {
      const r = fb.ratings && typeof fb.ratings === 'object' ? fb.ratings : {};
      if (typeof r.creativity === 'number' && Number.isFinite(r.creativity)) {
        creativitySum += r.creativity;
        creativityCount++;
      }
      const q = r.quality ?? r.polish;
      if (typeof q === 'number' && Number.isFinite(q)) {
        polishSum += q;
        polishCount++;
      }
      if (typeof r.difficulty === 'number' && Number.isFinite(r.difficulty)) {
        difficultySum += r.difficulty;
        difficultyCount++;
      }
    });

    if (!creativityCount && !polishCount && !difficultyCount) return null;
    return {
      creativity: creativityCount ? (creativitySum / creativityCount).toFixed(1).replace(/\.0$/, '') : null,
      polish: polishCount ? (polishSum / polishCount).toFixed(1).replace(/\.0$/, '') : null,
      difficulty: difficultyCount ? (difficultySum / difficultyCount).toFixed(1).replace(/\.0$/, '') : null,
      totalReviews: Math.max(creativityCount, polishCount, difficultyCount),
    };
  }, [feedbacks]);
  const myReview = useMemo(() => {
    if (!user?.id) return null;
    return (
      feedbacks.find(
        (feedback) => String(feedback.userId || feedback.user?.id || '') === String(user.id)
      ) || null
    );
  }, [feedbacks, user?.id]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setProblem(null);
    setEloAppealOpen(false);
    setEloAppealProposal(null);
    setEloAppealError('');
    setRevisions([]);
    setRevisionState('idle');
    setDiffOpen(false);
    setDiff(null);
    setDiffState('idle');
    setDiffError('');
    setComments([]);
    setCommentsState('idle');
    setCommentDraft('');
    setCommentError('');
    setActivityExpanded(false);
    setReviewsExpanded(false);
    setHistoryOpen(false);
    setCopied('');
    revealDataRef.current = null;
    setRevealData(null);
    (async () => {
      try {
        const res = await api.get(`/problems/${encodeURIComponent(id)}`);
        if (!cancelled) setProblem(res.data || null);
      } catch (err) {
        if (!cancelled) {
          setProblem(null);
          setError(err.response?.data?.error?.message || 'Problem not found.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, reloadKey]);

  useEffect(() => {
    if (!problem?.id) {
      setRevisions([]);
      setRevisionState('idle');
      return undefined;
    }
    let cancelled = false;
    setRevisionState('loading');
    api
      .get(`/problems/${encodeURIComponent(problem.id)}/revisions`)
      .then((res) => {
        if (!cancelled) {
          setRevisions(Array.isArray(res.data) ? res.data : []);
          setRevisionState('ready');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRevisions([]);
          setRevisionState('error');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [problem?.id]);

  useEffect(() => {
    if (!problem?.id) {
      setComments([]);
      setCommentsState('idle');
      return undefined;
    }
    let cancelled = false;
    setCommentsState('loading');
    api
      .get(`/problems/${encodeURIComponent(problem.id)}/comments`)
      .then((res) => {
        if (!cancelled) {
          setComments(Array.isArray(res.data) ? res.data : []);
          setCommentsState('ready');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setComments([]);
          setCommentsState('error');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [problem?.id]);

  useEffect(() => {
    if (!problem?.id) {
      setSubscribed(false);
      return;
    }
    if (isAuthor) {
      setSubscribed(true);
      return;
    }
    setSubscribed(Boolean(readSubscriptions()[problem.id]));
  }, [problem?.id, isAuthor]);

  useEffect(() => {
    scrollerRef.current?.scrollTo({ top: 0 });
  }, [id]);

  useEffect(() => {
    if (!historyOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setHistoryOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [historyOpen]);

  useEffect(
    () => () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    },
    []
  );

  useEffect(() => {
    const textarea = commentRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 180)}px`;
  }, [commentDraft]);

  const displayId = problem?.displayId || id;
  const statement = problem?.latex || problem?.text || '';
  const topics = Array.isArray(problem?.topics) ? problem.topics : [];
  const usageCount = Number(problem?.usageCount) || 0;
  const placementCount = Array.isArray(problem?.officialPlacements)
    ? problem.officialPlacements.length
    : 0;
  const examUses = Math.max(usageCount, placementCount);
  // The empty projection is not an approval card. It is only worth showing
  // when there is a real revision/legacy decision, or when exam pinning makes
  // the missing approval actionable.
  const showApproval = Boolean(
    problem?.approval &&
      (problem.approval.revisionId || problem.approval.legacy || examUses > 0)
  );
  const difficulty = problem?.difficulty ?? problem?.quality;
  const elo = Number(problem?.eloRating);
  const proposalConfidence = Number(eloAppealProposal?.confidence);
  const proposalConfidenceLabel = Number.isFinite(proposalConfidence)
    ? `${Math.round(proposalConfidence * 100)}%`
    : '—';
  const solves = Number(problem?.solveCount);
  const uiStage = toUiStage(problem?._displayStatus || problem?.stage || 'Idea');
  const latestRevision = revisions.reduce(
    (latest, revision) =>
      !latest || (Number(revision.version) || 0) > (Number(latest.version) || 0)
        ? revision
        : latest,
    null
  );
  const latestVersion = Number(latestRevision?.version) || 0;
  const latestHash = shortRevisionHash(latestRevision);

  const loadDiff = async (version = latestVersion) => {
    if (!problem?.id || !version || version < 1) return;
    setDiffOpen(true);
    setDiffState('loading');
    setDiffError('');
    try {
      const res = await api.get(
        `/problems/${encodeURIComponent(problem.id)}/revisions/${version}/diff`,
        { params: { base: 'prev' } }
      );
      const data = res.data;
      if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.fields)) {
        throw new Error('Unexpected revision diff response.');
      }
      setDiff(data);
      setDiffState('ready');
    } catch (err) {
      setDiff(null);
      setDiffState('error');
      setDiffError(err.response?.data?.error?.message || 'Could not compare these revisions.');
    }
  };

  useEffect(() => {
    if (!problem?.id || latestVersion < 2) return;
    if (searchParams.get('diff') !== 'latest') return;
    loadDiff(latestVersion);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [problem?.id, latestVersion, searchParams]);

  const authorName = personName(problem?.author);
  const authorInitials = avatarInitials(problem?.author);

  const activity = useMemo(() => {
    const rows = [];
    if (problem?.createdAt) {
      rows.push({
        id: 'created',
        kind: 'created',
        at: problem.createdAt,
        actorId: authorId,
        actorName: authorName,
        initials: authorInitials,
        action: 'created this problem',
      });
    }
    if (revisions.length) {
      revisions.forEach((revision) => {
        // The baseline revision is the same event as the created row above.
        if (revision.changes?._meta?.kind === 'created') return;
        const fields = revisionFields(revision.changes);
        const stageChange = revision.changes?.stage;
        const stageTo = stageChange && typeof stageChange === 'object' ? stageChange.to : null;
        const baseAction = stageTo
          ? `moved this problem to ${toUiStage(stageTo)}`
          : fields.length
            ? `updated ${fields.map(fieldLabel).join(', ')}`
            : 'saved a new version';
        const action = revision.changes?._meta?.scoutAssisted === true
          ? `${baseAction} with Scout’s help`
          : baseAction;
        rows.push({
          id: `revision-${revision.id}`,
          kind: 'revision',
          at: revision.createdAt,
          actorId: revision.user?.id || null,
          actorName: personName(revision.user),
          initials: avatarInitials(revision.user),
          action,
          shortHash: shortRevisionHash(revision),
          hashTitle: revision.id ? `Revision ${revision.id}` : undefined,
        });
      });
    }
    feedbacks.forEach((feedback) => {
      const reviewer = feedback.user || feedback.reviewer || null;
      rows.push({
        id: `feedback-${feedback.id}`,
        kind: 'review',
        at: feedback.createdAt || null,
        actorId: reviewer?.id || feedback.userId || null,
        actorName: personName(reviewer),
        initials: avatarInitials(reviewer),
        action: feedback.isEndorsement
          ? 'endorsed this problem'
          : 'requested changes',
        resolved: Boolean(
          feedback.resolved ||
            ['resolved', 'fixed'].includes(String(feedback.resolutionStatus || '').toLowerCase())
        ),
        ratings: feedback.ratings && typeof feedback.ratings === 'object' ? feedback.ratings : null,
        body: reviewCommentText(feedback.feedback),
      });
    });
    comments.forEach((comment) => {
      const deleted = Boolean(comment.deletedAt);
      const author = personName(comment.user);
      const deleter = comment.deletedBy ? personName(comment.deletedBy) : 'An admin';
      const selfDeleted = deleted && String(comment.deletedById || '') === String(comment.user?.id || '');
      rows.push({
        id: `comment-${comment.id}`,
        kind: 'comment',
        at: deleted ? comment.deletedAt : comment.createdAt,
        actorId: deleted ? comment.deletedById || null : comment.user?.id || null,
        actorName: deleted ? deleter : author,
        initials: deleted ? avatarInitials(comment.deletedBy) : avatarInitials(comment.user),
        action: deleted
          ? selfDeleted
            ? 'deleted their comment'
            : `deleted ${author}’s comment`
          : 'commented',
        body: deleted ? '' : comment.body || '',
        deleted,
        editedAt: deleted ? null : comment.editedAt || null,
        commentId: comment.id,
        canEdit: !deleted && String(comment.user?.id) === String(user?.id || ''),
        canDelete:
          !deleted &&
          (String(comment.user?.id) === String(user?.id || '') || Boolean(problem?._isAdmin)),
      });
    });
    const activityTime = (row) => {
      const time = row.at ? new Date(row.at).getTime() : NaN;
      return Number.isFinite(time) ? time : Infinity;
    };
    return rows
      .filter((row) => row.kind === 'review' || (row.at && !Number.isNaN(new Date(row.at).getTime())))
      .sort((a, b) => {
        const aTime = activityTime(a);
        const bTime = activityTime(b);
        if (aTime === bTime) return 0;
        return aTime - bTime;
      });
  }, [problem, authorName, authorInitials, canEdit, revisions, feedbacks, comments, user?.id]);

  const visibleActivity = activityExpanded ? activity : activity.slice(-6);
  const hiddenActivityCount = Math.max(0, activity.length - visibleActivity.length);
  const historyRevisions = useMemo(
    () =>
      revisions
        .slice()
        .sort(
          (a, b) =>
            new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
        ),
    [revisions]
  );
  const selectedRevision =
    historyRevisions.find(
      (revision) => Number(revision.version) === Number(selectedVersion)
    ) || null;
  const selectedIsCurrent = Boolean(
    selectedRevision && latestRevision && selectedRevision.id === latestRevision.id
  );

  const handleCopy = async () => {
    try {
      await writeClipboard(displayId);
      setCopied('id');
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(''), 1800);
    } catch {
      setCopied('');
    }
  };

  const openHistory = () => {
    setHistoryOpen(true);
    setRestoreConfirm(false);
    setRestoreError('');
    setRestoreState('idle');
    setSelectedVersion(latestVersion || null);
    if (latestVersion) loadDiff(latestVersion);
  };

  const selectVersion = (version) => {
    setSelectedVersion(version);
    setRestoreConfirm(false);
    setRestoreError('');
    setRestoreState('idle');
    loadDiff(version);
  };

  const restoreVersion = async (version) => {
    if (!problem?.id || restoreState === 'busy') return;
    if (!restoreConfirm) {
      setRestoreConfirm(true);
      return;
    }
    setRestoreState('busy');
    setRestoreError('');
    try {
      await api.post(
        `/problems/${encodeURIComponent(problem.id)}/revisions/${version}/restore`
      );
      setRestoreState('idle');
      setRestoreConfirm(false);
      setHistoryOpen(false);
      setRestoreNotice(`Restored version ${version}. It is now the current version.`);
      setReloadKey((key) => key + 1);
    } catch (err) {
      setRestoreState('error');
      setRestoreError(
        err.response?.data?.error?.message || 'Could not restore this version.'
      );
    }
  };

  useEffect(() => {
    if (!historyOpen) return;
    if (!selectedVersion && latestVersion) {
      setSelectedVersion(latestVersion);
      loadDiff(latestVersion);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyOpen, latestVersion, selectedVersion]);

  const appealErrorMessage = (err, fallback) =>
    err.response?.data?.error?.message ||
    (typeof err.response?.data?.error === 'string' ? err.response.data.error : '') ||
    fallback;

  const openEloAppeal = () => {
    setEloAppealDirection('unsure');
    setEloAppealReason('');
    setEloAppealProposal(null);
    setEloAppealError('');
    setEloAppealOpen(true);
  };

  const closeEloAppeal = () => {
    if (eloAppealBusy) return;
    setEloAppealOpen(false);
    setEloAppealError('');
  };

  const submitEloAppeal = async (event) => {
    event?.preventDefault?.();
    if (!problem?.id || eloAppealBusy) return;
    const reason = eloAppealReason.trim();
    if (reason.length < 100) {
      setEloAppealError(
        `Give at least 100 characters of reasoning (you have ${reason.length}).`
      );
      return;
    }
    setEloAppealBusy(true);
    setEloAppealError('');
    try {
      const res = await api.post(
        `/problems/${encodeURIComponent(problem.id)}/elo-appeals`,
        { direction: eloAppealDirection, reason }
      );
      const appeal = res.data?.appeal || res.data;
      if (!appeal?.id || !Number.isFinite(Number(appeal.proposedElo))) {
        throw new Error('The proposal came back incomplete. Try again.');
      }
      setEloAppealProposal(appeal);
    } catch (err) {
      setEloAppealError(appealErrorMessage(err, 'Could not generate this appeal.'));
    } finally {
      setEloAppealBusy(false);
    }
  };

  const decideEloAppeal = async (decision) => {
    if (!problem?.id || !eloAppealProposal?.id || eloAppealBusy) return;
    setEloAppealBusy(true);
    setEloAppealError('');
    try {
      const res = await api.post(
        `/problems/${encodeURIComponent(problem.id)}/elo-appeals/${encodeURIComponent(
          eloAppealProposal.id
        )}/decide`,
        { decision }
      );
      if (decision === 'approve') {
        const saved = Number(res.data?.problem?.eloRating ?? eloAppealProposal.proposedElo);
        const value = Number.isFinite(saved) ? saved : Number(eloAppealProposal.proposedElo);
        setProblem((current) =>
          current
            ? {
                ...current,
                eloRating: value,
                eloConfidence:
                  res.data?.problem?.eloConfidence ?? current.eloConfidence ?? 0.5,
              }
            : current
        );
        setRestoreNotice(`Appeal approved. Elo updated to ${Math.round(value).toLocaleString()}.`);
      } else {
        setRestoreNotice('Appeal rejected. The Elo is unchanged.');
      }
      setEloAppealProposal(null);
      setEloAppealOpen(false);
    } catch (err) {
      setEloAppealError(appealErrorMessage(err, 'Could not decide this appeal.'));
    } finally {
      setEloAppealBusy(false);
    }
  };

  const toggleArchive = async () => {
    if (!problem?.id || archiveBusy) return;
    setArchiveBusy(true);
    setArchiveError('');
    try {
      if (archived) {
        await api.put(`/problems/${encodeURIComponent(problem.id)}/unarchive`);
        setRestoreNotice('Problem restored to Idea.');
      } else {
        await api.put(`/problems/${encodeURIComponent(problem.id)}/archive`, {});
        setRestoreNotice('Problem archived. It stays in the archive and can be restored.');
      }
      setReloadKey((key) => key + 1);
    } catch (err) {
      setArchiveError(
        err.response?.data?.error?.message || 'Could not change the archive state.'
      );
    } finally {
      setArchiveBusy(false);
    }
  };

  const toggleSubscription = () => {
    if (!problem?.id || isAuthor) return;
    const next = { ...readSubscriptions() };
    if (next[problem.id]) delete next[problem.id];
    else next[problem.id] = true;
    writeSubscriptions(next);
    setSubscribed(Boolean(next[problem.id]));
  };

  const saveCommentEdit = async () => {
    const body = commentEditDraft.trim();
    if (!problem?.id || !editingCommentId || !body || commentEditBusy) return;
    setCommentEditBusy(true);
    setCommentActionError('');
    try {
      const res = await api.put(
        `/problems/${encodeURIComponent(problem.id)}/comments/${encodeURIComponent(editingCommentId)}`,
        { body }
      );
      setComments((current) =>
        current.map((comment) =>
          String(comment.id) === String(editingCommentId)
            ? { ...comment, ...(res.data || {}), body }
            : comment
        )
      );
      setEditingCommentId(null);
      setCommentEditDraft('');
    } catch (err) {
      setCommentActionError(err.response?.data?.error?.message || 'Could not edit your comment.');
    } finally {
      setCommentEditBusy(false);
    }
  };

  const deleteComment = async () => {
    if (!problem?.id || !confirmDeleteId || commentDeleteBusy) return;
    setCommentDeleteBusy(true);
    setCommentActionError('');
    try {
      const res = await api.delete(
        `/problems/${encodeURIComponent(problem.id)}/comments/${encodeURIComponent(confirmDeleteId)}`
      );
      setComments((current) =>
        current.map((comment) =>
          String(comment.id) === String(confirmDeleteId)
            ? { ...comment, ...(res.data || {}), body: '' }
            : comment
        )
      );
      setConfirmDeleteId(null);
    } catch (err) {
      setCommentActionError(err.response?.data?.error?.message || 'Could not delete this comment.');
    } finally {
      setCommentDeleteBusy(false);
    }
  };

  const saveTags = async () => {
    if (!problem?.id || tagSaving) return;
    const next = tagDraft.map((tag) => String(tag).trim()).filter(Boolean);
    setTagSaving(true);
    setTagError('');
    try {
      const res = await api.put(`/problems/${encodeURIComponent(problem.id)}`, {
        topics: next,
        baseUpdatedAt: problem.updatedAt,
      });
      setProblem((current) =>
        current
          ? {
              ...current,
              ...(res.data || {}),
              // The save ack is blind-review redacted; keep the thread this
              // page already loaded rather than replacing it with nothing.
              feedbacks: current.feedbacks,
              topics: Array.isArray(res.data?.topics) ? res.data.topics : next,
            }
          : current
      );
      setTagEditing(false);
    } catch (err) {
      setTagError(err.response?.data?.error?.message || 'Could not save tags.');
    } finally {
      setTagSaving(false);
    }
  };

  const submitComment = async (event) => {
    event?.preventDefault?.();
    const body = commentDraft.trim();
    if (!problem?.id || !body || commentBusy) return;
    setCommentBusy(true);
    setCommentError('');
    try {
      const res = await api.post(`/problems/${encodeURIComponent(problem.id)}/comments`, { body });
      if (res.data?.id) setComments((current) => [...current, res.data]);
      setCommentDraft('');
      setActivityExpanded(true);
    } catch (err) {
      setCommentError(err.response?.data?.error?.message || 'Could not post your comment.');
    } finally {
      setCommentBusy(false);
    }
  };

  if (loading) {
    return (
      <>
        <Header
          crumbs={
            <span className="v2-pd-crumb">
              <b>Problem</b>
              <span className="v2-pd-crumb__sep" aria-hidden="true">›</span>
              <span>{id}</span>
            </span>
          }
        />
        {showSkeleton ? <SkeletonDesk label="Loading problem…" lines={7} /> : null}
      </>
    );
  }

  if (error || !problem) {
    return (
      <>
        <Header
          crumbs={
            <span className="v2-pd-crumb">
              <Link to="/profile" className="v2-pd-crumb__link">Profile</Link>
              <span className="v2-pd-crumb__sep" aria-hidden="true">›</span>
              <b>{id}</b>
            </span>
          }
        />
        <p className="v2-pd-empty v2-pd-empty--bad">
          {error || 'Problem not found.'} <Link to="/profile">Back to your profile</Link>
        </p>
      </>
    );
  }

  const crumb = (
    <span className="v2-pd-crumb">
      <Link to="/inventory" className="v2-pd-crumb__link">
        Problem Inventory
      </Link>
      <span className="v2-pd-crumb__sep" aria-hidden="true">›</span>
      {authorId ? (
        <Link
          to={`/users/${encodeURIComponent(authorId)}`}
          className="v2-pd-author"
          title={`Open ${authorName}'s profile`}
        >
          <span className="v2-pd-author__name">{authorName}</span>
        </Link>
      ) : (
        <span className="v2-pd-author">
          <span className="v2-pd-author__name">{authorName}</span>
        </span>
      )}
      <span className="v2-pd-crumb__sep" aria-hidden="true">›</span>
      <b>{displayId}</b>
    </span>
  );

  return (
    <>
      <Header crumbs={crumb} />

      {archiveError ? (
        <p className="v2-pd-restored v2-pd-restored--bad" role="alert">
          {archiveError}
          <button
            type="button"
            className="v2-pd-restored__close"
            onClick={() => setArchiveError('')}
            aria-label="Dismiss archive error"
          >
            ×
          </button>
        </p>
      ) : null}

      {restoreNotice ? (
        <p className="v2-pd-restored" role="status">
          {restoreNotice}
          <button
            type="button"
            className="v2-pd-restored__close"
            onClick={() => setRestoreNotice('')}
            aria-label="Dismiss notice"
          >
            ×
          </button>
        </p>
      ) : null}

      <div className="v2-pd" ref={scrollerRef}>
        <div className="v2-pd__inner">
          <h1 className="v2-pd-sr">Problem {displayId}</h1>

          <div className="v2-pd__topbar">
            <ProblemActions
              canEdit={canEdit}
              isAuthor={isAuthor}
              authorId={authorId}
              displayId={displayId}
              revisionLabel={latestHash}
              copied={copied}
              subscribed={subscribed}
              reviewed={Boolean(myReview)}
              onCopy={handleCopy}
              onAuthor={() => authorId && navigate(`/users/${encodeURIComponent(authorId)}`)}
              onHistory={openHistory}
              onEdit={() => navigate(`/problem/${encodeURIComponent(problem.id || id)}/fix`)}
              onReview={() => navigate(`/review/${encodeURIComponent(problem.id || id)}`)}
              onSubscribe={toggleSubscription}
              archived={archived}
              canArchive={canArchive}
              archiveBusy={archiveBusy}
              onArchive={toggleArchive}
            />
          </div>

          <div className="v2-pd-grid">
            <main className="v2-pd-core">
              <section className="v2-pd-statement" aria-label="Problem statement">
                <KatexRenderer latex={statement || '_No statement yet._'} block />
              </section>

              <div className="v2-pd-folds" key={displayId}>
                <RevealFold
                  label="Answer"
                  needsReview={problem?._canSeeSolution === false}
                  canReveal={isAuthor || hasSolved}
                  onReveal={() => requestReveal('answer')}
                >
                  <p className="v2-pd-answer">{revealData?.answer ?? problem.answer ?? 'No answer recorded.'}</p>
                </RevealFold>

                <RevealFold
                  label="Solution"
                  needsReview={problem?._canSeeSolution === false}
                  canReveal={isAuthor || hasSolved}
                  onReveal={() => requestReveal('solution')}
                >
                  <KatexRenderer latex={revealData?.solution ?? problem.solution ?? '_No solution yet._'} block />
                </RevealFold>
              </div>
            </main>

            <aside className="v2-pd-rail" aria-label="Problem properties">
              <h2 className="v2-pd-rail__head">Properties</h2>

              <div className="v2-pd-props">
                <div className="v2-pd-prop v2-pd-prop--stage">
                  <span className="v2-pd-prop__icon" aria-hidden="true">
                    <span className={`v2-pd-stage-dot dot ${stageDotKind(uiStage)}`} />
                  </span>
                  <span className="v2-pd-prop__label">Status</span>
                  <span className="v2-pd-prop__value">{uiStage}</span>
                </div>
                <div className="v2-pd-prop">
                  <span className="v2-pd-prop__icon" aria-hidden="true"><Gauge size={14} strokeWidth={1.7} /></span>
                  <span className="v2-pd-prop__label">Difficulty</span>
                  <span className="v2-pd-prop__value">{difficulty ? `${difficulty} / 10` : '—'}</span>
                </div>
                <div className="v2-pd-prop">
                  <span className="v2-pd-prop__icon" aria-hidden="true"><Trophy size={14} strokeWidth={1.7} /></span>
                  <span className="v2-pd-prop__label">Elo</span>
                  <span className="v2-pd-prop__value v2-pd-prop__value--editable">
                    {Number.isFinite(elo) ? Math.round(elo) : '—'}
                    {canAdjustElo ? (
                      <button
                        type="button"
                        className="v2-pd-prop__edit"
                        onClick={openEloAppeal}
                        aria-label="Appeal Elo"
                        title="Appeal this problem's Elo"
                      >
                        <Pencil size={11} strokeWidth={2} />
                      </button>
                    ) : null}
                  </span>
                </div>
                <div className="v2-pd-prop">
                  <span className="v2-pd-prop__icon" aria-hidden="true"><CheckCircle2 size={14} strokeWidth={1.7} /></span>
                  <span className="v2-pd-prop__label">Solves</span>
                  <span className="v2-pd-prop__value">{Number.isFinite(solves) ? solves : '—'}</span>
                </div>
                <div className="v2-pd-prop">
                  <span className="v2-pd-prop__icon" aria-hidden="true"><Layers size={14} strokeWidth={1.7} /></span>
                  <span className="v2-pd-prop__label">Used in</span>
                  <span className="v2-pd-prop__value">{examUses === 1 ? '1 exam' : `${examUses} exams`}</span>
                </div>
              </div>

              {examUses > 0 ? (
                <p className="v2-pd-rail__note">
                  Exam papers pin their revision, so edits will not change a paper that already uses it.
                </p>
              ) : null}

              <section className="v2-pd-rail__section">
                <div className="v2-pd-rail__sectionhead v2-pd-rail__sectionhead--tags">
                  <h3>Tags</h3>
                  <span>{topics.length}</span>
                  {canEdit ? (
                    <button
                      type="button"
                      className="v2-pd-tag-edit"
                      aria-label="Edit tags"
                      title="Edit tags"
                      onClick={() => {
                        if (tagEditing) {
                          setTagEditing(false);
                          setTagError('');
                        } else {
                          setTagDraft(topics);
                          setTagError('');
                          setTagEditing(true);
                        }
                      }}
                    >
                      <Plus size={13} strokeWidth={2} />
                    </button>
                  ) : null}
                </div>
                {tagEditing ? (
                  <div className="v2-pd-tag-editor">
                    <TagInput value={tagDraft} onChange={setTagDraft} showLabel={false} />
                    {tagError ? <p className="v2-pd-tag-editor__error" role="alert">{tagError}</p> : null}
                    <div className="v2-pd-tag-editor__actions">
                      <button
                        type="button"
                        onClick={() => {
                          setTagEditing(false);
                          setTagError('');
                        }}
                        disabled={tagSaving}
                      >
                        Cancel
                      </button>
                      <button type="button" className="is-save" onClick={saveTags} disabled={tagSaving}>
                        {tagSaving ? 'Saving…' : 'Save'}
                      </button>
                    </div>
                  </div>
                ) : topics.length ? (
                  <div className="v2-pd-tags">
                    {topics.map((tag) => (
                      <TagPill key={tag} tag={tag} className="v2-pd-tag" />
                    ))}
                  </div>
                ) : (
                  <p className="v2-pd-rail__empty">No tags yet.</p>
                )}
              </section>

              {rubricAverages ? (
                <section className="v2-pd-rail__section v2-pd-rubric-summary">
                  <div className="v2-pd-rail__sectionhead">
                    <h3>Review scores</h3>
                    <span>
                      {rubricAverages.totalReviews}{' '}
                      {rubricAverages.totalReviews === 1 ? 'rating' : 'ratings'}
                    </span>
                  </div>
                  <div className="v2-pd-rubric-grid">
                    {rubricAverages.creativity ? (
                      <div className="v2-pd-rubric-card">
                        <span className="v2-pd-rubric-label">Creativity</span>
                        <span className="v2-pd-rubric-val">{rubricAverages.creativity}<b>/10</b></span>
                      </div>
                    ) : null}
                    {rubricAverages.polish ? (
                      <div className="v2-pd-rubric-card">
                        <span className="v2-pd-rubric-label">Polish</span>
                        <span className="v2-pd-rubric-val">{rubricAverages.polish}<b>/10</b></span>
                      </div>
                    ) : null}
                    {rubricAverages.difficulty ? (
                      <div className="v2-pd-rubric-card">
                        <span className="v2-pd-rubric-label">Perceived diff</span>
                        <span className="v2-pd-rubric-val">{rubricAverages.difficulty}<b>/10</b></span>
                      </div>
                    ) : null}
                  </div>
                </section>
              ) : null}

              {canReadFeedback && reviews.length ? (
                <section className="v2-pd-rail__section v2-pd-reviews">
                  <div className="v2-pd-rail__sectionhead">
                    <h3>Reviews</h3>
                    <span>{reviews.length}</span>
                  </div>
                  <ul className="v2-pd-rail__reviews">
                    {(reviewsExpanded ? reviews : reviews.slice(0, 4)).map((review) => {
                      const r = review.ratings && typeof review.ratings === 'object' ? review.ratings : {};
                      const hasRatings = typeof r.creativity === 'number' || typeof (r.quality ?? r.polish) === 'number' || typeof r.difficulty === 'number';
                      const status = review.isEndorsement ? 'Endorsed' : review.resolved ? 'Resolved' : 'Open';
                      const attempt = review.attempt && typeof review.attempt === 'object' ? review.attempt : null;
                      const attemptAnswer =
                        (typeof attempt?.answer === 'string' && attempt.answer.trim()) ||
                        (typeof review.answer === 'string' && review.answer.trim()) ||
                        '';
                      const attemptWork =
                        (typeof attempt?.work === 'string' && attempt.work.trim()) ||
                        (typeof review.work === 'string' && review.work.trim()) ||
                        '';
                      const attemptScore = Number(attempt?.score);
                      const attemptCorrect = Number.isFinite(attemptScore) ? attemptScore >= 0.5 : null;
                      return (
                        <li key={review.id} className="v2-pd-rail__review">
                          <div className="v2-pd-rail__review-head">
                            <span className={`v2-pd-rail__review-status is-${status.toLowerCase()}`}>
                              {status}
                            </span>
                            <span className="v2-pd-rail__review-who">
                              {personName(review.user || review.reviewer)}
                            </span>
                            {review.createdAt ? (
                              <span className="v2-pd-rail__review-when">{formatWhen(review.createdAt)}</span>
                            ) : null}
                          </div>
                          <p className="v2-pd-rail__review-text">
                            {reviewCommentText(review.feedback) || 'Review note'}
                          </p>
                          {attemptCorrect !== null || attemptAnswer ? (
                            <div className="v2-pd-rail__attempt">
                              {attemptCorrect !== null ? (
                                <span
                                  className={`v2-pd-rail__attempt-verdict is-${attemptCorrect ? 'correct' : 'incorrect'}`}
                                >
                                  {attemptCorrect ? 'Correct' : 'Incorrect'}
                                </span>
                              ) : null}
                              {attemptAnswer ? (
                                <span className="v2-pd-rail__attempt-answer">
                                  Answer <code>{attemptAnswer}</code>
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                          {attemptWork ? (
                            <div className="v2-pd-rail__attempt-work">
                              <span className="v2-pd-rail__attempt-work-label">Reviewer's work</span>
                              <p>{attemptWork}</p>
                            </div>
                          ) : null}
                          {hasRatings ? (
                            <div className="v2-pd-rail__review-ratings">
                              {typeof r.creativity === 'number' ? <span className="v2-pd-rail__rating-tag">Creativity <b>{r.creativity}/10</b></span> : null}
                              {typeof (r.quality ?? r.polish) === 'number' ? <span className="v2-pd-rail__rating-tag">Polish <b>{r.quality ?? r.polish}/10</b></span> : null}
                              {typeof r.difficulty === 'number' ? <span className="v2-pd-rail__rating-tag">Diff <b>{r.difficulty}/10</b></span> : null}
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                  {reviews.length > 4 ? (
                    <button
                      type="button"
                      className="v2-pd-rail__link"
                      onClick={() => setReviewsExpanded((value) => !value)}
                    >
                      {reviewsExpanded ? 'Show fewer reviews' : `Show all ${reviews.length} reviews`}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="v2-pd-rail__action"
                    onClick={() =>
                      canEdit
                        ? navigate(`/problem/${encodeURIComponent(problem.id || id)}/fix`)
                        : navigate(`/review/${encodeURIComponent(problem.id || id)}`)
                    }
                  >
                    {canEdit ? 'Fix in editor' : myReview ? 'View review' : 'Review this problem'}
                    <ChevronRight size={13} strokeWidth={1.8} />
                  </button>
                </section>
              ) : !canReadFeedback ? (
                /* Blind review keeps other reviewers' notes sealed until this
                   reader files their own. Say so, rather than leaving the
                   page looking like nobody ever reviewed the problem. */
                <section className="v2-pd-rail__section v2-pd-reviews v2-pd-reviews--hidden">
                  <div className="v2-pd-rail__sectionhead">
                    <h3>Reviews</h3>
                  </div>
                  <p className="v2-pd-rail__note v2-pd-reviews__hidden-note">
                    Reviews stay hidden until you review this problem. The bank is blind by design.
                  </p>
                  <button
                    type="button"
                    className="v2-pd-rail__action"
                    onClick={() => navigate(`/review/${encodeURIComponent(displayId)}`)}
                  >
                    Review this problem
                    <ChevronRight size={13} strokeWidth={1.8} />
                  </button>
                </section>
              ) : null}

              {showApproval ? (
                <section className="v2-pd-rail__section v2-pd-approval">
                  <div className="v2-pd-rail__sectionhead">
                    <h3>Approval</h3>
                    <span>
                      {problem.approval.revisionId
                        ? problem.approval.isCurrent
                          ? 'current'
                          : 'stale'
                        : problem.approval.legacy
                          ? 'legacy'
                          : 'none'}
                    </span>
                  </div>
                  {problem.approval.revisionId ? (
                    <>
                      <p className="v2-pd-approval__line">
                        <b>v{problem.approval.version}</b> approved
                        {problem.approval.isCurrent
                          ? ''
                          : ` · v${problem.latestVersion || 'latest'} is current and unapproved`}
                      </p>
                      <span className="v2-pd-rail__review-meta">
                        {problem.approval.actor?.name || 'A reviewer'}
                        {problem.approval.decidedAt ? ` · ${formatWhen(problem.approval.decidedAt)}` : ''}
                      </span>
                      {problem.approval.rationale ? (
                        <p className="v2-pd-approval__rationale">{problem.approval.rationale}</p>
                      ) : null}
                      {problem.approval.amendedAt ? (
                        <p className="v2-pd-rail__note">Rationale amended {formatWhen(problem.approval.amendedAt)}.</p>
                      ) : null}
                    </>
                  ) : problem.approval.legacy ? (
                    <p className="v2-pd-rail__note">
                      Approved before revision tracking. Exam pinning needs a fresh review or a recorded override.
                    </p>
                  ) : (
                    <p className="v2-pd-rail__note">No revision-bound approval yet.</p>
                  )}
                  {Array.isArray(problem.usedInExams) && problem.usedInExams.length ? (
                    <div className="v2-pd-approval__uses">
                      <span className="v2-pd-prop__label">Used in</span>
                      <ul>
                        {problem.usedInExams.slice(0, 4).map((exam) => (
                          <li key={exam.id}>
                            <Link to={`/exams/${encodeURIComponent(exam.id)}`}>{exam.name}</Link>
                            {exam.pinnedVersion ? <span> · v{exam.pinnedVersion}</span> : null}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </section>
              ) : null}

            </aside>

            <section className="v2-pd-activity" ref={activityRef} aria-label="Activity">
              <div className="v2-pd-act__head">
                <h2>Activity</h2>
                {latestHash ? (
                  <span className="v2-pd-act__version" title={`Latest revision ${latestRevision.id}`}>
                    {latestHash}
                  </span>
                ) : null}
                <SubscribeButton isAuthor={isAuthor} subscribed={subscribed} onToggle={toggleSubscription} />
              </div>

              {hiddenActivityCount ? (
                <button type="button" className="v2-pd-act__older" onClick={() => setActivityExpanded(true)}>
                  Show {hiddenActivityCount} older {hiddenActivityCount === 1 ? 'event' : 'events'}
                </button>
              ) : null}

              {visibleActivity.length ? (
                <ol className="v2-pd-act__list">
                  {visibleActivity.map((event) => (
                    <ActivityRow
                      key={event.id}
                      event={event}
                      editing={editingCommentId === event.commentId}
                      editDraft={commentEditDraft}
                      onEditDraft={setCommentEditDraft}
                      onStartEdit={(target) => {
                        setEditingCommentId(target.commentId);
                        setCommentEditDraft(target.body || '');
                        setConfirmDeleteId(null);
                        setCommentActionError('');
                      }}
                      onCancelEdit={() => {
                        setEditingCommentId(null);
                        setCommentEditDraft('');
                      }}
                      onSaveEdit={saveCommentEdit}
                      editBusy={commentEditBusy}
                      confirmingDelete={confirmDeleteId === event.commentId}
                      onAskDelete={(target) => {
                        setConfirmDeleteId(target.commentId);
                        setEditingCommentId(null);
                        setCommentActionError('');
                      }}
                      onCancelDelete={() => setConfirmDeleteId(null)}
                      onConfirmDelete={deleteComment}
                      deleteBusy={commentDeleteBusy}
                    />
                  ))}
                </ol>
              ) : (
                <p className="v2-pd-act__empty">No activity yet.</p>
              )}

              {revisionState === 'error' ? (
                <p className="v2-pd-act__notice">Revision history could not load.</p>
              ) : null}

              {commentsState === 'error' ? (
                <p className="v2-pd-act__notice">Comments could not load right now.</p>
              ) : null}

              {commentActionError ? (
                <p className="v2-pd-act__notice v2-pd-act__notice--bad" role="alert">{commentActionError}</p>
              ) : null}

              <form className="v2-pd-composer ui-composer" onSubmit={submitComment}>
                <label htmlFor="prose-problem-comment" className="v2-pd-sr">
                  Leave a comment
                </label>
                <textarea
                  id="prose-problem-comment"
                  className="ui-composer__input"
                  ref={commentRef}
                  value={commentDraft}
                  placeholder="Leave a comment…"
                  rows={2}
                  onChange={(event) => {
                    setCommentDraft(event.target.value);
                    if (commentError) setCommentError('');
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) submitComment(event);
                  }}
                />
                <div className="v2-pd-composer__foot ui-composer__foot">
                  {commentError ? <span className="v2-pd-composer__error" role="alert">{commentError}</span> : null}
                  <button
                    type="submit"
                    className="v2-pd-send ui-composer__send"
                    disabled={!commentDraft.trim() || commentBusy}
                    aria-label="Send comment"
                    title="Send comment"
                  >
                    <Send size={13} strokeWidth={1.9} />
                  </button>
                </div>
              </form>
            </section>
          </div>
        </div>
      </div>

      {historyOpen ? (
        <div
          className="v2-pd-history"
          role="presentation"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setHistoryOpen(false);
          }}
        >
          <div
            className="v2-pd-history__panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="v2-pd-history-title"
          >
            <div className="v2-pd-history__head">
              <div>
                <h2 id="v2-pd-history-title">Version history</h2>
                <p>
                  {revisionState === 'loading'
                    ? 'Loading saved versions…'
                    : revisionState === 'error'
                      ? 'Saved versions could not load.'
                      : `${revisions.length} saved ${revisions.length === 1 ? 'version' : 'versions'}`}
                </p>
              </div>
              <button
                type="button"
                className="v2-pd-history__close"
                onClick={() => setHistoryOpen(false)}
                aria-label="Close version history"
                autoFocus
              >
                <X size={14} strokeWidth={1.8} />
              </button>
            </div>
            <div className="v2-pd-history__body">
              <div className="v2-pd-history__versions" aria-label="Saved versions">
                {revisionState === 'loading' ? (
                  <p className="v2-pd-history__note">Loading…</p>
                ) : revisionState === 'error' ? (
                  <p className="v2-pd-history__note">Version history could not load right now.</p>
                ) : revisions.length ? (
                  historyRevisions.map((revision) => {
                    const fields = revisionFields(revision.changes);
                    const stageTo =
                      revision.changes?.stage && typeof revision.changes.stage === 'object'
                        ? revision.changes.stage.to
                        : null;
                    const summary = stageTo
                      ? `moved to ${toUiStage(stageTo)}`
                      : fields.length
                        ? `changed ${fields.map(fieldLabel).join(', ')}`
                        : 'saved a new version';
                    const current = latestRevision?.id === revision.id;
                    const selected =
                      Number(selectedVersion) === Number(revision.version);
                    return (
                      <button
                        key={revision.id}
                        type="button"
                        className={`v2-pd-history__item${selected ? ' is-selected' : ''}`}
                        aria-pressed={selected}
                        onClick={() => selectVersion(Number(revision.version))}
                      >
                        <span className="v2-pd-history__hash" title={revision.id}>
                          {shortRevisionHash(revision)}
                        </span>
                        <span className="v2-pd-history__copy">
                          <span className="v2-pd-history__summary">
                            <b>{personName(revision.user)}</b> {summary}
                            {revision.changes?._meta?.scoutAssisted === true ? (
                              <span className="v2-pd-history__scout">Scout helped</span>
                            ) : null}
                            {current ? (
                              <span className="v2-pd-history__current">current</span>
                            ) : null}
                          </span>
                          <span>{formatFull(revision.createdAt)}</span>
                        </span>
                      </button>
                    );
                  })
                ) : (
                  <p className="v2-pd-history__note">No saved versions yet.</p>
                )}
              </div>

              <div className="v2-pd-history__diffpane">
                {selectedRevision ? (
                  <>
                    <div className="v2-pd-diff__head">
                      <div>
                        <b>Version {selectedRevision.version}</b>
                        {selectedRevision.changes?._meta?.kind === 'created' ? (
                          <span className="v2-pd-history__initial">initial</span>
                        ) : null}
                        {selectedRevision.changes?._meta?.scoutAssisted === true ? (
                          <span className="v2-pd-history__scout">Scout helped</span>
                        ) : null}
                        {selectedIsCurrent ? (
                          <span className="v2-pd-history__current">current</span>
                        ) : null}
                        <span>
                          {personName(selectedRevision.user)} ·{' '}
                          {formatFull(selectedRevision.createdAt)}
                        </span>
                      </div>
                      <div className="v2-pd-diff__tools">
                        <label className="v2-pd-diff__toggle">
                          <input
                            type="checkbox"
                            checked={diffHighlight}
                            onChange={(event) => setDiffHighlight(event.target.checked)}
                          />
                          Highlight changes
                        </label>
                        {!selectedIsCurrent ? (
                          <button
                            type="button"
                            className={`v2-pd-diff__restore${restoreConfirm ? ' is-confirm' : ''}`}
                            disabled={restoreState === 'busy' || diffState === 'loading'}
                            onClick={() => restoreVersion(Number(selectedRevision.version))}
                          >
                            {restoreState === 'busy'
                              ? 'Restoring…'
                              : restoreConfirm
                                ? 'Confirm restore'
                                : 'Restore this version'}
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {restoreConfirm && !selectedIsCurrent ? (
                      <p className="v2-pd-diff__hint">
                        Restoring writes this content as a new version. Nothing is deleted;
                        the old versions stay here.
                      </p>
                    ) : null}
                    {restoreError ? (
                      <p className="v2-pd-diff__error" role="alert">
                        {restoreError}
                      </p>
                    ) : null}

                    {diffState === 'loading' ? (
                      <p className="v2-pd-history__note">Loading changes…</p>
                    ) : diffState === 'error' ? (
                      <p className="v2-pd-history__note">
                        {diffError || 'Could not compare this version.'}
                      </p>
                    ) : diff ? (
                      <>
                        {diff.partial ? (
                          <p className="v2-pd-diff__hint">
                            This version predates full snapshots; the comparison may be
                            partial.
                          </p>
                        ) : null}
                        {Array.isArray(diff.fields) && diff.fields.length ? (
                          diff.fields.map((entry) => (
                            <DiffField
                              key={entry.field}
                              entry={entry}
                              highlight={diffHighlight}
                            />
                          ))
                        ) : (
                          <p className="v2-pd-history__note">
                            No content changes in this version.
                          </p>
                        )}
                        {Array.isArray(diff.redacted) && diff.redacted.length ? (
                          <p className="v2-pd-diff__hint">
                            The answer and solution stay hidden until you review this
                            problem.
                          </p>
                        ) : null}
                      </>
                    ) : null}
                  </>
                ) : (
                  <p className="v2-pd-history__note">
                    Select a version to see what changed.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <Dialog
        open={eloAppealOpen}
        onClose={closeEloAppeal}
        title="Appeal Elo"
        footer={
          eloAppealProposal ? (
            <>
              <button
                type="button"
                className="btn secondary"
                onClick={() => decideEloAppeal('reject')}
                disabled={eloAppealBusy}
              >
                Reject appeal
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={() => decideEloAppeal('approve')}
                disabled={eloAppealBusy}
              >
                {eloAppealBusy ? 'Applying…' : 'Approve and apply'}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn secondary"
                onClick={closeEloAppeal}
                disabled={eloAppealBusy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={() => submitEloAppeal()}
                disabled={eloAppealBusy || eloAppealReason.trim().length < 100}
              >
                {eloAppealBusy ? 'Generating…' : 'Generate proposal'}
              </button>
            </>
          )
        }
      >
        {eloAppealProposal ? (
          <div className="v2-pd-elo-form">
            <p>
              The model read <b>{displayId}</b> and proposed a new rating. Nothing is
              saved until you approve it.
            </p>
            <div className="v2-pd-elo-proposal" aria-label="Generated Elo proposal">
              <div className="v2-pd-elo-proposal__row">
                <span>Current Elo</span>
                <b>{Number.isFinite(elo) ? Math.round(elo).toLocaleString() : '—'}</b>
              </div>
              <div className="v2-pd-elo-proposal__row v2-pd-elo-proposal__row--new">
                <span>Proposed Elo</span>
                <b>{Math.round(Number(eloAppealProposal.proposedElo)).toLocaleString()}</b>
              </div>
              <div className="v2-pd-elo-proposal__row">
                <span>Model confidence</span>
                <b>{proposalConfidenceLabel}</b>
              </div>
            </div>
            <p className="v2-pd-elo-form__direction">
              You asked for: <b>{
                eloAppealDirection === 'higher'
                  ? 'a higher rating'
                  : eloAppealDirection === 'lower'
                    ? 'a lower rating'
                    : 'an independent check'
              }</b>
            </p>
            <p className="v2-pd-elo-explanation">{eloAppealProposal.explanation}</p>
            <p className="v2-pd-elo-form__hint">
              Approving saves this number at {proposalConfidenceLabel} confidence; reviews
              can still move it. Rejecting leaves the current rating untouched.
            </p>
            {eloAppealError ? (
              <p className="v2-pd-elo-form__error" role="alert">{eloAppealError}</p>
            ) : null}
          </div>
        ) : (
          <form id="problem-elo-form" className="v2-pd-elo-form" onSubmit={submitEloAppeal}>
            <p>
              Contest the Elo for <b>{displayId}</b>. A model reads the statement,
              solution and review evidence, then proposes a new rating and a one-line
              reason. Nothing changes until you approve the proposal.
            </p>
            <fieldset className="v2-pd-elo-form__choices">
              <legend>What should change?</legend>
              {[
                { id: 'higher', label: 'Should be higher' },
                { id: 'lower', label: 'Should be lower' },
                { id: 'unsure', label: 'Unsure' },
              ].map((option) => (
                <label key={option.id} className="v2-pd-elo-form__choice">
                  <input
                    type="radio"
                    name="elo-appeal-direction"
                    value={option.id}
                    checked={eloAppealDirection === option.id}
                    onChange={() => {
                      setEloAppealDirection(option.id);
                      if (eloAppealError) setEloAppealError('');
                    }}
                  />
                  <span>{option.label}</span>
                </label>
              ))}
            </fieldset>
            <label className="v2-pd-elo-form__reason">
              <span>Why should it change?</span>
              <textarea
                rows="5"
                minLength="100"
                maxLength="2000"
                required
                value={eloAppealReason}
                onChange={(event) => {
                  setEloAppealReason(event.target.value);
                  if (eloAppealError) setEloAppealError('');
                }}
                aria-describedby="problem-elo-reason-help"
                placeholder="Name the evidence: where the rating sits against the statement, solution, and reviews, and what looks wrong about it."
              />
            </label>
            <p id="problem-elo-reason-help" className="v2-pd-elo-form__hint">
              {eloAppealReason.trim().length} / 100 characters minimum. The limit keeps
              appeals deliberate; you can generate five proposals per problem a day.
            </p>
            {eloAppealError ? (
              <p className="v2-pd-elo-form__error" role="alert">{eloAppealError}</p>
            ) : null}
          </form>
        )}
      </Dialog>
    </>
  );
}
