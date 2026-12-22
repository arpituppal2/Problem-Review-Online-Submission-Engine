import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { computeLineDiff } from '../../utils/revisionDiff.js';
import './DraftHistory.css';

/* Saved draft history, modelled on the problem revision sheet: versions first,
   then a readable diff against the previous saved version. Drafts are personal
   working copies, so all their own fields are useful here. */

const textValue = (value) => (Array.isArray(value) ? value.join(', ') : value == null ? '' : String(value));

function formatWhen(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function LineDiff({ label, before, after }) {
  const oldText = textValue(before);
  const newText = textValue(after);
  if (oldText === newText) return null;
  const lines = computeLineDiff(oldText, newText);
  const changed = lines.filter((line) => line.type !== 'same');
  return (
    <section className="v2-draft-history__field">
      <h4>{label}</h4>
      {changed.length ? (
        <div className="v2-draft-history__lines">
          {changed.map((line, index) => (
            <p key={`${line.type}-${index}`} className={`v2-draft-history__line is-${line.type === 'del' ? 'del' : 'add'}`}>
              <span aria-hidden="true">{line.type === 'add' ? '+' : '−'}</span>
              {line.content || ' '}
            </p>
          ))}
        </div>
      ) : (
        <p className="v2-draft-history__note">Unchanged.</p>
      )}
    </section>
  );
}

function versionFields(version, problemMode) {
  const problem = version.problem || {};
  if (!problemMode) {
    return {
      content: textValue(version.content),
      tags: textValue(version.tags),
    };
  }
  return {
    content: textValue(version.content),
    solution: textValue(problem.solution),
    answer: textValue(problem.answer),
    notes: textValue(problem.notes),
    tags: textValue(version.tags),
    difficulty: textValue(problem.difficulty ?? 5),
  };
}

export function DraftHistory({ history = [], problemMode = false, shared = false, emptyCopy = 'No saved versions yet. Save the draft to keep a history.' }) {
  const versions = useMemo(() => (Array.isArray(history) ? history : []), [history]);
  const [selectedId, setSelectedId] = useState(versions[0]?.id || '');

  useEffect(() => {
    if (versions.some((entry) => entry.id === selectedId)) return;
    setSelectedId(versions[0]?.id || '');
  }, [versions, selectedId]);

  if (shared) {
    return (
      <div className="v2-draft-history" data-scout="draft-history">
        <p className="v2-draft-history__note">History is saved for your own drafts, not shared drafts.</p>
      </div>
    );
  }

  if (!versions.length) {
    return (
      <div className="v2-draft-history" data-scout="draft-history">
        <p className="v2-draft-history__note">{emptyCopy}</p>
      </div>
    );
  }

  const selectedIndex = Math.max(0, versions.findIndex((entry) => entry.id === selectedId));
  const selected = versions[selectedIndex] || versions[0];
  const previous = versions[selectedIndex + 1] || null;
  const current = selectedIndex === 0;
  const newer = versionFields(selected, problemMode);
  const older = versionFields(previous || { tags: [], problem: {} }, problemMode);
  const olderName = previous?.name || '';
  const newerName = selected.name || '';
  const nameChanged = Boolean(previous) && olderName !== newerName;
  const metaChanged = nameChanged || ['tags', 'difficulty'].some((key) => older[key] !== newer[key]);
  const contentFields = problemMode
    ? ['content', 'solution', 'answer', 'notes']
    : ['content'];
  const fieldLabels = { content: 'Problem', solution: 'Solution', answer: 'Answer', notes: 'Notes' };

  return (
    <div className="v2-draft-history" data-scout="draft-history">
      <div className="v2-draft-history__versions" role="group" aria-label="Saved versions">
        {versions.map((version, index) => (
          <button
            key={version.id}
            type="button"
            className={`v2-draft-history__version${version.id === selected.id ? ' is-selected' : ''}`}
            aria-pressed={version.id === selected.id}
            aria-label={`Version ${version.version}${index === 0 ? ' (current)' : ''}`}
            onClick={() => setSelectedId(version.id)}
          >
            <b>v{version.version}</b>
            <em>{formatWhen(version.savedAt)}</em>
            {index === 0 ? <i>current</i> : null}
          </button>
        ))}
      </div>

      <div className="v2-draft-history__diff">
        {!previous ? (
          <p className="v2-draft-history__note">
            {current ? 'First saved version of this draft.' : 'No earlier version to compare.'}
          </p>
        ) : null}
        {contentFields.map((field) => (
          <LineDiff
            key={field}
            label={problemMode ? fieldLabels[field] : 'Draft'}
            before={older[field]}
            after={newer[field]}
          />
        ))}
        {nameChanged ? (
          <p className="v2-draft-history__meta">
            <b>Title</b>
            <span>{olderName || '—'} → {newerName || '—'}</span>
          </p>
        ) : null}
        {metaChanged ? (
          <>
            {older.tags !== newer.tags ? (
              <p className="v2-draft-history__meta">
                <b>Tags</b>
                <span>{older.tags || '—'} → {newer.tags || '—'}</span>
              </p>
            ) : null}
            {problemMode && older.difficulty !== newer.difficulty ? (
              <p className="v2-draft-history__meta">
                <b>Difficulty</b>
                <span>{older.difficulty || '—'} → {newer.difficulty || '—'}</span>
              </p>
            ) : null}
          </>
        ) : null}
        {previous && !contentFields.some((field) => older[field] !== newer[field]) && !metaChanged ? (
          <p className="v2-draft-history__note">No visible field changed in this saved version.</p>
        ) : null}
      </div>
    </div>
  );
}

export function DraftHistoryDialog({ open, onClose, history = [], problemMode = true, shared = false }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="v2-draft-history__backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <section
        className="v2-draft-history__dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="draft-history-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="v2-draft-history__head">
          <div>
            <h2 id="draft-history-title">Draft history</h2>
            <p>Saved versions of this draft. Nothing here is shared or submitted.</p>
          </div>
          <button type="button" className="ib" aria-label="Close draft history" title="Close" onClick={onClose}>
            <X size={15} strokeWidth={1.7} />
          </button>
        </header>
        <div className="v2-draft-history__body">
          <DraftHistory history={history} problemMode={problemMode} shared={shared} emptyCopy="No saved versions yet. Save the draft to keep a history." />
        </div>
      </section>
    </div>
  );
}

export default DraftHistory;
