import React, { useEffect, useMemo, useRef, useState } from 'react';
import api from '../../utils/api.js';
import { Search } from 'lucide-react';
import { useAuth } from '../../utils/AuthContext.jsx';
import Header from '../shell/Header.jsx';
import UserLink from '../components/UserLink.jsx';
import './Leaderboard.css';

/* Default workspace point policy. The server may override every weight. */
const DEFAULT_WEIGHTS = {
  published: 8,
  endorsed: 5,
  idea: 2,
  needsReview: 2,
  resolved: 3,
  reviewGiven: 0.5,
};

const COLUMNS = [
  { key: 'rank', label: '#', numeric: false, rank: true },
  { key: 'name', label: 'Contributor', numeric: false },
  { key: 'published', label: 'Published', numeric: true },
  { key: 'endorsed', label: 'Endorsed', numeric: true },
  { key: 'idea', label: 'Idea', numeric: true },
  { key: 'needsReview', label: 'Needs review', numeric: true },
  { key: 'resolved', label: 'Resolved', numeric: true },
  { key: 'reviews', label: 'Reviews', numeric: true },
  { key: 'points', label: 'Points', numeric: true },
];

const n = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
const signed = (value) => {
  const num = n(value);
  return `${num > 0 ? '+' : ''}${num}`;
};

function entryName(entry) {
  if (!entry) return 'Unknown';
  if (typeof entry.author === 'string') return entry.author;
  if (entry.author && typeof entry.author === 'object') {
    return (
      entry.author.name ||
      `${entry.author.firstName || ''} ${entry.author.lastName || ''}`.trim() ||
      'Unknown'
    );
  }
  return entry.name || entry.displayName || 'Unknown';
}

function entryInitials(entry, name) {
  if (typeof entry.initials === 'string' && entry.initials) return entry.initials;
  return name
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

function normalizeEntry(entry) {
  const name = entryName(entry);
  const stats = entry.stats || {};
  const badges = entry.badges || {};
  return {
    name,
    initials: entryInitials(entry, name),
    authorCode:
      entry.authorCode || entry.recordCode || entry.initials || entryInitials(entry, name),
    published: n(badges.hallOfFame ?? entry.published ?? stats.published ?? entry.hallOfFame),
    endorsed: n(badges.endorsed ?? entry.endorsed ?? stats.endorsed ?? entry.ready),
    idea: n(badges.idea ?? entry.idea ?? stats.idea ?? entry.draft),
    needsReview: n(
      badges.needsReview ?? entry.needsReview ?? stats.needsReview ?? entry.needsFix,
    ),
    resolved: n(badges.resolved ?? entry.resolved ?? stats.resolved ?? entry.fixed),
    reviews: n(entry.reviewsGiven ?? entry.reviews ?? entry.reviewCount ?? stats.reviews),
    points: n(entry.score ?? entry.points),
    userId: entry.userId || entry.id || entry.author?.id,
  };
}

function normalizeWeights(policy = {}) {
  return {
    published: n(policy.hallOfFame ?? DEFAULT_WEIGHTS.published),
    endorsed: n(policy.endorsed ?? DEFAULT_WEIGHTS.endorsed),
    idea: n(policy.idea ?? DEFAULT_WEIGHTS.idea),
    needsReview: n(policy.needsReview ?? DEFAULT_WEIGHTS.needsReview),
    resolved: n(policy.resolved ?? DEFAULT_WEIGHTS.resolved),
    reviewGiven: n(policy.reviewGiven ?? DEFAULT_WEIGHTS.reviewGiven),
  };
}

const leaderboardUrl = (seasonView) =>
  `/stats/leaderboard${seasonView === 'season' ? '?season=current' : ''}`;

function readLeaderboardResponse(response) {
  const list = response?.data?.leaderboard;
  if (!Array.isArray(list)) return null;
  return {
    rows: list.map(normalizeEntry),
    weights: normalizeWeights(response?.data?.managementPolicy?.leaderboardPoints),
  };
}

function readCachedLeaderboard(seasonView) {
  const response = api.peek?.(leaderboardUrl(seasonView));
  return response ? readLeaderboardResponse(response) : null;
}

export default function Leaderboard() {
  const { user } = useAuth() || {};
  const initialSnapshot = useMemo(() => readCachedLeaderboard('season'), []);
  const [seasonView, setSeasonView] = useState('season');
  const [rows, setRows] = useState(initialSnapshot?.rows || []);
  // A fetch in flight is not an empty board: the difference decides whether
  // the table says "loading" or claims nobody has scored yet.
  const [loading, setLoading] = useState(!initialSnapshot);
  const [weights, setWeights] = useState(initialSnapshot?.weights || DEFAULT_WEIGHTS);
  // No sort is the default: the table already lists by points (rank order).
  const [sortKey, setSortKey] = useState(null);
  const [sortDir, setSortDir] = useState('asc');
  const [search, setSearch] = useState('');
  const [helpOpen, setHelpOpen] = useState(false);
  const helpRef = useRef(null);

  useEffect(() => {
    const snapshot = readCachedLeaderboard(seasonView);
    if (snapshot) {
      setRows(snapshot.rows);
      setWeights(snapshot.weights);
      setLoading(false);
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const res = await api.get(leaderboardUrl(seasonView));
        if (cancelled) return;
        const payload = readLeaderboardResponse(res);
        if (payload) {
          setRows(payload.rows);
          setWeights(payload.weights);
        } else {
          setRows([]);
        }
      } catch {
        if (!cancelled) setRows([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [seasonView]);

  useEffect(() => {
    if (!helpOpen) return undefined;
    const closeOnOutside = (event) => {
      if (helpRef.current && !helpRef.current.contains(event.target)) {
        setHelpOpen(false);
      }
    };
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setHelpOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [helpOpen]);

  const meName = useMemo(() => {
    return user?.name || `${user?.firstName || ''} ${user?.lastName || ''}`.trim() || '';
  }, [user]);

  const rankedRows = useMemo(() => {
    return [...rows]
      .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name))
      .map((row, index) => ({ ...row, rank: index + 1 }));
  }, [rows]);

  const ordered = useMemo(() => {
    if (!sortKey) return [...rankedRows];
    const list = [...rankedRows];
    list.sort((a, b) => {
      if (sortKey === 'name') {
        return sortDir === 'asc'
          ? a.name.localeCompare(b.name)
          : b.name.localeCompare(a.name);
      }
      const av = n(a[sortKey]);
      const bv = n(b[sortKey]);
      return sortDir === 'asc' ? av - bv : bv - av;
    });
    return list;
  }, [rankedRows, sortKey, sortDir]);

  const visibleRows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return ordered;
    return ordered.filter(
      (row) =>
        row.name.toLowerCase().includes(needle) ||
        row.initials.toLowerCase().includes(needle) ||
        String(row.authorCode || '').toLowerCase().includes(needle)
    );
  }, [ordered, search]);

  const podiumRows = rankedRows.slice(0, 3);

  /* Three states, not two: ascending, descending, then back to the default
     rank order. With only two states the default was unreachable once a
     column had been touched. */
  const toggleSort = (key) => {
    if (key === 'rank') return;
    if (key !== sortKey) {
      setSortKey(key);
      setSortDir('asc');
      return;
    }
    if (sortDir === 'asc') {
      setSortDir('desc');
      return;
    }
    setSortKey(null);
    setSortDir('asc');
  };

  const legend = [
    ['PUBLISHED', weights.published],
    ['ENDORSED', weights.endorsed],
    ['RESOLVED', weights.resolved],
    ['IDEA', weights.idea],
    ['NEEDS REVIEW', weights.needsReview],
    ['REVIEW GIVEN', weights.reviewGiven],
  ];

  return (
    <>
      <Header
        title="Leaderboard"
        showDemoButton={false}
        crumbs={
          <>
            <b>Leaderboard</b>
            <div className="v2-lb-help" ref={helpRef}>
              <button
                type="button"
                className={`v2-lb-helpbtn${helpOpen ? ' is-open' : ''}`}
                aria-label="Points explained"
                aria-haspopup="dialog"
                aria-expanded={helpOpen}
                aria-controls="leaderboard-points"
                onClick={() => setHelpOpen((open) => !open)}
              >
                ?
              </button>
              {helpOpen ? (
                <div
                  className="v2-lb-helpmenu"
                  id="leaderboard-points"
                  role="dialog"
                  aria-label="Points explained"
                >
                  <div className="v2-lb-helpmenu-head">
                    <b>Points explained</b>
                  </div>
                  <div className="v2-lb-legend" aria-label="How points work">
                    {legend.map(([label, value]) => (
                      <span
                        key={label}
                        className={`v2-lb-legend-badge${value < 0 ? ' is-penalty' : ''}`}
                      >
                        {label} <b>{signed(value)}</b>
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </>
        }
        right={
          <div className="v2-lb-tabs" role="group" aria-label="Leaderboard range">
            <button
              type="button"
              className={`tab${seasonView === 'season' ? ' on' : ''}`}
              aria-pressed={seasonView === 'season'}
              onClick={() => {
                setHelpOpen(false);
                setSeasonView('season');
              }}
            >
              <span className="v2-lb-tab-long">Current season</span>
              <span className="v2-lb-tab-short">Current</span>
            </button>
            <button
              type="button"
              className={`tab${seasonView === 'all' ? ' on' : ''}`}
              aria-pressed={seasonView === 'all'}
              onClick={() => {
                setHelpOpen(false);
                setSeasonView('all');
              }}
            >
              All time
            </button>
          </div>
        }
      />
      <div className="v2-page v2-lb-page">
        <div className="v2-lb">
          <div className="v2-lb-inner">
            <div className="v2-lb-toolbar">
              <label className="v2-lb-search">
                <Search size={14} aria-hidden="true" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by name or initials..."
                  aria-label="Search contributors"
                />
              </label>

            </div>

            {!search.trim() && (
              <div className="v2-lb-podium">
                {podiumRows.map((row) => (
                  <div
                    key={`${row.name}-podium`}
                    className={`v2-lb-podium-card rank-${row.rank}`}
                  >
                    <span className="v2-lb-podium-rank">{row.rank}</span>
                    <b><UserLink userId={row.userId} name={row.name} /></b>
                    <span className="v2-lb-podium-score">{row.points}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="v2-lb-tbl" role="table" aria-label="Contributor leaderboard">
            <div className="v2-lb-tr head" role="row">
              {COLUMNS.map((col) => (
                <span
                  key={col.key}
                  role="columnheader"
                  className={col.numeric ? 'v2-lb-num' : col.rank ? 'v2-lb-rank' : undefined}
                >
                  {col.rank ? (
                    col.label
                  ) : (
                    <button
                      type="button"
                      className={`v2-lb-sort${sortKey === col.key ? ' on' : ''}`}
                      onClick={() => toggleSort(col.key)}
                      aria-sort={
                        sortKey === col.key
                          ? sortDir === 'asc'
                            ? 'ascending'
                            : 'descending'
                          : 'none'
                      }
                    >
                      {col.label}
                      {sortKey === col.key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''}
                    </button>
                  )}
                </span>
              ))}
            </div>
            {loading ? (
              <div className="v2-lb-empty v2-lb-loading" role="status">
                Loading leaderboard…
              </div>
            ) : visibleRows.length === 0 ? (
              <div className="v2-lb-empty">
                {search.trim()
                  ? `No contributors match “${search.trim()}”.`
                  : 'No leaderboard data yet.'}
              </div>
            ) : (
              visibleRows.map((r, i) => {
                const me =
                  (meName && r.name.toLowerCase() === meName.toLowerCase()) ||
                  (user?.id && r.userId === user.id);
                return (
                  <div
                    key={`${r.name}-${i}`}
                    role="row"
                    className={`v2-lb-tr${me ? ' me' : ''}${!search.trim() && r.rank <= 3 ? ` podiumed rank-${r.rank}` : ''}`}
                  >
                    <span className="v2-lb-rank">{r.rank}</span>
                    <span className="v2-lb-who">
                      <span className="v2-lb-name"><UserLink userId={r.userId} name={r.name} /></span>
                      <span className="v2-lb-code">{r.authorCode}</span>
                    </span>
                    <span className="v2-lb-num">{r.published}</span>
                    <span className="v2-lb-num">{r.endorsed}</span>
                    <span className="v2-lb-num">{r.idea}</span>
                    <span className="v2-lb-num">{r.needsReview}</span>
                    <span className="v2-lb-num">{r.resolved}</span>
                    <span className="v2-lb-num">{r.reviews}</span>
                    <span className="v2-lb-num v2-lb-points">{r.points}</span>
                  </div>
                );
              })
            )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
