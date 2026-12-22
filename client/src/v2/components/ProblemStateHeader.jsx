import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Archive as ArchiveIcon } from 'lucide-react';
import api from '../../utils/api.js';

/* The header strip reads `GET /problems/:id/transitions` rather than guessing
   from `stage`. The buttons that can change it come from `problemState.js` on
   the server, so the author and a reviewer never see a button the API would
   refuse. Surfaces can hide the requirement sentence when it only repeats the
   stage. */
export default function ProblemStateHeader({
  problemId,
  displayId,
  onChanged,
  showRequirement = true,
  hiddenActions = [],
  onResolveReports,
  leadingActions = null,
  fallbackStage = '',
}) {
  const navigate = useNavigate();
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!problemId) return;
    try {
      const { data } = await api.get(`/problems/${encodeURIComponent(problemId)}/transitions`);
      setState(data && typeof data === 'object' && !Array.isArray(data) ? data : null);
    } catch {
      setState(null);
    }
  }, [problemId]);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (transition) => {
    if (busy) return;
    setError('');
    const id = transition.id;
    if (id === 'feedback.leave' || id === 'feedback.endorse') {
      navigate(`/review/${encodeURIComponent(displayId || problemId)}`);
      return;
    }
    if (id === 'feedback.resolve') {
      if (onResolveReports) {
        onResolveReports();
        return;
      }
      navigate(`/problem/${encodeURIComponent(displayId || problemId)}/fix`);
      return;
    }
    setBusy(true);
    try {
      if (id === 'problem.archive') await api.put(`/problems/${encodeURIComponent(problemId)}/archive`, {});
      else if (id === 'problem.restore') await api.put(`/problems/${encodeURIComponent(problemId)}/unarchive`, {});
      else return;
      await load();
      onChanged?.();
    } catch (err) {
      setError(err?.response?.data?.error?.message || 'That action did not go through.');
    } finally {
      setBusy(false);
    }
  };

  if (!state) {
    if (!leadingActions) return null;
    return (
      <div className="v2-statebar" role="group" aria-label="Problem state">
        {fallbackStage ? <span className="v2-statebar__stage">{fallbackStage}</span> : null}
        <span className="v2-statebar__leading">{leadingActions}</span>
      </div>
    );
  }

  const allowed = new Set(Array.isArray(state.allowed) ? state.allowed : []);
  const hidden = new Set(hiddenActions);
  const actions = (state.transitions || []).filter(
    (t) => allowed.has(t.id) && !hidden.has(t.id)
  );
  const waiting = !state.requirement && !actions.length && !leadingActions;
  if (waiting) return null;

  return (
    <div className="v2-statebar" role="group" aria-label="Problem state">
      <span className="v2-statebar__stage">{state.stage}</span>
      {leadingActions ? <span className="v2-statebar__leading">{leadingActions}</span> : null}
      {showRequirement && state.requirement ? (
        <span className="v2-statebar__req">{state.requirement}</span>
      ) : null}
      {actions.length ? (
        <span className="v2-statebar__actions">
          {actions.map((transition) => {
            const isArchive = transition.id === 'problem.archive';
            return (
              <button
                key={transition.id}
                type="button"
                className={`ghost${transition.id === 'feedback.resolve' ? ' strong' : ''}${
                  isArchive ? ' v2-statebar__icon-action' : ''
                }`}
                aria-label={isArchive ? 'Archive problem' : undefined}
                title={isArchive ? 'Archive problem' : undefined}
                disabled={busy}
                onClick={() => act(transition)}
              >
                {isArchive ? (
                  <ArchiveIcon size={14} strokeWidth={1.7} aria-hidden="true" />
                ) : (
                  transition.label
                )}
              </button>
            );
          })}
        </span>
      ) : null}
      {error ? (
        <span className="v2-statebar__error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}
