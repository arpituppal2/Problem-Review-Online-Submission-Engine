import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArchiveRestore, ArrowDown, ArrowUp, ArrowUpDown, Filter, X } from 'lucide-react';
import api from '../../utils/api.js';
import { useOptionalDemo } from '../../utils/DemoContext.jsx';
import KatexRenderer from '../../components/KatexRenderer.jsx';
import { previewStatement } from '../../lib/latexPreview.js';
import Header from '../shell/Header.jsx';
import ProblemPeek from '../components/ProblemPeek.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { SkeletonTable } from '../ui/Skeleton.jsx';
import './Archive.css';

const DEMO_ARCHIVED = [
  { id: 'RM-0019', code: 'RM-0019', title: 'A polynomial with roots in arithmetic progression', reason: 'Retired', author: 'Maya Lin', year: 2025 },
  { id: 'CP-0031', code: 'CP-0031', title: 'Coloring a 7×7 board with no monochrome square', reason: 'Retired', author: 'Chloe Park', year: 2025 },
  { id: 'AU-0007', code: 'AU-0007', title: 'The last three digits of 7^2026', reason: 'Duplicate', author: 'Arpit Uppal', year: 2025 },
  { id: 'ML-0014', code: 'ML-0014', title: 'A functional equation over the positive integers', reason: 'Superseded', author: 'Maya Lin', year: 2025 },
  { id: 'DR-0022', code: 'DR-0022', title: 'Two circles tangent to a parabola', reason: 'Retired', author: 'David Reyes', year: 2025 },
  { id: 'SA-0005', code: 'SA-0005', title: 'Expected value of a dice game', reason: 'Duplicate', author: 'Sofia Alvarez', year: 2025 },
  { id: 'RM-0028', code: 'RM-0028', title: 'Partitioning {1, …, n} into coprime pairs', reason: 'Retired', author: 'Rohan Mehta', year: 2025 },
  { id: 'CP-0016', code: 'CP-0016', title: 'A determinant of binomial coefficients', reason: 'Superseded', author: 'Chloe Park', year: 2025 },
  { id: 'AU-0033', code: 'AU-0033', title: 'Inequality with square roots', reason: 'Duplicate', author: 'Arpit Uppal', year: 2025 },
  { id: 'ML-0009', code: 'ML-0009', title: 'Counting lattice paths that avoid a line', reason: 'Retired', author: 'Maya Lin', year: 2025 },
  { id: 'DR-0011', code: 'DR-0011', title: 'A game on a 10×10 grid', reason: 'Superseded', author: 'David Reyes', year: 2025 },
  { id: 'SA-0024', code: 'SA-0024', title: 'Three primes in arithmetic progression', reason: 'Retired', author: 'Sofia Alvarez', year: 2025 },
];

const DEMO_HOF = [
  { id: 'h1', code: 'RM-0019', title: 'Tangent lines to a parabola', author: 'Maya Lin', place: 'Riverside Open 2025 · Team P9', rating: '1,782', published: 'Mar 8, 2025', year: 2025, round: 'Team' },
  { id: 'h2', code: 'CP-0009', title: 'Lattice points on x² + y² = 25', author: 'Chloe Park', place: 'Riverside Open 2025 · Individual P4', rating: '1,741', published: 'Mar 8, 2025', year: 2025, round: 'Individual' },
  { id: 'h3', code: 'ML-0021', title: 'Incircle of a 13-14-15 triangle', author: 'Maya Lin', place: 'Riverside Open 2025 · Team P2', rating: '1,738', published: 'Mar 8, 2025', year: 2025, round: 'Team' },
  { id: 'h4', code: 'AU-0003', title: 'Zeros at the end of 100!', author: 'Arpit Uppal', place: 'Riverside Open 2025 · Team P6', rating: '1,691', published: 'Mar 8, 2025', year: 2025, round: 'Team' },
  { id: 'h5', code: 'RM-0028', title: 'A polynomial with integer coefficients', author: 'Rohan Mehta', place: 'Riverside Open 2025 · Individual P8', rating: '1,664', published: 'Mar 8, 2025', year: 2025, round: 'Individual' },
  { id: 'h6', code: 'SA-0024', title: 'Three primes in arithmetic progression', author: 'Sofia Alvarez', place: 'Riverside Open 2025 · Team P7', rating: '1,602', published: 'Mar 8, 2025', year: 2025, round: 'Team' },
  { id: 'h7', code: 'DR-0022', title: 'Two circles tangent to a parabola', author: 'David Reyes', place: 'Riverside Open 2025 · Individual P9', rating: '1,588', published: 'Mar 8, 2025', year: 2025, round: 'Individual' },
  { id: 'h8', code: 'CP-0016', title: 'A determinant of binomial coefficients', author: 'Chloe Park', place: 'Riverside Open 2025 · Team P4', rating: '1,574', published: 'Mar 8, 2025', year: 2025, round: 'Team' },
  { id: 'h9', code: 'AU-0033', title: 'Inequality with square roots', author: 'Arpit Uppal', place: 'Riverside Open 2025 · Individual P5', rating: '1,549', published: 'Mar 8, 2025', year: 2025, round: 'Individual' },
  { id: 'h10', code: 'ML-0014', title: 'A functional equation over the positive integers', author: 'Maya Lin', place: 'Riverside Open 2025 · Team P10', rating: '1,527', published: 'Mar 8, 2025', year: 2025, round: 'Team' },
  { id: 'h11', code: 'RM-0008', title: 'Coloring a triangular grid', author: 'Rohan Mehta', place: 'Riverside Open 2025 · Individual P2', rating: '1,498', published: 'Mar 8, 2025', year: 2025, round: 'Individual' },
  { id: 'h12', code: 'SA-0017', title: 'A game on a 10×10 grid', author: 'Sofia Alvarez', place: 'Riverside Open 2025 · Team P3', rating: '1,462', published: 'Mar 8, 2025', year: 2025, round: 'Team' },
];

const ARCHIVE_EMPTY = {
  archived: 'No archived problems for this year.',
  published: 'No published archive entries for this year.',
  library: 'No exam library entries for this year.',
};

const ARCHIVE_REASON_FILTERS = [
  'Retired',
  'Duplicate',
  'Superseded',
  'Saved for later',
];

/* Archive titles are statements, not slugs. Keep the math delimiters for KaTeX
   and let the row's one-line overflow handle truncation instead of replacing
   every math span with an ellipsis before it can be typeset. */
function ArchiveTitle({ latex, fallback }) {
  const source = previewStatement(latex || fallback || '');
  return source ? <KatexRenderer latex={source} preview /> : <>{fallback}</>;
}

function authorName(p) {
  const a = p?.author || p?.user;
  if (!a) return '—';
  if (typeof a === 'string') return a;
  return a.name || `${a.firstName || ''} ${a.lastName || ''}`.trim() || a.initials || '—';
}

function ratingLabel(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num.toLocaleString('en-US') : '—';
}

function yearOf(value) {
  const current = new Date().getFullYear();
  if (!value) return current;
  const match = String(value).match(/\b(20\d{2})\b/);
  return match ? Number(match[1]) : current;
}

function archiveDateLabel(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function archiveDateValue(value) {
  if (!value) return 0;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : 0;
}

// Header clicks sort the list the same way Inventory's do: a new column starts
// ascending, the second click turns it around, and the third returns to the
// archive's newest-first default.
export function sortArchiveRows(rows, field = 'newest', order = 'desc') {
  const direction = order === 'asc' ? 1 : -1;
  const codeOf = (row) => String(row.code || '');
  const textOf = (row) => {
    if (field === 'title') return String(row.latex || row.title || '');
    if (field === 'reason') return String(row.reason || '');
    if (field === 'author') return String(row.author || '');
    return String(row[field] || '');
  };

  return [...rows].sort((a, b) => {
    if (field === 'newest') {
      const byDate = (Number(b.dateValue) || 0) - (Number(a.dateValue) || 0);
      if (byDate) return byDate;
      return codeOf(a).localeCompare(codeOf(b), undefined, { numeric: true });
    }

    if (field === 'date') {
      const byDate = (Number(a.dateValue) || 0) - (Number(b.dateValue) || 0);
      if (byDate) return direction * byDate;
    } else {
      const byText = textOf(a).localeCompare(textOf(b), undefined, {
        numeric: true,
        sensitivity: 'base',
      });
      if (byText) return direction * byText;
    }

    return codeOf(a).localeCompare(codeOf(b), undefined, { numeric: true });
  });
}

const ARCHIVE_COLUMN_STORE = 'prose:archive_columns';
const ARCHIVE_SORT_STORE = 'prose:archive_sort';
const ARCHIVE_SORT_FIELDS = ['newest', 'code', 'title', 'reason', 'author', 'date'];

function loadArchiveSort() {
  try {
    const saved = JSON.parse(localStorage.getItem(ARCHIVE_SORT_STORE) || 'null');
    return {
      field: ARCHIVE_SORT_FIELDS.includes(saved?.field) ? saved.field : 'newest',
      order: saved?.order === 'asc' || saved?.order === 'desc' ? saved.order : 'desc',
    };
  } catch {
    return { field: 'newest', order: 'desc' };
  }
}

const DEFAULT_ARCHIVE_COLUMNS = { title: null, reason: 300 };
const ARCHIVE_COLUMN_BOUNDS = {
  title: { min: 180, max: 1200 },
  reason: { min: 120, max: 520 },
};

function clampArchiveWidth(value, column) {
  const { min, max } = ARCHIVE_COLUMN_BOUNDS[column];
  if (value == null || value === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.max(min, Math.min(max, Math.round(numeric)));
}

function loadArchiveColumns() {
  try {
    const saved = JSON.parse(localStorage.getItem(ARCHIVE_COLUMN_STORE) || 'null');
    const savedReason = clampArchiveWidth(saved?.reason, 'reason');
    return {
      title: clampArchiveWidth(saved?.title, 'title'),
      // Returning sessions saved the old 220px default on mount; move them to
      // the wider default while keeping deliberate custom widths.
      reason:
        savedReason == null || savedReason === 220
          ? DEFAULT_ARCHIVE_COLUMNS.reason
          : savedReason,
    };
  } catch {
    return DEFAULT_ARCHIVE_COLUMNS;
  }
}

export default function Archive() {
  const { pathname } = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const hallOfFame = pathname.includes('/hall-of-fame');
  const yearParam = Number(searchParams.get('year')) || null;
  const tab = ['library', 'published', 'archived'].includes(searchParams.get('tab'))
    ? searchParams.get('tab')
    : 'archived';
  const [reason, setReason] = useState('all');
  const [round, setRound] = useState('all');
  const [sortField, setSortField] = useState(() => loadArchiveSort().field);
  const [sortOrder, setSortOrder] = useState(() => loadArchiveSort().order);
  const { isDemo } = useOptionalDemo() || {};
  // Start empty, even in the demo: seeding demo rows here painted a set of
  // placeholder problems for one frame before the real payload replaced them.
  const [archived, setArchived] = useState([]);
  const [hof, setHof] = useState([]);
  const [exams, setExams] = useState([]);
  const [openMenu, setOpenMenu] = useState(null);
  const [restoreTarget, setRestoreTarget] = useState(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState('');
  const [peek, setPeek] = useState(null);
  const [columnWidths, setColumnWidths] = useState(loadArchiveColumns);
  const [loading, setLoading] = useState(true);
  const actionsRef = useRef(null);

  // The archive is data-driven: the year menu offers the years this workspace
  // actually has, and defaults to the newest one instead of a frozen 2025.
  const years = useMemo(() => {
    const found = new Set();
    [...hof, ...archived, ...exams].forEach((row) => {
      if (row.year) found.add(row.year);
    });
    return [...found].sort((a, b) => b - a);
  }, [archived, exams, hof]);
  const year = yearParam || years[0] || new Date().getFullYear();

  useEffect(() => {
    try {
      localStorage.setItem(ARCHIVE_COLUMN_STORE, JSON.stringify(columnWidths));
      localStorage.setItem(
        ARCHIVE_SORT_STORE,
        JSON.stringify({ field: sortField, order: sortOrder })
      );
    } catch {
      /* a blocked storage quota should not stop the table from resizing */
    }
  }, [columnWidths, sortField, sortOrder]);

  useEffect(() => {
    if (!openMenu) return undefined;
    const closeOnOutside = (event) => {
      if (actionsRef.current && !actionsRef.current.contains(event.target)) {
        setOpenMenu(null);
      }
    };
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [openMenu]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const [hofRes, archRes, examsRes] = await Promise.all([
          api.get('/problems/hall-of-fame'),
          api.get('/problems?stage=Archived'),
          api.get('/exams'),
        ]);
        if (cancelled) return;

        const rawPlacements = Array.isArray(hofRes.data) ? hofRes.data : hofRes.data?.placements || [];
        const placements = rawPlacements.length ? rawPlacements : isDemo ? DEMO_HOF : [];
        setHof(
          placements.map((pl, i) => {
            const problem = pl.problem || pl;
            const stamp = pl.publishedAt || pl.createdAt || problem.publishedAt;
            return {
              id: pl.id || problem.id || `h${i}`,
              code: problem.displayId || problem.code || problem.id || '—',
              title: problem.latex || problem.title || problem.statement || 'Problem',
              latex: problem.latex || problem.title || problem.statement || '',
              tags: Array.isArray(problem.tags) ? problem.tags : [],
              stage: problem.stage || '',
              ratingValue: problem.combinedElo ?? problem.eloRating ?? problem.rating,
              author: authorName(problem),
              authorId: problem.author?.id || problem.authorId || '',
              problemId: problem.id || pl.problemId || '',
              place:
                [pl.roundName || pl.test?.name, pl.slotLabel].filter(Boolean).join(' · ') ||
                pl.placement ||
                '—',
              rating: ratingLabel(problem.combinedElo ?? problem.eloRating ?? problem.rating),
              published: stamp
                ? new Date(stamp).toLocaleDateString(undefined, {
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                  })
                : '—',
              year: yearOf(stamp),
              round: String(pl.roundName || pl.test?.name || '').toLowerCase().includes('team')
                ? 'Team'
                : 'Individual',
            };
          })
        );

        const rawArch = Array.isArray(archRes.data) ? archRes.data : [];
        const arch = rawArch.length ? rawArch : isDemo ? DEMO_ARCHIVED : [];
        setArchived(
          arch.map((p, i) => {
            const stamp = p.archivedAt || p.updatedAt || p.createdAt;
            const dateText = archiveDateLabel(stamp);
            const archiveReason = String(p.archiveReason || '').trim();
            return {
              id: p.id || p.displayId || `a${i}`,
              code: p.displayId || p.id || '—',
              title: p.latex || p.title || 'Archived problem',
              latex: p.latex || p.title || '',
              tags: Array.isArray(p.tags) ? p.tags : [],
              stage: p.stage || '',
              ratingValue: p.combinedElo ?? p.eloRating ?? p.rating,
              // A status is not a reason. Keep the note honest, and leave the
              // tag separate so the Reason filter can match the archive tag.
              reason: archiveReason || '—',
              reasonTag: String(p.archiveStatus || '').trim() || 'Archived',
              author: authorName(p),
              authorId: p.author?.id || p.authorId || '',
              problemId: p.id || '',
              date: dateText,
              dateValue: archiveDateValue(stamp),
              dateTitle: p.archivedAt
                ? `Archived ${dateText}`
                : `Archive date not recorded · last activity ${dateText}`,
              year: yearOf(stamp),
            };
          })
        );

        const examList = (Array.isArray(examsRes.data) ? examsRes.data : []).filter(
          (exam) => exam.lifecycle === 'Published' || exam.lifecycle === 'Archived'
        );
        setExams(
          examList.map((exam, i) => {
            const stamp = exam.publishedAt || exam.updatedAt || exam.createdAt;
            const dateText = archiveDateLabel(stamp);
            return {
              id: exam.id || `e${i}`,
              code: exam.shortCode || exam.code || `EX-${i + 1}`,
              title: exam.name || 'Exam',
              reason: [exam.roundType, exam.roundName, exam.lifecycle].filter(Boolean).join(' · '),
              author: authorName(exam),
              authorId: exam.author?.id || exam.authorId || '',
              date: dateText,
              dateValue: archiveDateValue(stamp),
              dateTitle: dateText === '—' ? 'Date not recorded' : `Exam date ${dateText}`,
              year: yearOf(stamp),
            };
          })
        );
      } catch {
        // The demo still has to show something if its seed call fails; the
        // live workspace stays empty rather than inventing archive entries.
        if (isDemo) {
          setHof(DEMO_HOF);
          setArchived(DEMO_ARCHIVED);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isDemo]);

  const setParam = (key, value) => {
    const next = new URLSearchParams(searchParams);
    next.set(key, value);
    setSearchParams(next, { replace: true });
  };

  const measuredColumnWidth = (handle, column) => {
    const head = handle?.closest('.v2-archive-row.head');
    const tracks = head
      ? getComputedStyle(head).gridTemplateColumns.split(' ').map((value) => Number.parseFloat(value))
      : [];
    const measured = tracks[column === 'title' ? 1 : 2];
    if (Number.isFinite(measured)) return measured;
    return columnWidths[column] ?? DEFAULT_ARCHIVE_COLUMNS[column] ?? 240;
  };

  const setColumnWidth = (column, width) => {
    const next = clampArchiveWidth(width, column);
    if (next == null) return;
    setColumnWidths((current) => ({ ...current, [column]: next }));
  };

  const startColumnResize = (event, column) => {
    if (event.button != null && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = measuredColumnWidth(event.currentTarget, column);
    const onMove = (moveEvent) => {
      setColumnWidth(column, startWidth + moveEvent.clientX - startX);
    };
    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  const nudgeColumn = (event, column) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const step = event.shiftKey ? 48 : 16;
    const direction = event.key === 'ArrowRight' ? 1 : -1;
    setColumnWidth(
      column,
      measuredColumnWidth(event.currentTarget, column) + step * direction
    );
  };

  const resetColumn = (column) => {
    setColumnWidths((current) => ({
      ...current,
      [column]: DEFAULT_ARCHIVE_COLUMNS[column],
    }));
  };

  const publishedRows = useMemo(
    () => archived.filter((row) => String(row.reason).toLowerCase() === 'published'),
    [archived]
  );
  const scopeCounts = {
    library: exams.length,
    published: publishedRows.length,
    archived: archived.length,
  };

  const visible = useMemo(() => {
    const rows = hallOfFame
      ? hof
      : tab === 'library'
        ? exams
        : tab === 'published'
          ? publishedRows
          : archived;
    const filtered = rows.filter((row) => {
      if (hallOfFame && row.year && row.year !== year) return false;
      const reasonTag = row.reasonTag || row.reason;
      if (reason !== 'all' && !hallOfFame && reasonTag !== reason) return false;
      if (round !== 'all' && hallOfFame && row.round !== round) return false;
      return true;
    });
    if (hallOfFame) return filtered;
    return sortArchiveRows(filtered, sortField, sortOrder);
  }, [archived, exams, hallOfFame, hof, publishedRows, reason, round, sortField, sortOrder, tab, year]);

  const openRestore = (row) => {
    setRestoreError('');
    setRestoreTarget(row);
  };

  const closeRestore = () => {
    if (restoring) return;
    setRestoreTarget(null);
    setRestoreError('');
  };

  const restore = async () => {
    if (!restoreTarget || restoring) return;
    setRestoring(true);
    setRestoreError('');
    try {
      await api.put(`/problems/${restoreTarget.id}/unarchive`);
      setArchived((current) => current.filter((entry) => entry.id !== restoreTarget.id));
      setRestoreTarget(null);
    } catch (err) {
      setRestoreError(
        err.response?.data?.error?.message || "Couldn't restore this problem. Try again."
      );
    } finally {
      setRestoring(false);
    }
  };

  const filterActive = hallOfFame ? round !== 'all' : reason !== 'all';
  const dateHeader = tab === 'library' ? 'Date' : 'Archived';
  const clearActiveFilter = () => {
    if (hallOfFame) setRound('all');
    else setReason('all');
  };

  const handleSortColumn = (field) => {
    if (field !== sortField) {
      setSortField(field);
      setSortOrder('asc');
      return;
    }
    if (sortOrder === 'asc') {
      setSortOrder('desc');
      return;
    }
    setSortField('newest');
    setSortOrder('desc');
  };

  const renderSortArrow = (field) => {
    if (sortField !== field) {
      return <ArrowUpDown size={11} strokeWidth={1.5} style={{ opacity: 0.35 }} />;
    }
    return sortOrder === 'asc' ? (
      <ArrowUp size={12} strokeWidth={2.2} />
    ) : (
      <ArrowDown size={12} strokeWidth={2.2} />
    );
  };

  const sortButton = (field, label) => (
    <button
      type="button"
      className={`v2-archive-sort${sortField === field ? ' is-active' : ''}`}
      onClick={() => handleSortColumn(field)}
      title={`Sort by ${label}`}
    >
      <span>{label}</span>
      {renderSortArrow(field)}
    </button>
  );

  // Problem rows preview in place; library rows are exams and still open their
  // own page. The sheet never carries a solution, only the statement.
  const openRow = (row) => {
    if (!hallOfFame && tab === 'library') {
      if (row.id) navigate(`/exams/${encodeURIComponent(row.id)}`);
      return;
    }
    setPeek(row);
  };

  const detailTo = (row) => {
    if (hallOfFame) {
      return row.problemId ? `/problem/${encodeURIComponent(row.problemId)}` : '';
    }
    if (tab === 'library') {
      return row.id ? `/exams/${encodeURIComponent(row.id)}` : '';
    }
    return row.problemId ? `/problem/${encodeURIComponent(row.problemId)}` : '';
  };

  return (
    <>
      <Header
        title={hallOfFame ? 'Hall of Fame' : 'Archive'}
        crumbs={<b>{hallOfFame ? 'Hall of Fame' : 'Archive'}</b>}
        demoGuideKey="archive"
      />
      <div className="v2-page v2-page--flush">
        <div className="v2-archive">
          <div className="v2-archive-viewbar" id="archive-filters">
            <div className="v2-archive-scopes" role="group" aria-label="Archive scopes">
              {hallOfFame ? (
                <>
                  <Link className="v2-archive-scope" to={`/archive?year=${year}`}>
                    Archive
                    <span className="v2-archive-scope__count">({archived.length})</span>
                  </Link>
                  <Link
                    className="v2-archive-scope"
                    to={`/archive?tab=library&year=${year}`}
                  >
                    Exams
                    <span className="v2-archive-scope__count">({exams.length})</span>
                  </Link>
                  <Link
                    className="v2-archive-scope is-active"
                    aria-current="page"
                    to={`/archive/hall-of-fame?year=${year}`}
                  >
                    Hall of Fame
                    <span className="v2-archive-scope__count">({hof.length})</span>
                  </Link>
                </>
              ) : (
                ['library', 'published', 'archived'].map((name) => (
                  <button
                    key={name}
                    type="button"
                    className={`v2-archive-scope${tab === name ? ' is-active' : ''}`}
                    aria-pressed={tab === name}
                    onClick={() => {
                      setOpenMenu(null);
                      setParam('tab', name);
                    }}
                  >
                    {name[0].toUpperCase() + name.slice(1)}
                    <span className="v2-archive-scope__count">({scopeCounts[name]})</span>
                  </button>
                ))
              )}
            </div>

            <div className="v2-archive-actions" ref={actionsRef}>
              <button
                type="button"
                className={`v2-archive-iconbtn${openMenu === 'filter' ? ' on' : ''}`}
                aria-label="Filter archive"
                aria-haspopup="dialog"
                aria-expanded={openMenu === 'filter'}
                onClick={() => setOpenMenu((current) => (current === 'filter' ? null : 'filter'))}
                title="Filter archive"
              >
                <Filter size={15} strokeWidth={1.8} />
                {filterActive ? <span className="v2-archive-iconbtn__dot" aria-hidden /> : null}
              </button>

              {openMenu === 'filter' ? (
                <div className="v2-archive-menu" role="dialog" aria-label="Filter archive">
                  <div className="v2-archive-menu__head">
                    <b>Filter</b>
                    {filterActive ? (
                      <button
                        type="button"
                        className="v2-archive-menu__reset"
                        onClick={clearActiveFilter}
                      >
                        Reset
                      </button>
                    ) : null}
                  </div>

                  {hallOfFame ? (
                    <>
                      <label className="v2-archive-field">
                        <span className="v2-archive-field__label">Year</span>
                        <span className="v2-archive-select">
                          <select
                            value={year}
                            onChange={(event) => setParam('year', event.target.value)}
                            aria-label="Year"
                          >
                            {(years.length ? years : [year]).map((option) => (
                              <option key={option} value={option}>
                                {option}
                              </option>
                            ))}
                          </select>
                        </span>
                      </label>

                      <label className="v2-archive-field">
                        <span className="v2-archive-field__label">Round</span>
                        <span className="v2-archive-select">
                          <select
                            value={round}
                            onChange={(event) => setRound(event.target.value)}
                            aria-label="Round"
                          >
                            <option value="all">All rounds</option>
                            <option value="Team">Team</option>
                            <option value="Individual">Individual</option>
                          </select>
                        </span>
                      </label>
                    </>
                  ) : (
                    <label className="v2-archive-field">
                      <span className="v2-archive-field__label">Reason</span>
                      <span className="v2-archive-select">
                        <select
                          value={reason}
                          onChange={(event) => setReason(event.target.value)}
                          aria-label="Reason"
                        >
                          <option value="all">All reasons</option>
                          {ARCHIVE_REASON_FILTERS.map((option) => (
                            <option key={option} value={option}>
                              {option}
                            </option>
                          ))}
                        </select>
                      </span>
                    </label>
                  )}
                </div>
              ) : null}

            </div>

            {filterActive ? (
              <div className="v2-archive-activefilters" aria-label="Active filters">
                <button
                  type="button"
                  className="v2-archive-filterchip"
                  onClick={clearActiveFilter}
                >
                  {hallOfFame ? `${round} round` : reason} <X size={11} aria-hidden />
                </button>
                <button type="button" className="v2-archive-clearall" onClick={clearActiveFilter}>
                  Clear
                </button>
              </div>
            ) : null}
          </div>

          {loading ? <SkeletonTable rows={8} columns={6} label="Loading archive…" /> : null}

          <div
            className="v2-archive-list"
            role="table"
            aria-label={hallOfFame ? 'Hall of Fame' : 'Archive'}
            style={
              hallOfFame
                ? undefined
                : {
                    '--arc-title-w': columnWidths.title
                      ? `${columnWidths.title}px`
                      : undefined,
                    '--arc-reason-w': `${columnWidths.reason}px`,
                  }
            }
          >
            {hallOfFame ? (
              <>
                <div className="v2-archive-row hof head" role="row">
                  <span>Problem</span>
                  <span>Author</span>
                  <span>Placement</span>
                  <span className="v2-archive-rate">Rating</span>
                  <span>Published</span>
                </div>
                {!loading && visible.length === 0 ? (
                  <div className="v2-archive-empty">No Hall of Fame entries for this year.</div>
                ) : (
                  visible.map((row) => {
                    const rowTo = detailTo(row);
                    return (
                    <div
                      key={row.id}
                      className="v2-archive-row hof"
                      role="row"
                      onClick={() => openRow(row)}
                    >
                      <div className="v2-archive-stmt">
                        <span className="v2-archive-code">{row.code}</span>
                        {rowTo ? (
                          <Link
                            className="v2-archive-title"
                            to={rowTo}
                            onClick={(event) => event.stopPropagation()}
                          >
                            <ArchiveTitle latex={row.latex} fallback={row.title} />
                          </Link>
                        ) : (
                          <span className="v2-archive-title">
                            <ArchiveTitle latex={row.latex} fallback={row.title} />
                          </span>
                        )}
                        <span className="v2-archive-mobileplace">{row.place}</span>
                      </div>
                      <span className="v2-archive-person">
                        {row.authorId ? (
                          <Link
                            className="v2-archive-meta v2-archive-author"
                            to={`/users/${encodeURIComponent(row.authorId)}`}
                            onClick={(event) => event.stopPropagation()}
                          >
                            {row.author}
                          </Link>
                        ) : (
                          <span className="v2-archive-meta">{row.author}</span>
                        )}
                      </span>
                      <span className="v2-archive-meta">{row.place}</span>
                      <span className="v2-archive-rate">{row.rating}</span>
                      <span className="v2-archive-meta">{row.published}</span>
                    </div>
                    );
                  })
                )}
              </>
            ) : (
              <>
                <div className="v2-archive-row head" role="row">
                  <span className="v2-archive-th">{sortButton('code', 'Code')}</span>
                  <span className="v2-archive-th">
                    {sortButton('title', 'Title')}
                    <span
                      className="v2-archive-grip"
                      role="separator"
                      aria-orientation="vertical"
                      aria-label="Resize Title column"
                      aria-valuemin={ARCHIVE_COLUMN_BOUNDS.title.min}
                      aria-valuemax={ARCHIVE_COLUMN_BOUNDS.title.max}
                      aria-valuenow={columnWidths.title ?? undefined}
                      tabIndex={0}
                      title="Drag to resize · double-click to reset"
                      onPointerDown={(event) => startColumnResize(event, 'title')}
                      onKeyDown={(event) => nudgeColumn(event, 'title')}
                      onDoubleClick={() => resetColumn('title')}
                    />
                  </span>
                  <span className="v2-archive-th">
                    {sortButton('reason', 'Reason')}
                    <span
                      className="v2-archive-grip"
                      role="separator"
                      aria-orientation="vertical"
                      aria-label="Resize Reason column"
                      aria-valuemin={ARCHIVE_COLUMN_BOUNDS.reason.min}
                      aria-valuemax={ARCHIVE_COLUMN_BOUNDS.reason.max}
                      aria-valuenow={columnWidths.reason}
                      tabIndex={0}
                      title="Drag to resize · double-click to reset"
                      onPointerDown={(event) => startColumnResize(event, 'reason')}
                      onKeyDown={(event) => nudgeColumn(event, 'reason')}
                      onDoubleClick={() => resetColumn('reason')}
                    />
                  </span>
                  <span className="v2-archive-th">{sortButton('author', 'Author')}</span>
                  <span className="v2-archive-th">{sortButton('date', dateHeader)}</span>
                  <span />
                </div>
                {!loading && visible.length === 0 ? (
                  <div className="v2-archive-empty">{ARCHIVE_EMPTY[tab]}</div>
                ) : (
                  visible.map((row) => {
                    const rowTo = detailTo(row);
                    return (
                      <div
                        key={row.id}
                        className="v2-archive-row"
                        role="row"
                        onClick={() => openRow(row)}
                      >
                        <span className="v2-archive-code">{row.code}</span>
                        {rowTo ? (
                          <Link
                            className="v2-archive-title"
                            to={rowTo}
                            onClick={(event) => event.stopPropagation()}
                          >
                            <ArchiveTitle latex={row.latex} fallback={row.title} />
                          </Link>
                        ) : (
                          <span className="v2-archive-title">
                            <ArchiveTitle latex={row.latex} fallback={row.title} />
                          </span>
                        )}
                        <span
                          className="v2-archive-meta v2-archive-reason"
                          title={row.reason === '—' ? 'No archive reason recorded' : row.reason}
                        >
                          {row.reason}
                        </span>
                        <span className="v2-archive-person">
                          {row.authorId ? (
                            <Link
                              className="v2-archive-meta v2-archive-author"
                              to={`/users/${encodeURIComponent(row.authorId)}`}
                              onClick={(event) => event.stopPropagation()}
                            >
                              {row.author}
                            </Link>
                          ) : (
                            <span className="v2-archive-meta">{row.author}</span>
                          )}
                        </span>
                        <span className="v2-archive-meta v2-archive-date" title={row.dateTitle}>
                          {row.date}
                        </span>
                        <span className="v2-archive-act">
                          {tab === 'archived' ? (
                            <button
                              type="button"
                              className="v2-archive-restore"
                              aria-label={`Restore ${row.code}`}
                              title="Restore problem"
                              onClick={(event) => {
                                event.stopPropagation();
                                openRestore(row);
                              }}
                            >
                              <ArchiveRestore size={15} strokeWidth={1.7} />
                            </button>
                          ) : null}
                        </span>
                      </div>
                    );
                  })
                )}
              </>
            )}
          </div>
        </div>
      </div>
      <ProblemPeek problem={peek} onClose={() => setPeek(null)} />
      <Dialog
        open={Boolean(restoreTarget)}
        onClose={closeRestore}
        title={restoreTarget ? `Restore ${restoreTarget.code}?` : 'Restore problem'}
        footer={
          <>
            <button type="button" className="btn" onClick={closeRestore} disabled={restoring}>
              Cancel
            </button>
            <button type="button" className="btn primary" onClick={restore} disabled={restoring}>
              {restoring ? 'Restoring…' : 'Restore problem'}
            </button>
          </>
        }
      >
        <p>
          This returns the problem to the bank as an Idea and removes it from the Archive.
        </p>
        {restoreError ? (
          <p role="alert" className="v2-form-error">
            {restoreError}
          </p>
        ) : null}
      </Dialog>
    </>
  );
}
