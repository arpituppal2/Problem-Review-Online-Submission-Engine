import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, AlertTriangle } from 'lucide-react';
import KatexRenderer from './KatexRenderer';
import { Button } from './ui/Button';
import { useAuth } from '../utils/AuthContext';
import api from '../utils/api';

// In-memory caches keyed by user id so one signed-in account never sees
// another account's reviewed-problem set.
const myFeedbackCache = new Map();
const myFeedbackPromise = new Map();

const fetchMyFeedbackIds = async (userId) => {
  const key = String(userId || '');
  if (!key) return new Set();
  if (myFeedbackCache.has(key)) return myFeedbackCache.get(key);
  if (myFeedbackPromise.has(key)) return myFeedbackPromise.get(key);
  const pending = api
    .get('/feedback/my-feedback')
    .then((res) => {
      const ids = new Set();
      (res.data || []).forEach((fb) => {
        if (fb.problemId) ids.add(String(fb.problemId));
        if (fb.problem?.id) ids.add(String(fb.problem.id));
        if (fb.problem?.displayId) ids.add(String(fb.problem.displayId));
      });
      // If the cache was cleared while this request was in flight (logout or
      // account switch), do not repopulate it with the stale result.
      if (myFeedbackPromise.get(key) !== pending) return ids;
      myFeedbackCache.set(key, ids);
      myFeedbackPromise.delete(key);
      return ids;
    })
    .catch(() => {
      if (myFeedbackPromise.get(key) === pending) myFeedbackPromise.delete(key);
      return new Set();
    });
  myFeedbackPromise.set(key, pending);
  return pending;
};

export const clearMyFeedbackCache = (userId) => {
  if (userId !== undefined) {
    const key = String(userId || '');
    myFeedbackCache.delete(key);
    myFeedbackPromise.delete(key);
    return;
  }
  myFeedbackCache.clear();
  myFeedbackPromise.clear();
};

// Logout and account switches broadcast this event; drop every cached set.
if (typeof window !== 'undefined') {
  window.addEventListener('prose:auth-changed', () => clearMyFeedbackCache());
}

export function useProblemAccess(problem) {
  const { user } = useAuth();
  const [hasSolved, setHasSolved] = useState(false);
  const [checking, setChecking] = useState(true);

  const problemId = problem?.id || problem?.problemId || '';
  const displayId = problem?.displayId || '';
  const authorId = problem?.authorId || problem?.author?.id || '';
  const isAuthor = Boolean(user?.id && authorId && user.id === authorId);

  useEffect(() => {
    let mounted = true;
    if (isAuthor) {
      setHasSolved(true);
      setChecking(false);
      return;
    }

    // Check if problem object already contains feedbacks from this user
    if (user?.id && Array.isArray(problem?.feedbacks)) {
      const reviewed = problem.feedbacks.some(
        (f) => f.userId === user.id || f.user?.id === user.id || f.authorId === user.id
      );
      if (reviewed) {
        setHasSolved(true);
        setChecking(false);
        return;
      }
    }

    if (!user?.id) {
      setHasSolved(false);
      setChecking(false);
      return;
    }

    // Otherwise check user feedback history in background
    fetchMyFeedbackIds(user.id).then((ids) => {
      if (mounted) {
        const solved =
          (problemId && ids.has(String(problemId))) ||
          (displayId && ids.has(String(displayId)));
        setHasSolved(Boolean(solved));
        setChecking(false);
      }
    });

    return () => {
      mounted = false;
    };
  }, [user?.id, problemId, displayId, authorId, problem?.feedbacks, isAuthor]);

  return { hasSolved, isAuthor, checking };
}

export default function RevealAnswerSolution({
  answer,
  solution,
  problem,
  compact = false,
  className = '',
  isRevealed: controlledRevealed,
  onRevealChange,
}) {
  const { hasSolved } = useProblemAccess(problem);
  const [internalRevealed, setInternalRevealed] = useState(false);
  const [showWarning, setShowWarning] = useState(false);

  const isRevealed = controlledRevealed !== undefined ? controlledRevealed : internalRevealed;

  useEffect(() => {
    setInternalRevealed(false);
    setShowWarning(false);
  }, [problem?.id, problem?.problemId]);

  if (!answer && !solution) return null;

  const setRevealedState = (val) => {
    if (controlledRevealed === undefined) {
      setInternalRevealed(val);
    }
    onRevealChange?.(val);
  };

  const handleToggleClick = (e) => {
    e?.stopPropagation();
    if (isRevealed) {
      setRevealedState(false);
      setShowWarning(false);
      return;
    }
    // If user has already solved/reviewed or is author, reveal directly
    if (hasSolved) {
      setRevealedState(true);
      setShowWarning(false);
      return;
    }
    // Otherwise show warning
    setShowWarning(true);
  };

  const handleConfirmReveal = (e) => {
    e?.stopPropagation();
    setShowWarning(false);
    setRevealedState(true);
  };

  const handleCancelReveal = (e) => {
    e?.stopPropagation();
    setShowWarning(false);
  };

  return (
    <div className={`reveal-answer-solution-root ${className}`}>
      {!isRevealed && !showWarning && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={handleToggleClick}
        >
          <Eye size={13} />
          {compact ? 'Reveal Response & Solution' : 'Show Expected Response & Solution'}
        </Button>
      )}

      {showWarning && !isRevealed && (
        <div className="p-3.5 border border-[var(--color-idea-border)] bg-[var(--color-idea-bg)] rounded-sm space-y-2.5">
          <div className="flex items-start gap-2 text-[var(--color-idea-text)] text-xs font-medium leading-relaxed">
            <AlertTriangle size={15} className="shrink-0 text-[var(--color-idea-text)] mt-0.5" />
            <span>
              You have not yet solved this problem. Are you sure?
            </span>
          </div>
          <div className="flex items-center gap-2 pt-1">
            <Button
              type="button"
              variant="danger"
              size="xs"
              onClick={handleConfirmReveal}
            >
              Reveal Anyway
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              onClick={handleCancelReveal}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {isRevealed && (
        <div className="space-y-3 p-3 bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-sm">
          <div className="flex items-center justify-between pb-2 border-b border-[var(--color-border)]">
            <span className="text-xs font-bold uppercase tracking-wider text-[var(--color-text-muted)]">
              Expected Response & Solution
            </span>
            <button
              type="button"
              onClick={handleToggleClick}
              className="text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text)] inline-flex items-center gap-1 cursor-pointer"
            >
              <EyeOff size={12} /> Hide
            </button>
          </div>

          {answer && (
            <div className="space-y-1">
              <span className="text-xs font-semibold text-[var(--color-text-muted)] block">
                Expected Response:
              </span>
              <div className="p-2 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-sm text-sm font-mono font-semibold">
                <KatexRenderer latex={answer} math />
              </div>
            </div>
          )}

          {solution && (
            <div className="space-y-1 pt-1">
              <span className="text-xs font-semibold text-[var(--color-text-muted)] block">
                Solution & Work:
              </span>
              <div className="p-2.5 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-sm text-sm leading-relaxed">
                <KatexRenderer latex={solution} />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
