import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, CheckCircle2, History, MessageSquare } from 'lucide-react';
import api from '../../utils/api.js';
import { useAuth } from '../../utils/AuthContext.jsx';
import KatexRenderer from '../../components/KatexRenderer.jsx';
import { stripStatementMedia } from '../../lib/latexPreview.js';
import { Dialog } from '../ui/Dialog.jsx';
import UserLink from './UserLink.jsx';
import TagPill from './TagPill.jsx';
import ProblemHistory from './ProblemHistory.jsx';
import ProblemPeekActivity from './ProblemPeekActivity.jsx';
import './ProblemPeek.css';

function displayAuthor(author) {
  if (!author) return '';
  if (typeof author === 'string') return author;
  return (
    author.name ||
    [author.firstName, author.lastName].filter(Boolean).join(' ') ||
    author.initials ||
    ''
  );
}

/* The review endpoint also carries the reviewer's answer and worked solution.
   The preview has no use for either, so keep only the fields the discussion
   layer prints. */
function reviewAuthorId(row) {
  return row?.userId || row?.user?.id || row?.reviewer?.id || '';
}

function reviewSummary(row) {
  if (!row) return row;
  const reviewer = row.user || row.reviewer || null;
  return {
    id: row.id,
    userId: reviewAuthorId(row),
    user: reviewer
      ? {
          id: reviewer.id,
          name: reviewer.name,
          firstName: reviewer.firstName,
          lastName: reviewer.lastName,
          initials: reviewer.initials,
        }
      : null,
    feedback: row.feedback,
    comment: row.comment,
    ratings: row.ratings,
    resolved: row.resolved,
    isEndorsement: row.isEndorsement,
    resolutionStatus: row.resolutionStatus,
    authorReply: row.authorReply,
    createdAt: row.createdAt,
    editedAt: row.editedAt,
  };
}

/**
 * The click-to-preview sheet shared by Inventory and Archive.
 *
 * It shows the statement and its metadata only — never the answer or the
 * solution — and offers the ways forward: open the full problem, or start a
 * review of it unless the problem is the viewer's own.
 */
/* The preview itself, without the dialog shell: the exam builder's picker
   embeds this so a problem reads the same everywhere it is previewed. */
export function ProblemPeekBody({ problem }) {
  if (!problem) return null;
  /* The sheet is a text glance, not the problem page. A diagram or embedded
     image in the source must not turn it into a figure viewer. */
  const statement = stripStatementMedia(problem.latex || '');
  const title = stripStatementMedia(problem.title || '');
  const tags = Array.isArray(problem.tags) && problem.tags.length
    ? problem.tags
    : Array.isArray(problem.topics)
      ? problem.topics
      : [];
  const author = displayAuthor(problem.author);
  const authorId = problem.authorId || problem.author?.id || null;
  const rating = Number(problem.ratingValue ?? problem.rating ?? problem.eloRating);
  const difficulty = Number(problem.difficulty);
  const stage = problem._displayStatus || problem.stage || '';

  return (
    <>
      <div className="v2-peek__meta">
        {stage ? <span>{stage}</span> : null}
        {Number.isFinite(rating) ? <span>{rating.toLocaleString('en-US')} Elo</span> : null}
        {Number.isFinite(difficulty) && difficulty ? <span>{difficulty}/10</span> : null}
        {author ? <UserLink userId={authorId} name={author} /> : null}
      </div>
      {tags.length ? (
        <div className="v2-peek__tags">
          {tags.map((tag) => (
            <TagPill key={tag} tag={tag} />
          ))}
        </div>
      ) : null}
      <div className="v2-peek__statement">
        {statement ? (
          <KatexRenderer latex={statement} block />
        ) : (
          <p>{title || 'No statement saved for this problem.'}</p>
        )}
      </div>
    </>
  );
}

export function ProblemPeek({ problem, onClose, action = null }) {
  const navigate = useNavigate();
  const { user } = useAuth() || {};
  // Keep the sheet and the page on the same locator. The row opened this
  // preview by its display code, and that code is what the detail read just
  // resolved; switching to the internal record id here made "Go to problem"
  // take a different lookup path from the preview.
  const target = problem?.displayId || problem?.problemId || problem?.id || null;
  // Review routing predates the display codes and matches the record id.
  const reviewTarget = problem?.problemId || problem?.id || target;
  const authorId = problem?.authorId || problem?.author?.id || null;
  // Reviewing your own problem is not a review; the sheet keeps the way into
  // the problem itself and offers no reviewer or testsolve action to its author.
  const isOwn = Boolean(authorId && user?.id && String(authorId) === String(user.id));
  // Archived problems are out of circulation: the sheet keeps History and the
  // way through to the page, but offers no reviewer action.
  const archived =
    String(problem?._displayStatus || problem?.stage || problem?.status || '').toLowerCase() === 'archived';
  // The sheet opens before the request resolves; this is the placeholder.
  const loading = Boolean(problem?.loading);

  const [reviewed, setReviewed] = useState(false);
  const [view, setView] = useState('problem');
  // The inventory row is only a list record, while the global peek receives
  // the full detail. Keep whichever review rows we already have and otherwise
  // load them here, so both entry points can show the same discussion.
  const [feedbacks, setFeedbacks] = useState([]);
  const [reviewsState, setReviewsState] = useState('idle');

  useEffect(() => {
    if (loading || !target) {
      setReviewed(false);
      setFeedbacks([]);
      setReviewsState('idle');
      return undefined;
    }
    const payloadFeedbacks = Array.isArray(problem?.feedbacks) ? problem.feedbacks : null;
    if (payloadFeedbacks && (isOwn || payloadFeedbacks.length)) {
      const safeFeedbacks = payloadFeedbacks.map(reviewSummary);
      setFeedbacks(safeFeedbacks);
      setReviewsState('ready');
      setReviewed(
        Boolean(
          user?.id &&
            safeFeedbacks.some(
              (row) => String(reviewAuthorId(row)) === String(user.id)
            )
        )
      );
      return undefined;
    }
    if (payloadFeedbacks && problem?._canSeeSolution === false && !isOwn) {
      setFeedbacks([]);
      setReviewsState('hidden');
      setReviewed(false);
      return undefined;
    }
    if (!user?.id) {
      setFeedbacks([]);
      setReviewsState('hidden');
      setReviewed(false);
      return undefined;
    }
    let cancelled = false;
    setFeedbacks([]);
    setReviewsState('loading');
    setReviewed(false);
    api
      .get(`/feedback/problem/${encodeURIComponent(reviewTarget)}`)
      .then(({ data }) => {
        if (cancelled) return;
        const rows = (Array.isArray(data) ? data : []).map(reviewSummary);
        setFeedbacks(rows);
        setReviewsState('ready');
        setReviewed(
          rows.some(
            (row) => String(reviewAuthorId(row)) === String(user.id)
          )
        );
      })
      .catch((error) => {
        if (cancelled) return;
        setFeedbacks([]);
        setReviewsState(error?.response?.status === 403 ? 'hidden' : 'error');
        setReviewed(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loading, target, reviewTarget, user?.id, problem?._reviewedByMe, problem?.feedbacks, problem?._canSeeSolution, isOwn]);

  if (!problem) return null;

  const code = problem.displayId || problem.code || problem.id || 'Problem';

  const open = (to) => {
    onClose?.();
    navigate(to);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={loading ? 'Loading problem…' : code}
      className="v2-peek"
      closeButton
      closeLabel="Close problem preview"
      initialFocus="panel"
      footer={
        <>
          {loading ? null : view === 'history' ? (
            <button
              type="button"
              className="btn secondary"
              onClick={() => setView('problem')}
            >
              Back to problem
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn secondary"
                aria-label="Version history"
                onClick={() => setView('history')}
              >
                <History size={14} strokeWidth={1.7} aria-hidden="true" />
                History
              </button>
              {action ? (
                <button
                  type="button"
                  className="btn primary"
                  disabled={action.disabled}
                  onClick={action.onClick}
                >
                  {action.icon || null}
                  {action.label}
                </button>
              ) : !archived && (reviewed || !isOwn) ? (
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => open(`/review/${encodeURIComponent(reviewTarget)}`)}
                  aria-label={reviewed ? 'View your review — open it to make changes' : 'Review problem'}
                  title={reviewed ? 'View your review' : 'Review problem'}
                >
                  {reviewed ? (
                    <CheckCircle2 size={14} strokeWidth={1.7} aria-hidden="true" />
                  ) : (
                    <MessageSquare size={14} strokeWidth={1.7} aria-hidden="true" />
                  )}
                  {reviewed ? 'View review' : 'Review problem'}
                </button>
              ) : null}
            </>
          )}
          <button
            type="button"
            className={`btn ${action ? 'secondary' : 'primary'}`}
            disabled={loading || !target}
            onClick={() => open(`/problem/${encodeURIComponent(target)}`)}
          >
            Go to problem
            <ArrowRight size={14} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </>
      }
    >
      {loading ? (
        <p className="v2-peek__loading" role="status">
          Loading problem…
        </p>
      ) : view === 'history' ? (
        <ProblemHistory problem={problem} />
      ) : (
        <>
          <ProblemPeekBody problem={problem} />
          <ProblemPeekActivity
            problem={problem}
            feedbacks={feedbacks}
            reviewsState={reviewsState}
            onOpenHistory={() => setView('history')}
          />
        </>
      )}
      {!loading && problem.reason && problem.reason !== '—' ? (
        <p className="v2-peek__note">Archived: {problem.reason}</p>
      ) : null}
    </Dialog>
  );
}

const PeekContext = createContext(null);

export function useProblemPeek() {
  return useContext(PeekContext) || { open: () => {} };
}

/**
 * Clicking any internal link to /problem/:id opens the peek instead of leaving
 * the page; "Go to problem" in the sheet is the way through. Modified clicks,
 * downloads, new-tab links and anything inside [data-no-peek] navigate as usual.
 */
export function ProblemPeekProvider({ children }) {
  const navigate = useNavigate();
  const [peek, setPeek] = useState(null);
  // A new open remounts the sheet, so its internal view (problem or history)
  // always starts clean without an effect that could race the first click.
  const [peekKey, setPeekKey] = useState(0);
  // The sheet opens on the click, not on the response: waiting for the
  // problem before painting anything made a preview feel slower than a page
  // load. A ticket stops a late response from reopening a closed sheet, and
  // a cache plus in-flight map keeps a repeat click or a double click to one
  // request.
  const ticketRef = useRef(0);
  const cacheRef = useRef(new Map());
  const inFlightRef = useRef(new Map());

  const close = useCallback(() => {
    ticketRef.current += 1;
    setPeek(null);
  }, []);

  const open = useCallback(
    async (token) => {
      const id = decodeURIComponent(String(token || ''));
      if (!id) return;
      const ticket = ++ticketRef.current;
      setPeekKey((key) => key + 1);
      const cached = cacheRef.current.get(id);
      if (cached) setPeek(cached);
      else setPeek({ id, loading: true });

      let request = inFlightRef.current.get(id);
      if (!request) {
        request = api.get(`/problems/${encodeURIComponent(id)}`).then(
          (res) => {
            inFlightRef.current.delete(id);
            return res;
          },
          (error) => {
            inFlightRef.current.delete(id);
            throw error;
          }
        );
        inFlightRef.current.set(id, request);
      }

      try {
        const res = await request;
        const data = res?.data;
        if (ticketRef.current !== ticket) return;
        if (!data || Array.isArray(data)) {
          setPeek(null);
          navigate(`/problem/${encodeURIComponent(id)}`);
          return;
        }
        if (cacheRef.current.size >= 24) cacheRef.current.clear();
        cacheRef.current.set(id, data);
        setPeek(data);
      } catch {
        if (ticketRef.current !== ticket) return;
        if (cached) return;
        setPeek(null);
        navigate(`/problem/${encodeURIComponent(id)}`);
      }
    },
    [navigate]
  );

  useEffect(() => {
    const onClick = (event) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target?.closest?.('a[href], [data-problem-preview]');
      if (!target) return;
      if (target.closest('[data-no-peek]')) return;
      const previewToken = target.getAttribute?.('data-problem-preview');
      if (previewToken) {
        event.preventDefault();
        event.stopPropagation();
        open(previewToken);
        return;
      }
      if (target.target === '_blank' || target.hasAttribute('download')) return;
      let url;
      try {
        url = new URL(target.getAttribute('href'), window.location.origin);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      const match = url.pathname.match(/^\/problems?\/([^/]+)\/?$/);
      if (!match) return;
      event.preventDefault();
      event.stopPropagation();
      open(match[1]);
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [open]);

  const value = useMemo(() => ({ open }), [open]);

  return (
    <PeekContext.Provider value={value}>
      {children}
      <ProblemPeek key={peekKey} problem={peek} onClose={close} />
    </PeekContext.Provider>
  );
}

export default ProblemPeek;
