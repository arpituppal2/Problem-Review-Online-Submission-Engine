import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ChevronDown, Star } from 'lucide-react';
import api from '../../utils/api.js';
import { personName as formatPersonName } from '../../utils/personName.js';
import { useScoutEnabled } from '../../utils/scout.js';
import { setScoutLiveDraft } from '../scout/liveDraft.js';
import Header from '../shell/Header.jsx';
import LatexEditor from '../../components/latex/LatexEditor.jsx';
import KatexRenderer from '../../components/KatexRenderer.jsx';
import { TagInput } from '../components/PropertyBar.jsx';
import ProblemStateHeader from '../components/ProblemStateHeader.jsx';
import { reviewCommentText } from '../lib/reviewText.js';
import { fixCommitPayload } from '../lib/fixCommit.js';
import { Dialog } from '../ui/Dialog.jsx';
import { SkeletonDesk, useDelayedLoading } from '../ui/Skeleton.jsx';
import { toUiStage } from '../domain/stages.js';
import { parseProblemParts } from '../../utils/problemParts.js';
import {
  BOX_HEIGHT_DEFAULT,
  BOX_HEIGHT_KEY,
  BOX_HEIGHT_MAX,
  BOX_HEIGHT_MIN,
  clampBoxHeight,
  clampSplit,
  SPLIT_MAX,
  SPLIT_MIN,
} from '../lib/editorLayout.js';
import './Fix.css';

const SPLIT_DEFAULT = 50;

function personName(u) {
  if (!u) return 'Teammate';
  const n = [u.firstName, u.lastName].filter(Boolean).join(' ').trim();
  return n || u.initials || 'Teammate';
}

function formatWhen(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

function reviewerLabel(feedback) {
  return formatPersonName(feedback?.user || feedback?.reviewer);
}

function reviewerMeta(feedback) {
  return [reviewerLabel(feedback), formatWhen(feedback?.createdAt)].filter(Boolean).join(' · ');
}

function reviewTag(feedback) {
  if (feedback?.isEndorsement) return { label: 'Endorsed', tone: 'endorsed' };
  if (
    feedback?.resolved ||
    ['resolved', 'fixed'].includes(String(feedback?.resolutionStatus || '').toLowerCase())
  ) return { label: 'Resolved', tone: 'resolved' };
  return { label: 'Open', tone: 'open' };
}

function CommentRow({ comment, reply = false }) {
  return (
    <article className={`v2-fix-comment${reply ? ' v2-fix-comment--reply' : ''}`}>
      <div className="v2-fix-comment__head">
        <b>{personName(comment.user)}</b>
        <span>{formatWhen(comment.createdAt)}</span>
      </div>
      <p>{comment.deleted ? 'This comment was deleted.' : comment.body}</p>
      {Array.isArray(comment.replies) && comment.replies.length ? (
        <div className="v2-fix-comment__replies">
          {comment.replies.map((child) => (
            <CommentRow key={child.id} comment={child} reply />
          ))}
        </div>
      ) : null}
    </article>
  );
}

export default function Fix() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const scoutEnabled = useScoutEnabled();
  const scoutThread = scoutEnabled && searchParams.get('scout') === 'fix-thread';
  const [suggestionApplied, setSuggestionApplied] = useState(false);
  const [scoutUndo, setScoutUndo] = useState(null);
  const [scoutAssisted, setScoutAssisted] = useState(false);
  const [problem, setProblem] = useState(null);
  const [feedbacks, setFeedbacks] = useState([]);
  const [loading, setLoading] = useState(true);
  const showSkeleton = useDelayedLoading(loading);
  const [error, setError] = useState('');
  const [mobileView, setMobileView] = useState('write');
  const [statement, setStatement] = useState('');
  const [solution, setSolution] = useState('');
  const [boxHeights, setBoxHeights] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(BOX_HEIGHT_KEY) || 'null');
      if (saved && typeof saved === 'object') {
        return {
          problem: clampBoxHeight(saved.problem),
          solution: clampBoxHeight(saved.solution),
        };
      }
    } catch {
      /* preference is best-effort */
    }
    return { problem: BOX_HEIGHT_DEFAULT, solution: BOX_HEIGHT_DEFAULT };
  });

  useEffect(() => {
    try {
      localStorage.setItem(BOX_HEIGHT_KEY, JSON.stringify(boxHeights));
    } catch {
      /* preference is best-effort */
    }
  }, [boxHeights]);

  const [answer, setAnswer] = useState('');
  const [, setAnswerParts] = useState([]);
  const [difficulty, setDifficulty] = useState(5);
  const [tags, setTags] = useState('');
  const [attemptStats, setAttemptStats] = useState(null);
  const [showPrevious, setShowPrevious] = useState(() => new Set());
  const [expandedReviews, setExpandedReviews] = useState(() => new Set());
  const [fbTab, setFbTab] = useState('feedback');
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [comments, setComments] = useState([]);
  const [commentsState, setCommentsState] = useState('idle');
  const [commentDraft, setCommentDraft] = useState('');
  const [commentSaving, setCommentSaving] = useState(false);
  const [commentError, setCommentError] = useState('');
  const [resolvedLocal, setResolvedLocal] = useState(() => new Set());
  const [commitOpen, setCommitOpen] = useState(false);
  const [commitMsg, setCommitMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null);
  const [split, setSplit] = useState(() => {
    try {
      return clampSplit(localStorage.getItem('prose:write_split'));
    } catch {
      return SPLIT_DEFAULT;
    }
  });
  const [splitResizing, setSplitResizing] = useState(false);
  const splitHostRef = useRef(null);
  const splitElRef = useRef(null);
  const loadedRef = useRef(null);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 600px)');
    const resetMobileView = () => {
      if (media.matches) setMobileView('write');
    };
    resetMobileView();
    media.addEventListener('change', resetMobileView);
    return () => media.removeEventListener('change', resetMobileView);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('prose:write_split', String(Math.round(split)));
    } catch {
      /* preference is best-effort */
    }
  }, [split]);

  useEffect(() => {
    if (!id) return undefined;
    const requestedId = String(id);
    const loaded = loadedRef.current;
    if (
      loaded &&
      (loaded.requestId === requestedId ||
        loaded.problemId === requestedId ||
        loaded.displayId === requestedId)
    ) {
      return undefined;
    }
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError('');
      setResolvedLocal(new Set());
      setExpandedReviews(new Set());
      setFeedbackOpen(false);
      setCommitOpen(false);
      setCommitMsg('');
      setComments([]);
      setCommentsState('idle');
      setCommentDraft('');
      setCommentError('');
      setCommentSaving(false);
      setSuggestionApplied(false);
      setScoutUndo(null);
      setScoutAssisted(false);
      try {
        const res = await api.get(`/problems/${encodeURIComponent(id)}`);
        if (cancelled) return;
        let p = res.data;
        // The default problem read is split-reveal for every role. The editor
        // explicitly asks for each readable field in its own request so the
        // detail read never carries both fields and the editor can still edit
        // the key when the caller is allowed to read it.
        if (p?.solutionHidden && p?._canReadKey) {
          try {
            const problemId = encodeURIComponent(p.id || id);
            const [answerRes, solutionRes] = await Promise.all([
              api.get(`/problems/${problemId}`, { params: { reveal: 1, field: 'answer' } }),
              api.get(`/problems/${problemId}`, { params: { reveal: 1, field: 'solution' } }),
            ]);
            if (cancelled) return;
            p = {
              ...p,
              answer: answerRes.data?.answer ?? '',
              solution: solutionRes.data?.solution ?? '',
              solutionHidden: false,
              _canSeeSolution: true,
            };
          } catch {
            // If a reveal fails the editor keeps the hidden-key guard.
          }
        }
        if (cancelled) return;
        loadedRef.current = {
          requestId: requestedId,
          problemId: String(p.id || ''),
          displayId: String(p.displayId || ''),
        };
        setProblem(p);
        setStatement(p.latex || p.text || '');
        setSolution(p.solution || '');
        setAnswer(p.answer || '');
        const parsedParts = parseProblemParts(p);
        setAnswerParts(
          parsedParts
            ? parsedParts.parts.map((part) => ({ label: part.label, answer: part.answer }))
            : []
        );
        setDifficulty(Number(p.difficulty) || 5);
        const topics = Array.isArray(p.topics) ? p.topics : [];
        setTags(topics.join(', '));

        let fbs = Array.isArray(p.feedbacks) ? p.feedbacks : [];
        if (!fbs.length && p.id) {
          try {
            const fbRes = await api.get(`/feedback/problem/${encodeURIComponent(p.id)}`);
            fbs = Array.isArray(fbRes.data) ? fbRes.data : [];
          } catch {
            fbs = [];
          }
        }
        const resolvedParam = searchParams.get('resolved') === '1';
        if (resolvedParam && fbs.length) {
          fbs = fbs.map((f, i) => (i === 0 ? { ...f, resolved: true } : f));
        }
        if (!cancelled) {
          setFeedbacks(fbs);
          // Open notes are the working set; resolved notes and endorsements
          // arrive folded so the rail reads as the few things left to do.
          setExpandedReviews(
            new Set(
              fbs
                .filter((feedback) => !feedback.resolved && !feedback.isEndorsement)
                .map((feedback) => feedback.id)
            )
          );
        }
      } catch (err) {
        if (!cancelled) {
          loadedRef.current = null;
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
  }, [id, searchParams]);

  const displayId = problem?.displayId || id;
  // Blind review withholds the answer and solution from an editor who has not
  // reviewed this problem. Their textareas render empty; sending those empty
  // strings back would erase the real key, so they stay out of the save.
  const keyHidden = Boolean(problem?.solutionHidden);
  // The sheet lists every review still open on the server. Which ones this
  // commit will resolve is a separate set: a checkbox must stay on screen
  // after it is ticked, or the list deletes itself as you fill it in.
  const openReviews = useMemo(
    () => feedbacks.filter((f) => !f.isEndorsement && !f.resolved),
    [feedbacks]
  );
  const checkedReviews = useMemo(
    () => openReviews.filter((f) => resolvedLocal.has(f.id)),
    [openReviews, resolvedLocal]
  );
  const orderedFeedbacks = useMemo(() => {
    const rank = (feedback) =>
      feedback.isEndorsement ? 2 : feedback.resolved ? 1 : 0;
    return [...feedbacks].sort((a, b) => rank(a) - rank(b));
  }, [feedbacks]);
  const commentCount = useMemo(
    () =>
      comments.reduce(
        (total, comment) => total + 1 + (Array.isArray(comment.replies) ? comment.replies.length : 0),
        0
      ),
    [comments]
  );
  const resultingStage =
    openReviews.length === 0 || openReviews.every((review) => resolvedLocal.has(review.id))
      ? 'Resolved'
      : toUiStage(problem?._displayStatus || problem?.stage);
  const tagList = useMemo(
    () => tags.split(/[,\n]/).map((tag) => tag.trim()).filter(Boolean),
    [tags]
  );
  const setTagList = (next) => setTags(next.join(', '));

  // Publish the unsaved editor buffer while the edit screen is open, so Scout
  // sees the current problem and can offer a diff without changing anything.
  useEffect(() => {
    if (!problem?.id) {
      setScoutLiveDraft(null);
      return undefined;
    }
    const timer = window.setTimeout(() => setScoutLiveDraft({
      latex: statement,
      solution: keyHidden ? '' : solution,
      answer: keyHidden ? '' : answer,
      difficulty,
      tags: tagList,
      page: `/problem/${encodeURIComponent(problem.id)}/fix`,
      problemId: problem.id,
      solutionHidden: keyHidden,
    }), 250);
    return () => window.clearTimeout(timer);
  }, [problem?.id, statement, solution, answer, difficulty, tagList, keyHidden]);

  useEffect(() => () => setScoutLiveDraft(null), []);

  // Aggregated test-solve behaviour: an author needs to see that six reviewers
  // typed 41.6, not six separate rows blaming themselves.
  useEffect(() => {
    if (!problem?.id) return undefined;
    let cancelled = false;
    api
      .get(`/feedback/problem/${encodeURIComponent(problem.id)}/attempt-stats`)
      .then(({ data }) => {
        if (!cancelled && data && typeof data.attempts === 'number') setAttemptStats(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [problem?.id]);

  useEffect(() => {
    if (!problem?.id) return undefined;
    let cancelled = false;
    setCommentsState('loading');
    setCommentError('');
    api
      .get(`/problems/${encodeURIComponent(problem.id)}/comments`)
      .then(({ data }) => {
        if (cancelled) return;
        setComments(Array.isArray(data) ? data : []);
        setCommentsState('ready');
      })
      .catch((err) => {
        if (cancelled) return;
        setComments([]);
        setCommentsState('error');
        setCommentError(err.response?.data?.error?.message || 'Couldn’t load comments.');
      });
    return () => {
      cancelled = true;
    };
  }, [problem?.id]);

  const fixLine = 'a + 2b &= 14';
  const fixLineNext = 'a + 2b &= 13';
  const fixValue = '$2a = 17$, so $a = 8.5$ and $b = 2.75$.';
  const fixValueNext = '$2a = 18$, so $a = 9$ and $b = 2$.';
  const suggestedSolution = useMemo(
    () => String(solution).split(fixLine).join(fixLineNext).split(fixValue).join(fixValueNext),
    [solution]
  );
  const startBoxResize = (event, field) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = boxHeights[field];
    const previousCursor = document.body.style.cursor;
    const previousSelect = document.body.style.userSelect;
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
    const onMove = (moveEvent) => {
      const next = clampBoxHeight(startHeight + moveEvent.clientY - startY);
      setBoxHeights((current) => (current[field] === next ? current : { ...current, [field]: next }));
    };
    const stop = () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousSelect;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  const nudgeBoxHeight = (event, field) => {
    const step = event.shiftKey ? 40 : 16;
    const set = (next) =>
      setBoxHeights((current) => ({ ...current, [field]: clampBoxHeight(next(current[field])) }));
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      set((height) => height - step);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      set((height) => height + step);
    } else if (event.key === 'Home') {
      event.preventDefault();
      set(() => BOX_HEIGHT_DEFAULT);
    }
  };

  const solutionDiff = useMemo(() => {
    const rows = [];
    String(solution).split('\n').forEach((text, index) => {
      const n = index + 1;
      if (text.includes(fixLine)) {
        rows.push({ n, text, kind: 'del' }, { n, text: text.split(fixLine).join(fixLineNext), kind: 'add' });
      } else if (text.includes(fixValue)) {
        rows.push({ n, text, kind: 'del' }, { n, text: text.split(fixValue).join(fixValueNext), kind: 'add' });
      } else {
        rows.push({ n, text, kind: 'same' });
      }
    });
    return rows;
  }, [solution]);

  const applyScoutEdit = (proposal) => {
    if (proposal?.type === 'fix-latex') {
      if (!scoutThread) return;
      setSolution(suggestedSolution);
      setSuggestionApplied(true);
      setToast('Applied Scout’s suggested edit');
      return;
    }
    if (proposal?.type !== 'problem-edit') return;
    const fields = proposal.fields && typeof proposal.fields === 'object' ? proposal.fields : {};
    const previous = {};
    const applied = [];
    if (typeof fields.statement === 'string' && fields.statement.trim()) {
      previous.statement = statement;
      setStatement(fields.statement.slice(0, 6000));
      applied.push('statement');
    }
    if (!keyHidden && typeof fields.answer === 'string') {
      previous.answer = answer;
      setAnswer(fields.answer.slice(0, 200));
      applied.push('answer');
    }
    if (!keyHidden && typeof fields.solution === 'string') {
      previous.solution = solution;
      setSolution(fields.solution.slice(0, 6000));
      applied.push('solution');
    }
    if (Array.isArray(fields.tags)) {
      previous.tags = tags;
      setTags(fields.tags.map((tag) => String(tag).trim().slice(0, 40)).filter(Boolean).slice(0, 8).join(', '));
      applied.push('tags');
    }
    if (fields.difficulty != null && Number.isFinite(Number(fields.difficulty))) {
      previous.difficulty = difficulty;
      setDifficulty(Math.min(10, Math.max(1, Math.round(Number(fields.difficulty)))));
      applied.push('difficulty');
    }
    if (!applied.length) {
      setToast(
        keyHidden && (fields.answer !== undefined || fields.solution !== undefined)
          ? 'The answer and solution stay hidden until you review this problem.'
          : 'Nothing to apply from that edit.'
      );
      return;
    }
    setScoutUndo({ values: previous, fields: applied });
    setScoutAssisted(true);
    setToast(null);
  };

  useEffect(() => {
    const onApply = (event) => applyScoutEdit(event.detail?.proposal);
    window.addEventListener('prose:scout-apply', onApply);
    return () => window.removeEventListener('prose:scout-apply', onApply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scoutThread, suggestedSolution, keyHidden, statement, solution, answer, difficulty, tags]);

  // An Approve click from a Scout card on another page lands here with the
  // proposal in router state. Apply it once the problem has loaded.
  const scoutHandoffAppliedRef = useRef('');
  useEffect(() => {
    const proposal = location.state?.scoutApplyProposal;
    if (loading || !problem?.id || !proposal || proposal.type !== 'problem-edit') return;
    const key = String(proposal.proposalId || JSON.stringify(proposal.fields || {}));
    if (scoutHandoffAppliedRef.current === key) return;
    scoutHandoffAppliedRef.current = key;
    applyScoutEdit(proposal);
    navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, problem?.id, location.state]);

  const undoScoutEdit = () => {
    if (!scoutUndo) return;
    const values = scoutUndo.values || {};
    if ('statement' in values) setStatement(values.statement);
    if ('solution' in values) setSolution(values.solution);
    if ('answer' in values) setAnswer(values.answer);
    if ('tags' in values) setTags(values.tags);
    if ('difficulty' in values) setDifficulty(values.difficulty);
    setScoutUndo(null);
    setScoutAssisted(false);
    setToast('Undid Scout’s edit.');
    window.setTimeout(() => setToast(null), 2200);
  };

  const markAddressed = (tid) => {
    const fb = feedbacks.find((f) => f.id === tid);
    if (!fb || fb.resolved) return;
    setResolvedLocal((prev) => {
      const n = new Set(prev);
      if (n.has(tid)) n.delete(tid);
      else n.add(tid);
      return n;
    });
  };

  const toggleAllReviews = () => {
    const allChecked = openReviews.length > 0 && openReviews.every((review) => resolvedLocal.has(review.id));
    setResolvedLocal(allChecked ? new Set() : new Set(openReviews.map((review) => review.id)));
  };

  const toggleReview = (reviewId) => {
    setExpandedReviews((prev) => {
      const next = new Set(prev);
      if (next.has(reviewId)) next.delete(reviewId);
      else next.add(reviewId);
      return next;
    });
  };

  const togglePrevious = (reviewId) => {
    setShowPrevious((prev) => {
      const next = new Set(prev);
      if (next.has(reviewId)) next.delete(reviewId);
      else next.add(reviewId);
      return next;
    });
  };

  const startSplitResize = (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const host = splitHostRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    if (!rect.width) return;
    setSplitResizing(true);
    const paint = (clientY) => {
      const el = splitElRef.current;
      const lineRect = el?.getBoundingClientRect();
      if (el && lineRect) {
        el.style.setProperty('--resize-y', `${Math.max(0, clientY - lineRect.top)}px`);
      }
    };
    const apply = (clientX, clientY) => {
      setSplit(clampSplit(((clientX - rect.left) / rect.width) * 100));
      if (clientY != null) paint(clientY);
    };
    apply(event.clientX, event.clientY);
    const onMove = (moveEvent) => apply(moveEvent.clientX, moveEvent.clientY);
    const onUp = () => {
      setSplitResizing(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const resolvedCount = checkedReviews.length;

  const openFeedback = () => {
    setCommitOpen(false);
    setFeedbackOpen(true);
  };

  const closeFeedback = () => {
    setFeedbackOpen(false);
    setCommitOpen(false);
  };

  const postComment = async (event) => {
    event.preventDefault();
    const body = commentDraft.trim();
    if (!body || commentSaving || !problem?.id) return;
    setCommentSaving(true);
    setCommentError('');
    try {
      const { data } = await api.post(`/problems/${encodeURIComponent(problem.id)}/comments`, {
        body,
      });
      setComments((prev) => [...prev, data]);
      setCommentDraft('');
      setCommentsState('ready');
    } catch (err) {
      setCommentError(err.response?.data?.error?.message || 'Couldn’t post comment.');
    } finally {
      setCommentSaving(false);
    }
  };

  const openCommit = () => {
    setFeedbackOpen(true);
    setCommitMsg(
      (value) =>
        value ||
        (openReviews[0]
          ? reviewerLabel(openReviews[0]) !== 'Unknown'
            ? `Resolve ${reviewerLabel(openReviews[0])}\u2019s feedback`
            : 'Resolve feedback'
          : 'Update problem')
    );
    setCommitOpen(true);
  };

  const doCommit = async () => {
    if (!problem?.id || saving) return;
    setSaving(true);
    try {
      const topics = tags.split(/[,\n]/).map((t) => t.trim()).filter(Boolean);
      await api.put(
        `/problems/${encodeURIComponent(problem.id)}`,
        fixCommitPayload({
          problem,
          statement,
          solution,
          answer,
          difficulty,
          topics,
          commitMessage: commitMsg.trim() || 'Updated after feedback',
          scoutAssisted,
        })
      );
      for (const id of resolvedLocal) {
        await api.put(`/feedback/${id}/resolve`, { comment: 'Addressed in editor' });
      }
      if (resolvedLocal.size) {
        setFeedbacks((prev) => prev.map((f) => (resolvedLocal.has(f.id) ? { ...f, resolved: true } : f)));
      }
      setCommitOpen(false);
      setScoutUndo(null);
      setScoutAssisted(false);
      setToast(`Committed. ${displayId} → ${resultingStage}.`);
      setTimeout(() => {
        setToast(null);
        navigate(`/problem/${encodeURIComponent(problem.id)}`);
      }, 900);
    } catch (err) {
      setToast(err.response?.data?.error?.message || 'Save failed.');
      setTimeout(() => setToast(null), 2500);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <>
        <Header title="Fix a problem" crumbs={<b>Fix review</b>} />
        {showSkeleton ? <SkeletonDesk label="Loading review…" lines={5} /> : null}
      </>
    );
  }

  if (error || !problem) {
    return (
      <>
        <Header title="Fix a problem" crumbs={<b>Fix review</b>} />
        <p style={{ padding: 24, color: 'var(--bad)' }}>{error || 'Not found'}</p>
      </>
    );
  }

  const feedbackPanel = (
            <section className="v2-fix-feedback v2-fix-feedback--dialog" aria-label="Feedback">
              <div className="v2-fix-feedback__tabs" role="tablist" aria-label="Feedback and comments">
                <button
                  type="button"
                  role="tab"
                  aria-selected={fbTab === 'feedback'}
                  className={`v2-fix-feedback__tab${fbTab === 'feedback' ? ' on' : ''}`}
                  onClick={() => setFbTab('feedback')}
                >
                  Feedback
                  {openReviews.length > 0 ? <span>{openReviews.length} open</span> : null}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={fbTab === 'comments'}
                  className={`v2-fix-feedback__tab${fbTab === 'comments' ? ' on' : ''}`}
                  onClick={() => setFbTab('comments')}
                >
                  Comments
                  {commentCount > 0 ? <span>{commentCount}</span> : null}
                </button>
              </div>
              <div className="v2-fix-feedback__body">
                {fbTab === 'feedback' ? (
                  <>
                    <div className="v2-fix-reviews__head">
                      <span>Reviews</span>
                      <span className="v2-fix-reviews__count">{feedbacks.length}</span>
                    </div>
                    <p className="v2-fix-reviews__hint">
                      {feedbacks.length
                        ? 'Read a note, fix it, then say which ones this commit closes.'
                        : 'No feedback yet. Reviews appear here after someone tests the problem.'}
                    </p>

                    {Number(problem?.usageCount) > 0 ? (
                      <div className="v2-fix-examnote" role="status">
                        <b>
                          Pinned in {problem.usageCount} exam{Number(problem.usageCount) === 1 ? '' : 's'}
                        </b>
                        <span>
                          Commits create a new revision. A paper that already pinned this problem keeps
                          the version it pinned.
                        </span>
                      </div>
                    ) : null}

                    {attemptStats ? (
                      <div className="v2-fix-stats">
                        <div className="k">Test-solves</div>
                        <p className="stats-line">
                          <b>{attemptStats.solved}</b> of <b>{attemptStats.attempts}</b> solved
                        </p>
                        {attemptStats.wrongAnswers?.length ? (
                          <div className="wrong-cluster">
                            <span className="k">What solvers answered</span>
                            <ul>
                              {attemptStats.wrongAnswers.map((row) => (
                                <li key={`${row.answer}-${row.count}`}>
                                  <code>{row.answer}</code>
                                  <span>{row.count === 1 ? 'once' : `${row.count}×`}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {orderedFeedbacks.length ? (
                      <div className="v2-fix-reviews">
                        {orderedFeedbacks.map((feedback) => {
                          const tag = reviewTag(feedback);
                          const expanded = expandedReviews.has(feedback.id);
                          return (
                            <article key={feedback.id} className="v2-fix-review">
                              <button
                                type="button"
                                className="v2-fix-review__head"
                                aria-expanded={expanded}
                                onClick={() => toggleReview(feedback.id)}
                              >
                                <ChevronDown
                                  size={13}
                                  strokeWidth={1.8}
                                  aria-hidden="true"
                                  className={`v2-fix-review__chevron${expanded ? ' is-open' : ''}`}
                                />
                                <span className="v2-fix-review__who">{reviewerLabel(feedback)}</span>
                                <span className="v2-fix-review__when">{formatWhen(feedback.createdAt)}</span>
                                <span className={`v2-fix-tag v2-fix-tag--${tag.tone}`}>
                                  {feedback.isEndorsement ? (
                                    <Star size={10} strokeWidth={2} aria-hidden="true" />
                                  ) : null}
                                  {tag.label}
                                </span>
                              </button>
                              {expanded ? (
                                <div className="v2-fix-review__body">
                                  <p>{reviewCommentText(feedback.feedback) || 'Feedback'}</p>
                                  {feedback.editedAt ? (
                                    <p className="v2-fix-review__edited">
                                      (edited)
                                      {feedback.previousComment ? (
                                        <button
                                          type="button"
                                          className="link"
                                          onClick={() => togglePrevious(feedback.id)}
                                        >
                                          {showPrevious.has(feedback.id) ? 'hide previous' : 'previous wording'}
                                        </button>
                                      ) : null}
                                    </p>
                                  ) : null}
                                  {showPrevious.has(feedback.id) && feedback.previousComment ? (
                                    <blockquote className="v2-fix-previous">
                                      {feedback.previousComment}
                                    </blockquote>
                                  ) : null}
                                  {feedback.resolved && !feedback.isEndorsement ? (
                                    <p className="v2-fix-review__note">
                                      Resolved, {reviewerLabel(feedback).split(' ')[0]} notified
                                    </p>
                                  ) : null}
                                </div>
                              ) : null}
                            </article>
                          );
                        })}
                      </div>
                    ) : null}
                  </>
                ) : (
                  <>
                    <div className="v2-fix-reviews__head">
                      <span>Comments</span>
                      <span className="v2-fix-reviews__count">{commentCount}</span>
                    </div>
                    {commentError ? (
                      <p className="v2-fix-review-error" role="alert">
                        {commentError}
                      </p>
                    ) : null}
                    {commentsState === 'loading' ? (
                      <p className="v2-fix-reviews__hint">Loading comments…</p>
                    ) : comments.length ? (
                      <div className="v2-fix-comments">
                        {comments.map((comment) => (
                          <CommentRow key={comment.id} comment={comment} />
                        ))}
                      </div>
                    ) : commentsState === 'error' ? null : (
                      <p className="v2-fix-reviews__hint">No comments yet. Start the conversation.</p>
                    )}
                    <form className="v2-fix-comment-form" onSubmit={postComment}>
                      <textarea
                        className="v2-fix-comment-form__input"
                        aria-label="New comment"
                        value={commentDraft}
                        onChange={(event) => setCommentDraft(event.target.value)}
                        placeholder="Write a comment…"
                        rows={3}
                      />
                      <div className="v2-fix-comment-form__actions">
                        <button
                          type="submit"
                          className="btn secondary"
                          disabled={commentSaving || !commentDraft.trim()}
                        >
                          {commentSaving ? 'Posting…' : 'Post comment'}
                        </button>
                      </div>
                    </form>
                  </>
                )}
              </div>
            </section>
  );

  return (
    <>
      <Header
        title="Fix a problem"
        crumbs={
          <>
            <Link
              to={`/problem/${encodeURIComponent(problem.id || id)}`}
              style={{ color: 'inherit', textDecoration: 'none' }}
            >
              {displayId}
            </Link>
            <span aria-hidden>›</span>
            <b>Fix review</b>
          </>
        }
      />

      {problem?.id ? (
        <ProblemStateHeader
          problemId={problem.id}
          displayId={displayId}
          showRequirement={false}
          hiddenActions={['problem.placement']}
          onResolveReports={openCommit}
          fallbackStage={problem._displayStatus || problem.stage || ''}
          leadingActions={(
            <button
              type="button"
              className="ghost v2-fix-expand-feedback"
              onClick={openFeedback}
              disabled={saving}
            >
              Expand Feedback
            </button>
          )}
        />
      ) : null}

      {scoutUndo ? (
        <div className="v2-fix-scout-note" role="status">
          <span>
            Scout applied {scoutUndo.fields.join(', ')} in the editor. Nothing is saved until you commit.
          </span>
          <button type="button" className="btn secondary" onClick={undoScoutEdit}>
            Undo Scout edit
          </button>
        </div>
      ) : null}

      <div className="v2-write v2-fix-page" data-mobile-view={mobileView}>
        <div className="v2-write-tabs" role="tablist" aria-label="Edit or preview">
          {[
            ['write', 'Write'],
            ['preview', 'Preview'],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={mobileView === key}
              className={mobileView === key ? 'on' : ''}
              onClick={() => setMobileView(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="v2-write__sheet" ref={splitHostRef} style={{ '--write-split': `${split}%` }}>
          <div
            ref={splitElRef}
            className={`v2-write__split${splitResizing ? ' is-resizing' : ''}`}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize editor and preview"
            aria-valuemin={SPLIT_MIN}
            aria-valuemax={SPLIT_MAX}
            aria-valuenow={Math.round(split)}
            title="Drag to resize; double-click to reset"
            style={{ left: `${split}%` }}
            onPointerDown={startSplitResize}
            onDoubleClick={() => setSplit(SPLIT_DEFAULT)}
            onPointerMove={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              event.currentTarget.style.setProperty(
                '--resize-y',
                `${Math.max(0, event.clientY - rect.top)}px`
              );
            }}
          />

          <div className="v2-write__form">
            <section className="v2-write__field v2-write__problem-field">
              <div className="v2-write__fieldhead">Problem</div>
              <div
                className="v2-write__editor-frame"
                style={{ '--write-box-height': `${boxHeights.problem}px` }}
              >                  <LatexEditor
                    value={statement}
                    onChange={setStatement}
                    label="Problem"
                    placeholder="Write the problem statement here, with $...$ for math."
                    minHeight={BOX_HEIGHT_MIN}
                  />
                  <div
                    className="v2-write__resize-grip"
                    role="separator"
                    aria-orientation="horizontal"
                    aria-label="Resize Problem editor"
                    aria-valuemin={BOX_HEIGHT_MIN}
                    aria-valuemax={BOX_HEIGHT_MAX}
                    aria-valuenow={boxHeights.problem}
                    tabIndex={0}
                    title="Drag to resize the Problem box"
                    onPointerDown={(event) => startBoxResize(event, 'problem')}
                    onKeyDown={(event) => nudgeBoxHeight(event, 'problem')}
                  />
              </div>
            </section>

            {keyHidden ? (
              <p className="v2-fix-hidden-note" role="note">
                The answer and solution are hidden until you review this problem. A save here
                changes the statement, difficulty and tags only — the existing key is kept.
              </p>
            ) : null}

            <section className="v2-write__field">
              <div className="v2-write__fieldhead">Answer</div>
              <input
                className="v2-write__answer-input"
                value={answer}
                onChange={(event) => setAnswer(event.target.value)}
                aria-label="Answer"
                autoComplete="off"
                spellCheck="false"
                disabled={keyHidden}
                placeholder={keyHidden ? 'Hidden by blind review' : 'e.g. $42$'}
              />
            </section>

            <section className="v2-write__field">
              <div className="v2-write__fieldhead">
                Solution
                {scoutThread && !suggestionApplied ? (
                  <span className="v2-fix-section-note">2 changes</span>
                ) : null}
              </div>
              {scoutThread && !suggestionApplied ? (
                <div className="v2-fix-diff" role="group" aria-label="Suggested solution changes">
                  {solutionDiff.map((line, index) => (
                    <div key={`${line.n}-${line.kind}-${index}`} className={`v2-fix-diff__row ${line.kind}`}>
                      <span className="v2-fix-diff__n" aria-hidden>{line.n}</span>
                      <span className="v2-fix-diff__code">
                        {line.kind === 'del' ? '- ' : line.kind === 'add' ? '+ ' : ''}
                        {line.text}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div
                  className="v2-write__editor-frame"
                  style={{ '--write-box-height': `${boxHeights.solution}px` }}
                >
                  <LatexEditor
                    value={solution}
                    onChange={setSolution}
                    label="Solution"
                    readOnly={keyHidden}
                    placeholder={keyHidden ? 'Hidden by blind review' : 'Write the proof or computation here.'}
                    minHeight={BOX_HEIGHT_MIN}
                  />
                  <div
                    className="v2-write__resize-grip"
                    role="separator"
                    aria-orientation="horizontal"
                    aria-label="Resize Solution editor"
                    aria-valuemin={BOX_HEIGHT_MIN}
                    aria-valuemax={BOX_HEIGHT_MAX}
                    aria-valuenow={boxHeights.solution}
                    tabIndex={0}
                    title="Drag to resize the Solution box"
                    onPointerDown={(event) => startBoxResize(event, 'solution')}
                    onKeyDown={(event) => nudgeBoxHeight(event, 'solution')}
                  />
                </div>
              )}
            </section>
          </div>

          <aside className="v2-write__preview" aria-label="Preview">
            <div className="v2-fix-preview-pane">
              <div className="v2-write__preview-head v2-write__preview-head--sr">Preview</div>
              <div className="v2-write__preview-body v2-write__preview-body--stacked">
                <section className="v2-write__preview-block">
                  <div className="v2-write__preview-label">Problem</div>
                  <div
                    className="v2-write__preview-card"
                    style={{ '--write-box-height': `${boxHeights.problem}px` }}
                  >
                    {statement.trim() ? (
                      <KatexRenderer latex={statement} block />
                    ) : (
                      <p className="v2-write__preview-muted">The problem statement will render here.</p>
                    )}
                  </div>
                </section>
                <section className="v2-write__preview-block">
                  <div className="v2-write__preview-label">Answer</div>
                  <div className="v2-write__preview-card v2-write__preview-card--answer">
                    {answer.trim() ? (
                      <KatexRenderer latex={answer} block math />
                    ) : (
                      <p className="v2-write__preview-muted">The answer will render here.</p>
                    )}
                  </div>
                </section>
                <section className="v2-write__preview-block">
                  <div className="v2-write__preview-label">Solution</div>
                  <div
                    className="v2-write__preview-card"
                    style={{ '--write-box-height': `${boxHeights.solution}px` }}
                  >
                    {(scoutThread && !suggestionApplied ? suggestedSolution : solution).trim() ? (
                      <KatexRenderer
                        latex={scoutThread && !suggestionApplied ? suggestedSolution : solution}
                        block
                      />
                    ) : (
                      <p className="v2-write__preview-muted">The solution will render here.</p>
                    )}
                  </div>
                </section>
              </div>
            </div>

          </aside>
        </div>

        <div className="v2-write__meta-row v2-fix__meta-row">
          <section className="v2-write__meta-pane">
            <div className="v2-write__fieldhead">Difficulty</div>
            <label className="v2-write__slider">
              <span
                className="v2-range v2-range--nine"
                style={{ '--v2-range-fill': (difficulty - 1) / 9 }}
              >
                  <input
                    type="range"
                    min="1"
                  max="10"
                  step="1"
                  value={difficulty}
                  aria-label="Difficulty"
                  onChange={(event) => setDifficulty(Number(event.target.value))}
                />
              </span>
              <b>{difficulty} / 10</b>
            </label>
          </section>
          <section className="v2-write__meta-pane">
            <div className="v2-write__fieldhead">Tags</div>
            <TagInput value={tagList} onChange={setTagList} showLabel={false} />
          </section>
        </div>

        <div className="v2-write__actions" role="group" aria-label="Fix actions">
          <span className="v2-write__save-status" role="status" aria-live="polite">
            {saving ? 'Committing…' : ''}
          </span>
          <div className="v2-write__actions-end">
            <button type="button" className="btn secondary" onClick={openCommit} disabled={saving}>
              Commit changes
            </button>
          </div>
        </div>
      </div>

      <Dialog
        open={feedbackOpen}
        onClose={closeFeedback}
        title={commitOpen ? 'Commit changes' : 'Feedback'}
        className={`v2-fix-feedback-dialog${commitOpen ? ' is-commit' : ''}`}
        closeButton
        closeLabel="Close feedback"
        footer={
          commitOpen ? (
            <>
              <button type="button" className="ghost" onClick={() => setCommitOpen(false)}>
                Back
              </button>
              <button type="button" className="btn secondary" onClick={doCommit} disabled={saving}>
                {saving ? 'Saving…' : resolvedCount ? `Commit & resolve ${resolvedCount}` : 'Commit'}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="ghost" onClick={closeFeedback}>
                Close
              </button>
              <button type="button" className="btn secondary" onClick={openCommit} disabled={saving}>
                Commit
              </button>
            </>
          )
        }
      >
        {commitOpen ? (
          <div className="v2-fix-commit-panel">
            <label className="v2-commit-field">
          <span className="v2-commit-label">Commit message</span>
          <input
            className="v2-commit-input"
            value={commitMsg}
            onChange={(event) => setCommitMsg(event.target.value)}
            placeholder="Describe the change"
            aria-label="Commit message"
          />
        </label>
        <p className="v2-commit-hint">Suggested from your edit. Change it if you like.</p>
        {scoutAssisted ? (
          <p className="v2-commit-hint">
            Scout helped with this edit. The new revision will record that in history.
          </p>
        ) : null}

        {openReviews.length > 0 ? (
          <>
            <div className="v2-commit-ask">Did you fix any of these?</div>
            <div className="v2-commit-ask__bar">
              <button type="button" className="link" onClick={toggleAllReviews}>
                {resolvedCount === openReviews.length ? 'Clear all' : 'Select all'}
              </button>
              <span>
                {resolvedCount} of {openReviews.length} checked
              </span>
            </div>
            <div className="v2-commit-list">
              {openReviews.map((review) => (
                <label key={review.id} className="v2-commit-review">
                  <input
                    type="checkbox"
                    checked={resolvedLocal.has(review.id)}
                    onChange={() => markAddressed(review.id)}
                  />
                  <span className="v2-commit-review__text">
                    <span>{reviewCommentText(review.feedback) || 'Feedback'}</span>
                    <span className="v2-commit-review__meta">{reviewerMeta(review)}</span>
                  </span>
                </label>
              ))}
            </div>
            <p className="v2-commit-hint">
              Checked reviews are marked resolved, and the reviewer gets a note to look again.
              Unchecked ones stay open on the problem.
            </p>
            {Number(problem?.usageCount) > 0 ? (
              <p className="v2-commit-hint">
                Used in {problem.usageCount} exam{Number(problem.usageCount) === 1 ? '' : 's'}. Those
                papers keep the revision they pinned; this commit updates the live problem.
              </p>
            ) : null}
          </>
        ) : (
          <p className="v2-commit-hint">
            No reviews are waiting. This commit still saves a new revision, and exams that already
            pinned this problem keep the version they pinned.
          </p>
        )}
          </div>
        ) : (
          feedbackPanel
        )}
      </Dialog>

      {toast ? (
        <div
          style={{
            position: 'fixed',
            bottom: 24,
            left: '50%',
            transform: 'translateX(-50%)',
            background: 'var(--ink)',
            color: 'var(--on-ink)',
            padding: '10px 16px',
            borderRadius: 999,
            fontSize: 'var(--fs-meta)',
            zIndex: 90,
          }}
        >
          {typeof toast === 'string' ? toast : toast?.text || ''}
        </div>
      ) : null}
    </>
  );
}
