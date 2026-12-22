import React, { useEffect, useMemo, useState } from 'react';
import api from '../../utils/api.js';
import { computeLineDiff, FIELD_LABELS } from '../../utils/revisionDiff.js';

/* A preview is a glance at the statement, never a way around blind review.
   Only these fields are printable here; answers, solutions and private notes
   stay out of the pane even when a payload happens to carry them. */
const SHOWN_FIELDS = new Set(['latex', 'topics', 'difficulty', 'quality', 'stage']);
const SECRET_FIELDS = new Set(['answer', 'solution', 'notes', 'sourceNotes']);

function personName(person) {
  if (!person) return 'Someone';
  if (typeof person === 'string') return person;
  return (
    person.name ||
    [person.firstName, person.lastName].filter(Boolean).join(' ') ||
    person.initials ||
    'Someone'
  );
}

function whenLabel(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function textValue(value) {
  if (Array.isArray(value)) return value.join(', ') || '—';
  if (value == null || value === '') return '—';
  if (typeof value === 'object') return '—';
  return String(value);
}

export default function ProblemHistory({ problem }) {
  const id = problem?.problemId || problem?.id || '';
  const [versions, setVersions] = useState([]);
  const [listState, setListState] = useState('loading');
  const [selected, setSelected] = useState(null);
  const [diff, setDiff] = useState(null);
  const [diffState, setDiffState] = useState('idle');

  useEffect(() => {
    if (!id) return undefined;
    let cancelled = false;
    setListState('loading');
    api
      .get(`/problems/${encodeURIComponent(id)}/revisions`)
      .then(({ data }) => {
        if (cancelled) return;
        const rows = Array.isArray(data) ? data : [];
        const sorted = rows
          .slice()
          .sort((a, b) => (Number(b.version) || 0) - (Number(a.version) || 0));
        setVersions(sorted);
        setSelected(sorted[0] ? Number(sorted[0].version) : null);
        setListState('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setVersions([]);
        setListState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    if (!id || !selected) {
      setDiff(null);
      setDiffState('idle');
      return undefined;
    }
    let cancelled = false;
    setDiffState('loading');
    api
      .get(`/problems/${encodeURIComponent(id)}/revisions/${selected}/diff`, {
        params: { base: 'prev' },
      })
      .then(({ data }) => {
        if (cancelled) return;
        setDiff(data && typeof data === 'object' && !Array.isArray(data) ? data : null);
        setDiffState('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setDiff(null);
        setDiffState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [id, selected]);

  const fields = useMemo(() => {
    const rows = Array.isArray(diff?.fields) ? diff.fields : [];
    return rows.filter((row) => row && SHOWN_FIELDS.has(row.field));
  }, [diff]);

  const redactedSecrets = useMemo(
    () =>
      Array.isArray(diff?.redacted)
        ? diff.redacted.filter((field) => SECRET_FIELDS.has(field))
        : [],
    [diff]
  );

  const statement = fields.find((row) => row.field === 'latex') || null;
  const metaFields = fields.filter((row) => row.field !== 'latex');
  const statementLines = statement
    ? computeLineDiff(statement.old, statement.new).filter((line) => line.type !== 'same')
    : [];

  return (
    <div className="v2-peek-history">
      {listState === 'loading' ? (
        <p className="v2-peek-history__note">Loading saved versions…</p>
      ) : null}
      {listState === 'error' ? (
        <p className="v2-peek-history__note">Version history could not load right now.</p>
      ) : null}
      {listState === 'ready' && !versions.length ? (
        <p className="v2-peek-history__note">No saved versions yet.</p>
      ) : null}

      {versions.length ? (
        <div className="v2-peek-history__versions" role="group" aria-label="Saved versions">
          {versions.map((revision) => {
            const version = Number(revision.version);
            const isCurrent = version === Number(versions[0]?.version);
            return (
              <button
                key={revision.id || version}
                type="button"
                className={`v2-peek-history__version${
                  Number(selected) === version ? ' is-selected' : ''
                }`}
                aria-pressed={Number(selected) === version}
                aria-label={`Version ${version}`}
                onClick={() => setSelected(version)}
              >
                <b>v{version}</b>
                <span>{personName(revision.user)}</span>
                <em>{whenLabel(revision.createdAt)}</em>
                {revision.changes?._meta?.kind === 'created' ? <i>initial</i> : null}
                {isCurrent ? <i>current</i> : null}
              </button>
            );
          })}
        </div>
      ) : null}

      {selected ? (
        <div className="v2-peek-history__diff">
          {diffState === 'loading' ? (
            <p className="v2-peek-history__note">Comparing versions…</p>
          ) : null}
          {diffState === 'error' ? (
            <p className="v2-peek-history__note">Could not compare these versions.</p>
          ) : null}
          {diffState === 'ready' && !fields.length ? (
            <p className="v2-peek-history__note">
              No statement or metadata change in this version.
            </p>
          ) : null}

          {statement ? (
            <section className="v2-peek-history__field">
              <h4>{FIELD_LABELS.latex}</h4>
              {statementLines.length ? (
                <div className="v2-peek-history__lines">
                  {statementLines.map((line, index) => (
                    <p
                      key={`${line.type}-${index}`}
                      className={`v2-peek-history__line is-${line.type}`}
                    >
                      <span aria-hidden="true">{line.type === 'add' ? '+' : '−'}</span>
                      {line.content || ' '}
                    </p>
                  ))}
                </div>
              ) : (
                <p className="v2-peek-history__note">Statement unchanged.</p>
              )}
            </section>
          ) : null}

          {metaFields.map((row) => (
            <p key={row.field} className="v2-peek-history__meta">
              <b>{FIELD_LABELS[row.field] || row.field}</b>
              <span>
                {textValue(row.old)} → {textValue(row.new)}
              </span>
            </p>
          ))}

          {redactedSecrets.length ? (
            <p className="v2-peek-history__note">
              Answer and solution changes are hidden on this page.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
