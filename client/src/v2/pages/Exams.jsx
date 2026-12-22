import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Check,
  FileText,
  Flag,
  HelpCircle,
  LayoutGrid,
  List as ListIcon,
  Lock,
  Plus,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import api from '../../utils/api.js';
import { useDemo } from '../../utils/DemoContext.jsx';
import { EXAM_ROWS, normalizeExam } from '../lib/exams.js';
import { SkeletonTable, useDelayedLoading } from '../ui/Skeleton.jsx';
import PageDemoModal from '../components/PageDemoModal.jsx';
import './Exams.css';

const STATUS_FILTERS = [
  { id: 'current', label: 'Current' },
  { id: 'all', label: 'All' },
  { id: 'Published', label: 'Published' },
];

const BOARD_COLUMNS = [
  { id: 'Draft', label: 'Drafting', dot: 'muted' },
  { id: 'Review', label: 'In review', dot: 'accent' },
  { id: 'Published', label: 'Published', dot: 'ok' },
];

const LIST_COLUMNS = [
  { id: 'name', label: 'Name', width: 'minmax(210px, 1.5fr)', required: true },
  { id: 'health', label: 'Slots placed', width: '126px' },
  { id: 'priority', label: 'Priority', width: '86px' },
  { id: 'lead', label: 'Leads', width: '128px' },
  { id: 'target', label: 'Target date', width: '98px' },
  { id: 'updated', label: 'Updated', width: '92px' },
  { id: 'problems', label: 'Problems', width: '104px' },
  { id: 'status', label: 'Status', width: '94px' },
];

const DEFAULT_COLUMNS = Object.fromEntries(LIST_COLUMNS.map((column) => [column.id, true]));

function personName(person) {
  if (!person) return '';
  return [person.firstName, person.lastName].filter(Boolean).join(' ').trim();
}

function initialsOf(person) {
  if (person?.initials) return person.initials;
  return (
    personName(person)
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || '?'
  );
}

function priorityTone(value) {
  if (value === 'Urgent') return 'bad';
  if (value === 'High') return 'accent';
  if (value === 'Medium') return 'warn';
  return 'muted';
}

export default function Exams() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { isDemo } = useDemo() || {};
  const archived = params.get('archived') === '1';
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const showSkeleton = useDelayedLoading(loading);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('current');
  const [demoOpen, setDemoOpen] = useState(false);
  const [view, setView] = useState('list');
  const [displayOpen, setDisplayOpen] = useState(false);
  const [shownColumns, setShownColumns] = useState(DEFAULT_COLUMNS);
  const displayRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get('/exams')
      .then(({ data }) => {
        if (cancelled) return;
        const list = Array.isArray(data) ? data : data?.exams || data?.items || [];
        setRows((isDemo && !list.length ? EXAM_ROWS : list).map(normalizeExam));
      })
      .catch((err) => {
        if (!cancelled) {
          setRows(isDemo ? EXAM_ROWS.map(normalizeExam) : []);
          if (!isDemo) setError(err.response?.data?.error?.message || 'Could not load exams.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isDemo]);

  useEffect(() => {
    if (!displayOpen) return undefined;
    const closeOnOutside = (event) => {
      if (!displayRef.current?.contains(event.target)) setDisplayOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setDisplayOpen(false);
    };
    window.addEventListener('mousedown', closeOnOutside);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      window.removeEventListener('mousedown', closeOnOutside);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [displayOpen]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (archived ? row.lifecycle !== 'Archived' : row.lifecycle === 'Archived') return false;
      if (view === 'list') {
        if (statusFilter === 'current') {
          if (row.lifecycle === 'Published' || row.lifecycle === 'Archived') return false;
        } else if (statusFilter === 'Published') {
          if (row.lifecycle !== 'Published') return false;
        } else if (statusFilter !== 'all') {
          if (row.lifecycle !== statusFilter) return false;
        }
      } else {
        if (statusFilter === 'Published' && row.lifecycle !== 'Published') return false;
        if (statusFilter === 'Draft' && row.lifecycle !== 'Draft') return false;
        if (statusFilter === 'Review' && row.lifecycle !== 'Review') return false;
      }
      if (!needle) return true;
      const leadNames = (Array.isArray(row.leads) ? row.leads : row.lead ? [row.lead] : [])
        .map(personName)
        .filter(Boolean);
      return [row.name, row.round, row.priority, ...leadNames]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle));
    });
  }, [rows, archived, statusFilter, query, view]);

  const counts = useMemo(() => {
    const scope = rows.filter((row) => (archived ? row.lifecycle === 'Archived' : row.lifecycle !== 'Archived'));
    return {
      current: scope.filter((row) => row.lifecycle !== 'Published' && row.lifecycle !== 'Archived').length,
      all: scope.length,
      Published: scope.filter((row) => row.lifecycle === 'Published').length,
      Draft: scope.filter((row) => row.lifecycle === 'Draft').length,
      Review: scope.filter((row) => row.lifecycle === 'Review').length,
    };
  }, [rows, archived]);

  const columns = LIST_COLUMNS.filter((column) => column.required || shownColumns[column.id]);
  const gridTemplate = columns.map((column) => column.width).join(' ');
  const boardColumns = archived
    ? [{ id: 'Archived', label: 'Archived', dot: 'muted' }]
    : BOARD_COLUMNS;

  const toggleColumn = (id) => {
    setShownColumns((current) => ({ ...current, [id]: !current[id] }));
  };

  const renderCell = (column, exam) => {
    switch (column.id) {
      case 'name':
        return (
          <span className="v2-exam-name" role="cell">
            <span className={`v2-exam-glyph tone-${exam.readiness.health.tone}`} aria-hidden="true">
              <FileText size={12} strokeWidth={1.8} />
            </span>
            <span className="v2-exam-name__copy">
              <b>
                {exam.access?.visibility === 'private' ? (
                  <Lock className="v2-exam-private" size={10} strokeWidth={2} aria-label="Private exam" />
                ) : null}
                {exam.name}
              </b>
              <small>{exam.round}</small>
            </span>
          </span>
        );
      case 'health':
        return (
          <span className={`v2-exam-health tone-${exam.readiness.health.tone}`} role="cell" title={`${exam.readiness.placed} of ${exam.readiness.total} problem slots placed`}>
            <i className={`dot tone-${exam.readiness.health.tone}`} aria-hidden="true" />
            <span>
              <span className="v2-exam-health__label">{exam.readiness.placed} / {exam.readiness.total}</span>
              <small>{exam.readiness.percent}%</small>
            </span>
          </span>
        );
      case 'priority':
        return (
          <span className="v2-exam-priority" role="cell" data-tone={priorityTone(exam.priority)}>
            <Flag size={12} strokeWidth={1.8} aria-hidden="true" />
            {exam.priority === 'None' ? '—' : exam.priorityLabel}
          </span>
        );
      case 'lead': {
        const leads = Array.isArray(exam.leads) ? exam.leads.filter(Boolean) : exam.lead ? [exam.lead] : [];
        const names = leads.map(personName).filter(Boolean);
        return (
          <span className="v2-exam-lead" role="cell" title={names.length ? names.join(', ') : undefined}>
            {leads.length ? (
              <>
                <span className="v2-exam-avatar" aria-hidden="true">{initialsOf(leads[0])}</span>
                <span>
                  {personName(leads[0]) || 'Lead'}
                  {leads.length > 1 ? ` +${leads.length - 1}` : ''}
                </span>
              </>
            ) : (
              <span className="v2-exam-muted">—</span>
            )}
          </span>
        );
      }
      case 'target':
        return (
          <span className={`v2-exam-target${exam.readiness.overdue ? ' is-overdue' : ''}`} role="cell">
            {formatCellDate(exam.targetDate)}
          </span>
        );
      case 'updated':
        return <span className="v2-exam-updated" role="cell">{exam.updatedLabel || '—'}</span>;
      case 'problems':
        return (
          <span className="v2-exam-problems" role="cell">
            <span className="v2-exam-progress" aria-hidden="true">
              <i style={{ width: `${exam.readiness.percent}%` }} />
            </span>
            <span>{exam.readiness.placed}/{exam.readiness.total}</span>
          </span>
        );
      case 'status':
        return (
          <span className="v2-exam-rowstatus" role="cell">
            <i className={`dot ${exam.status.dot}`} aria-hidden="true" />
            {exam.status.label}
          </span>
        );
      default:
        return null;
    }
  };

  return (
    <div className={`v2-exam-list${displayOpen ? ' is-display-open' : ''}`}>
      <header className="v2-exam-head">
        <div className="v2-exam-head__inner">
          <div className="v2-exam-head__title">
            <h1>{archived ? 'Archived exams' : 'Exams'}</h1>
            <button
              type="button"
              className="v2-hdr-demo-btn"
              onClick={() => setDemoOpen(true)}
              aria-label="Interactive guide & tips"
              aria-haspopup="dialog"
              aria-expanded={demoOpen}
              title="Interactive guide & tips (?)"
            >
              <HelpCircle size={14} strokeWidth={2} />
            </button>
          </div>
          <div className="r">
            <button type="button" className="v2-exam-new" onClick={() => navigate('/exams/new')}>
              <Plus size={14} strokeWidth={1.8} aria-hidden="true" />
              New exam
            </button>
          </div>
        </div>
      </header>

      <div className="v2-exam-list__body">
        <div className="v2-exam-scopebar">
          <div className="v2-exam-tabs" role="tablist" aria-label="Exam status">
            {STATUS_FILTERS.map((filter) => (
              <button
                key={filter.id}
                type="button"
                role="tab"
                aria-selected={statusFilter === filter.id}
                className={statusFilter === filter.id ? 'on' : ''}
                onClick={() => setStatusFilter(filter.id)}
              >
                {filter.label}
                <span>{counts[filter.id] ?? 0}</span>
              </button>
            ))}
          </div>

          <div className="v2-exam-scopebar__right">
            <label className="v2-exam-search">
              <Search size={14} strokeWidth={1.7} aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search exams"
                aria-label="Search exams"
              />
            </label>

            <div className="v2-exam-viewtoggle" role="group" aria-label="Exam view">
              <button
                type="button"
                aria-label="List view"
                aria-pressed={view === 'list'}
                className={view === 'list' ? 'on' : ''}
                onClick={() => setView('list')}
              >
                <ListIcon size={14} strokeWidth={1.7} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Board view"
                aria-pressed={view === 'board'}
                className={view === 'board' ? 'on' : ''}
                onClick={() => setView('board')}
              >
                <LayoutGrid size={14} strokeWidth={1.7} aria-hidden="true" />
              </button>
            </div>

            <div className="v2-exam-display" ref={displayRef}>
              <button
                type="button"
                className={`v2-exam-toolbtn${displayOpen ? ' on' : ''}`}
                aria-label="Display options"
                aria-haspopup="dialog"
                aria-expanded={displayOpen}
                onClick={() => setDisplayOpen((open) => !open)}
              >
                <SlidersHorizontal size={14} strokeWidth={1.7} aria-hidden="true" />
              </button>
              {displayOpen ? (
                <div className="v2-exam-display__pop" role="dialog" aria-label="Display options">
                  <div className="v2-exam-display__head">
                    <div>
                      <b>Display</b>
                      <span>Choose the columns shown in List view.</span>
                    </div>
                  </div>
                  <div className="v2-exam-chips">
                    {LIST_COLUMNS.filter((column) => !column.required).map((column) => (
                      <button
                        key={column.id}
                        type="button"
                        className={`v2-exam-chip${shownColumns[column.id] ? ' on' : ''}`}
                        aria-pressed={shownColumns[column.id]}
                        onClick={() => toggleColumn(column.id)}
                      >
                        {shownColumns[column.id] ? <Check size={11} strokeWidth={2} aria-hidden="true" /> : null}
                        {column.label}
                      </button>
                    ))}
                  </div>
                  <div className="v2-exam-display__foot">
                    <button type="button" onClick={() => setShownColumns(DEFAULT_COLUMNS)}>Reset</button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {error ? (
          <div className="v2-exam-notice is-bad" role="alert">
            {error}
          </div>
        ) : null}
        {showSkeleton ? <SkeletonTable rows={7} columns={8} label="Loading exams…" /> : null}

        {!loading && !error && view === 'list' ? (
          <div className="v2-exam-table" role="table" aria-label="Exams">
            <div className="v2-exam-table__head" role="row" style={{ '--exam-grid': gridTemplate }}>
              {columns.map((column) => (
                <span key={column.id} role="columnheader">{column.label}</span>
              ))}
            </div>

            {visible.map((exam) => (
              <Link
                key={exam.id}
                to={`/exams/${encodeURIComponent(exam.id)}`}
                className="v2-exam-table__row"
                style={{ '--exam-grid': gridTemplate }}
                role="row"
              >
                {columns.map((column) => (
                  <React.Fragment key={column.id}>{renderCell(column, exam)}</React.Fragment>
                ))}
              </Link>
            ))}
          </div>
        ) : null}

        {!loading && !error && view === 'board' ? (
          <div className="v2-exam-board" role="list" aria-label="Exam board">
            {boardColumns.map((column) => {
              const columnRows = visible.filter(
                (exam) =>
                  exam.lifecycle === column.id ||
                  (column.id === 'Review' && exam.lifecycle === 'InReview')
              );
              return (
                <section className="v2-exam-boardcol" key={column.id}>
                  <header className="v2-exam-boardcol__head">
                    <i className={`dot ${column.dot}`} aria-hidden="true" />
                    <h2>{column.label}</h2>
                    <span>{columnRows.length}</span>
                  </header>
                  <div className="v2-exam-boardcol__body">
                    {columnRows.map((exam) => (
                      <Link
                        key={exam.id}
                        to={`/exams/${encodeURIComponent(exam.id)}`}
                        className="v2-exam-boardcard"
                      >
                        <div className="v2-exam-boardcard__title">
                          <span className={`v2-exam-glyph tone-${exam.readiness.health.tone}`} aria-hidden="true">
                            <FileText size={12} strokeWidth={1.8} />
                          </span>
                          <b>
                            {exam.access?.visibility === 'private' ? (
                              <Lock className="v2-exam-private" size={10} strokeWidth={2} aria-label="Private exam" />
                            ) : null}
                            {exam.name}
                          </b>
                        </div>
                        <p>{exam.round} · {exam.readiness.placed}/{exam.readiness.total} problems</p>
                        <div className="v2-exam-boardcard__meta">
                          <span className={`v2-exam-health tone-${exam.readiness.health.tone}`}>
                            <i className={`dot tone-${exam.readiness.health.tone}`} aria-hidden="true" />
                            {exam.readiness.placed} / {exam.readiness.total} slots
                          </span>
                          <span className={`v2-exam-target${exam.readiness.overdue ? ' is-overdue' : ''}`}>
                            {formatCellDate(exam.targetDate)}
                          </span>
                        </div>
                        <div className="v2-exam-boardcard__foot">
                          {(() => {
                            const leads = Array.isArray(exam.leads)
                              ? exam.leads.filter(Boolean)
                              : exam.lead
                                ? [exam.lead]
                                : [];
                            const names = leads.map(personName).filter(Boolean);
                            return leads.length ? (
                              <span className="v2-exam-lead" title={names.join(', ')}>
                                <span className="v2-exam-avatar" aria-hidden="true">{initialsOf(leads[0])}</span>
                                <span>
                                  {personName(leads[0]) || 'Lead'}
                                  {leads.length > 1 ? ` +${leads.length - 1}` : ''}
                                </span>
                              </span>
                            ) : (
                              <span className="v2-exam-muted">Unassigned</span>
                            );
                          })()}
                        </div>
                      </Link>
                    ))}
                    {!columnRows.length ? <p className="v2-exam-boardcol__empty">No exams</p> : null}
                  </div>
                </section>
              );
            })}
          </div>
        ) : null}

        {!loading && !error && !visible.length ? (
          <div className="v2-exam-empty">
            <span className="v2-exam-empty__mark" aria-hidden="true"><FileText size={18} strokeWidth={1.6} /></span>
            <h2>{rows.length === 0 ? (archived ? 'No archived exams' : 'No exams yet') : 'No matching exams'}</h2>
            <p>
              {rows.length === 0
                ? archived
                  ? 'Archived papers stay here without cluttering the active list.'
                  : 'Create a paper, assign its leads, and fill its slots.'
                : 'Try another search or status.'}
            </p>
            {!archived ? (
              <button type="button" className="btn primary" onClick={() => navigate('/exams/new')}>
                <Plus size={14} strokeWidth={1.8} /> New exam
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      <PageDemoModal open={demoOpen} onClose={() => setDemoOpen(false)} customGuideKey="exams" />
    </div>
  );
}

function formatCellDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
