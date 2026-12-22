import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Pencil, Search, TrendingUp } from 'lucide-react';
import api from '../../utils/api.js';
import { useAuth } from '../../utils/AuthContext.jsx';
import Header from '../shell/Header.jsx';
import KatexRenderer from '../../components/KatexRenderer.jsx';
import TagPill from '../components/TagPill.jsx';
import { previewStatement } from '../../lib/latexPreview.js';
import { formatRating } from '../domain/rating.js';
import { UI_STAGES, toUiStage } from '../domain/stages.js';
import EditProfileDialog from '../components/EditProfileDialog.jsx';
import { ReviewScorePills } from '../components/ReviewRatingFields.jsx';
import { reviewCommentText } from '../lib/reviewText.js';
import { Skeleton, SkeletonList } from '../ui/Skeleton.jsx';
import './Profile.css';

const DEFAULT_WEIGHTS = {
  published: 6,
  endorsed: 5,
  idea: 2,
  needsReview: -2,
  resolved: 3,
  reviewGiven: 0.5,
};

const signedPoints = (value) => `${value > 0 ? '+' : ''}${value}`;

function formatDay(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function initialsFor(value) {
  const parts = String(value || 'P.R.O.S.E.')
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return parts[0].slice(0, 2).toUpperCase();
}

const GROWTH_KEY = 'prose_profile_growth';

function readGrowthPreference() {
  try {
    return window.localStorage.getItem(GROWTH_KEY) === '1';
  } catch {
    return false;
  }
}

function storeGrowthPreference(open) {
  try {
    window.localStorage.setItem(GROWTH_KEY, open ? '1' : '0');
  } catch {
    /* A blocked storage area leaves the graph available for this visit. */
  }
}

// A review stays yours to amend even after the author resolves it, so the
// record you see in your profile is the same record the author acts on — not a
// copy frozen at submission time.
function ReviewRow({ review, readOnly = false }) {
  // The record is read-only here. Editing belongs to the review desk, where
  // the reviewer sees the problem beside the note and scores they are changing.
  const navigate = useNavigate();
  const code = review.problem?.displayId || review.problemId || '';
  // The review desk resolves a display code as readily as an internal id, and
  // some list payloads carry only the code, so the edit link must not vanish.
  const problemId = review.problem?.id || review.problemId || code;
  const statement = previewStatement(review.problem?.latex || review.problem?.title || '');
  const isFinal = Boolean(review.resolved);
  const stateKey = review.isEndorsement ? 'endorsement' : isFinal ? 'resolved' : 'open';
  const stateLabel = review.isEndorsement
    ? 'Endorsement'
    : isFinal
      ? 'Resolved'
      : 'Review open';
  const tags = Array.isArray(review.issueTags) ? review.issueTags : [];

  return (
    <div className="v2-prof-review">
      <div className="v2-prof-review-head">
        {code ? (
          <Link
            className="v2-prof-code"
            to={`/problem/${encodeURIComponent(code)}`}
            title={`Open ${code}`}
          >
            {code}
          </Link>
        ) : (
          <span className="v2-prof-code" />
        )}
        <span
          className={`v2-prof-review-state state-${stateKey}`}
          title="Review status — use Edit to amend."
        >
          {stateLabel}
        </span>
        <span className="v2-prof-review-when">
          {formatDay(review.createdAt)}
          {review.editedAt ? ` · edited ${formatDay(review.editedAt)}` : ''}
        </span>
        {!readOnly && problemId ? (
          <button
            type="button"
            className="ghost v2-prof-review-edit"
            onClick={() => navigate(`/review/${encodeURIComponent(problemId)}/edit`)}
            title="Edit your review"
          >
            <Pencil size={13} strokeWidth={1.8} /> Edit
          </button>
        ) : null}
      </div>

      {statement ? (
        <div className="v2-prof-review-stmt">
          <KatexRenderer latex={statement} preview />
        </div>
      ) : null}

      <p className="v2-prof-review-text">
        {reviewCommentText(review.comment) ||
          (readOnly ? 'Verdict recorded on this problem.' : 'No comment — verdict only.')}
      </p>
      <ReviewScorePills values={review.ratings} />
      {tags.length > 0 ? (
        <div className="v2-prof-review-tags">
          {tags.map((tag) => (
            <TagPill key={tag} tag={tag} />
          ))}
        </div>
      ) : null}
      {review.authorReply ? (
        <p className="v2-prof-review-reply">Author replied: {review.authorReply}</p>
      ) : null}
    </div>
  );
}

function displayNameOf(person) {
  if (!person) return '';
  if (typeof person === 'string') return person;
  return (
    person.name ||
    `${person.firstName || ''} ${person.lastName || ''}`.trim() ||
    person.initials ||
    ''
  );
}

function numberOrNull(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function combinedRatingOf(person) {
  if (!person) return null;
  const direct = numberOrNull(person.combinedElo);
  if (direct != null) return direct;
  const solver = numberOrNull(person.solverElo);
  const author = numberOrNull(person.authorElo);
  if (solver == null || author == null) return solver ?? author ?? null;
  return Math.round((solver + author) / 2);
}

const RANGE_MS = { '3m': 90 * 86400000, '12m': 365 * 86400000 };

/**
 * Build the plotted series for a range using only real measurements.
 *
 * A window with no measurements must read as empty. Anchoring the window at a
 * prior or current rating produces a flat line the member never had, so this
 * function does not synthesize endpoints or fallback ratings.
 */
function buildSeries(history, range) {
  const now = Date.now();
  const sorted = [...history]
    .map((h) => ({ ...h, t: new Date(h.at).getTime() }))
    .filter((h) => Number.isFinite(h.t) && Number.isFinite(Number(h.rating)) && h.t <= now)
    .sort((a, b) => a.t - b.t);

  const span = RANGE_MS[range];
  const start = span ? now - span : sorted[0]?.t ?? now;
  const end = span ? now : sorted[sorted.length - 1]?.t ?? now;
  const series = sorted.filter((h) => h.t >= start && h.t <= end);

  return {
    series,
    start,
    end,
    lastReal: series[series.length - 1] || null,
    hasHistory: sorted.length > 0,
  };
}

function RatingGraph({ id, history, range, onRange }) {
  const { series, start, end, lastReal, hasHistory } = buildSeries(history, range);
  const empty = series.length === 0;
  const values = series.map((p) => p.rating);
  const lo = empty ? 0 : Math.min(...values);
  const hi = empty ? 0 : Math.max(...values);
  const pad = Math.max(16, (hi - lo) * 0.3);
  const min = lo - pad;
  const max = hi + pad;
  const w = 1120;
  const h = 230;
  const left = 116;
  const right = 40;
  const top = 50;
  const bottom = 30;
  const innerW = w - left - right;
  const innerH = h - top - bottom;
  const yAt = (r) => top + ((max - r) / (max - min || 1)) * innerH;
  const timeSpan = Math.max(1, end - start);
  const xAt = (t) => left + ((t - start) / timeSpan) * innerW;
  const poly = series.map((p) => `${xAt(p.t)},${yAt(p.rating)}`).join(' ');
  const grid = empty ? [] : [max, (max + min) / 2, min];
  const tipX = lastReal ? xAt(lastReal.t) : 0;
  const tipY = lastReal ? yAt(lastReal.rating) : 0;
  const emptyMessage = hasHistory
    ? 'No rating changes in this window.'
    : 'No rating history yet.';

  return (
    <div id={id} className="v2-prof-chart" data-range={range} data-points={series.length}>
      <div className="top">
        <h4>Rating</h4>
        <div className="seg" role="group" aria-label="Rating range">
          {[
            ['3m', '3M'],
            ['12m', '12M'],
            ['all', 'All'],
          ].map(([k, label]) => (
            <button key={k} type="button" className={range === k ? 'on' : ''} onClick={() => onRange(k)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {empty ? (
        <p className="v2-prof-chart-empty" role="status">
          {emptyMessage}
        </p>
      ) : (
        <>
          <svg
            viewBox={`0 0 ${w} ${h}`}
            role="img"
            aria-label="Rating over time"
            data-points={series.length}
          >
            {grid.map((g) => (
              <g key={g}>
                <line x1={left} y1={yAt(g)} x2={w - right} y2={yAt(g)} stroke="var(--line)" />
                <text x={left - 48} y={yAt(g) + 4} fill="var(--t4)" fontSize="11">
                  {formatRating(Math.round(g))}
                </text>
              </g>
            ))}
            {series.length > 1 ? (
              <polyline fill="none" stroke="var(--accent)" strokeWidth="2" points={poly} />
            ) : null}
            {lastReal ? (
              <circle
                cx={tipX}
                cy={tipY}
                r="4"
                fill="var(--accent)"
                data-real-point="true"
              />
            ) : null}
          </svg>
          {lastReal ? (
            <div
              className="v2-prof-tip"
              style={{ left: Math.max(110, tipX - 260), top: tipY - 46, right: 'auto' }}
            >
              {formatRating(lastReal.rating)} ·{' '}
              {new Date(lastReal.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

export default function Profile({ embedded = false }) {
  const { id } = useParams();
  const { user, applyUserPatch } = useAuth() || {};
  const own = !id;
  // Opening your own row from the leaderboard is still your profile: it should
  // show your reviews and edit controls, not a teammate's read-only view.
  const isSelf = own || Boolean(id && user?.id && String(id) === String(user.id));
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState(() =>
    searchParams.get('tab') === 'reviews' ? 'reviews' : 'problems'
  );
  const [stageFilter, setStageFilter] = useState('all');
  const [difficultyFilter, setDifficultyFilter] = useState('all');
  const [sortBy, setSortBy] = useState('newest');
  const [search, setSearch] = useState('');
  const [range, setRange] = useState('12m');
  const [profile, setProfile] = useState(null);
  const [stats, setStats] = useState(null);
  const [problems, setProblems] = useState([]);
  const [reviews, setReviews] = useState([]);
  const [reviewsState, setReviewsState] = useState('idle');
  const [history, setHistory] = useState([]);
  const [showGrowth, setShowGrowth] = useState(readGrowthPreference);
  const [editOpen, setEditOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const targetKey = own ? `self:${user?.id || ''}` : `member:${id}`;
  const loadedKeyRef = useRef(null);
  const requestIdRef = useRef(0);

  const heroLoading = loading && !profile;
  const name =
    displayNameOf(profile) || (own ? displayNameOf(user) : '') || (heroLoading ? '' : 'Member');
  // The viewer's session rating can be older than the profile payload (the
  // auth cache is written at sign-in). Never borrow it while the profile is
  // still loading: that is the 3,165 that flashes before the real 1,603.
  const rating = profile
    ? combinedRatingOf(profile)
    : !loading && own
      ? combinedRatingOf(user)
      : null;
  const canViewElo = false; // User profile ELO is a private number for internal calculation

  // A different member is a different page. Clear the previous member in a
  // layout effect, before the browser paints, instead of leaving their name,
  // rating and work on screen until the next request resolves.
  useLayoutEffect(() => {
    if (loadedKeyRef.current === targetKey) return;
    // Invalidate an in-flight request for the page we are leaving before the
    // passive load effect gets a chance to start the next one.
    requestIdRef.current += 1;
    setLoading(true);
    setProfile(null);
    setStats(null);
    setProblems([]);
    setHistory([]);
    setReviews([]);
    setReviewsState('idle');
  }, [targetKey]);

  const load = useCallback(async () => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setLoading(true);
    setLoadError('');
    try {
      const res = own
        ? await api.get('/user/profile')
        : await api.get(`/user/${encodeURIComponent(id)}`);
      if (requestId !== requestIdRef.current) return;
      const data = res.data || {};
      loadedKeyRef.current = targetKey;
      setProfile(data);
      setHistory(
        Array.isArray(data.eloHistory)
          ? data.eloHistory.map((h) => ({
              at: h.at || h.createdAt || h.date,
              rating: h.rating ?? h.newRating ?? h.value,
            }))
          : []
      );
      let rows = Array.isArray(data.problems) ? data.problems : [];
      // The profile payload does not always carry the authored list (the demo
      // workspace has none), so an own profile falls back to /problems/my.
      // Without it the Problems tab is an empty hub with no way to a problem.
      if (own && rows.length === 0) {
        try {
          const mine = await api.get('/problems/my');
          if (Array.isArray(mine.data)) rows = mine.data;
        } catch {
          /* the rest of the profile still renders */
        }
      }
      if (requestId !== requestIdRef.current) return;
      if (!isSelf) {
        setReviews(
          Array.isArray(data.feedbacks)
            ? data.feedbacks.map((feedback) => ({
                ...feedback,
                comment: feedback.comment || feedback.feedback || '',
              }))
            : []
        );
        setReviewsState('ready');
      }
      setProblems(rows);
      const sourceId = data.user?.id || data.id || (own ? user?.id : id);
      if (!sourceId) return;
      try {
        const st = await api.get(`/stats/user/${sourceId}`);
        if (requestId !== requestIdRef.current) return;
        const s = st.data || {};
        const badges = s.badges || {};
        const weights = s.managementPolicy?.leaderboardPoints || {};
        setStats({
          written: s.totalProblems ?? s.problemsWritten ?? 0,
          readyOrPublished:
            (numberOrNull(badges.hallOfFame) ?? 0) + (numberOrNull(badges.endorsed) ?? 0),
          reviewsDone: s.reviewsGiven ?? s.reviewsDone ?? 0,
          averageGrade: s.averageGrade ?? s.avgGrade ?? null,
          pointsSeason: s.score ?? s.pointsSeason ?? 0,
          points: s.score ?? s.pointsSeason ?? 0,
          badges,
          weights: {
            published: numberOrNull(weights.hallOfFame) ?? DEFAULT_WEIGHTS.published,
            endorsed: numberOrNull(weights.endorsed) ?? DEFAULT_WEIGHTS.endorsed,
            idea: numberOrNull(weights.idea) ?? DEFAULT_WEIGHTS.idea,
            needsReview: numberOrNull(weights.needsReview) ?? DEFAULT_WEIGHTS.needsReview,
            resolved: numberOrNull(weights.resolved) ?? DEFAULT_WEIGHTS.resolved,
            reviewGiven: numberOrNull(weights.reviewGiven) ?? DEFAULT_WEIGHTS.reviewGiven,
          },
          rank: s.rank ?? null,
          total: s.total ?? null,
        });
      } catch {
        if (requestId === requestIdRef.current) setStats(null);
      }
      if (own && data.id && data.id === user?.id) {
        applyUserPatch?.({
          solverElo: data.solverElo,
          authorElo: data.authorElo,
        });
      }
    } catch (error) {
      if (requestId !== requestIdRef.current) return;
      if (!own) {
        setProfile(null);
        setLoadError(error?.response?.status === 404 ? 'not-found' : 'error');
      }
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [applyUserPatch, id, isSelf, own, targetKey, user?.id]);

  const loadReviews = useCallback(async () => {
    setReviewsState('loading');
    try {
      const res = await api.get('/feedback/my-feedback');
      setReviews(Array.isArray(res.data) ? res.data : []);
      setReviewsState('ready');
    } catch {
      setReviews([]);
      setReviewsState('error');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (isSelf) loadReviews();
  }, [isSelf, loadReviews]);

  const activityEvents = problems
    .filter((problem) => problem.createdAt)
    .slice()
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map((problem) => ({
      when: formatDay(problem.createdAt),
      text: `Created ${problem.displayId || problem.id}`,
    }));

  const toggleGrowth = () => {
    const next = !showGrowth;
    setShowGrowth(next);
    storeGrowthPreference(next);
  };

  if (loadError) {
    return (
      <>
        {embedded ? null : <Header title="Profile" crumbs={<b>Profile</b>} />}
        <div className={`v2-prof v2-prof--other${embedded ? ' v2-prof--embedded' : ''}`}>
          <div className="v2-prof-missing">
            <h2>{loadError === 'not-found' ? 'Profile not found' : 'Could not load this profile'}</h2>
            <p>
              {loadError === 'not-found'
                ? 'This person is not a member of this workspace.'
                : 'The profile endpoint did not answer. Try again in a moment.'}
            </p>
            <Link to="/leaderboard">Back to leaderboard</Link>
          </div>
        </div>
      </>
    );
  }

  const bio = profile?.mathExp || '';
  const problemCount = problems.length;
  const reviewCount = isSelf ? reviews.length : 0;
  const reviewTotal = stats?.reviewsDone ?? reviewCount;
  const points = stats?.points ?? stats?.pointsSeason ?? null;
  const weights = stats?.weights || DEFAULT_WEIGHTS;
  const archivedCount = problems.filter(
    (problem) => toUiStage(problem._displayStatus || problem.stage) === 'Archived'
  ).length;

  /* A breakdown row can filter to a stage this member has no current work in,
     so keep that stage in the list or the select would fall back to All stages
     while the rows below are still filtered. */
  const stageOptions = UI_STAGES.filter(
    (stage) =>
      stage === stageFilter ||
      problems.some((problem) => toUiStage(problem._displayStatus || problem.stage) === stage)
  );
  const difficultyOptions = Array.from(
    new Set(
      problems
        .map((problem) => Number(problem.difficulty ?? problem.quality))
        .filter((value) => Number.isFinite(value))
    )
  ).sort((a, b) => a - b);

  const workRows = (() => {
    const needle = search.trim().toLowerCase();
    const difficultyOf = (problem) => Number(problem.difficulty ?? problem.quality ?? 0);
    const dateOf = (problem) => new Date(problem.createdAt || 0).getTime();
    const list = problems.filter((problem) => {
      if (
        stageFilter !== 'all' &&
        toUiStage(problem._displayStatus || problem.stage) !== stageFilter
      ) {
        return false;
      }
      if (
        difficultyFilter !== 'all' &&
        String(problem.difficulty ?? problem.quality ?? '') !== difficultyFilter
      ) {
        return false;
      }
      if (!needle) return true;
      return `${problem.displayId || problem.id || ''} ${(problem.topics || []).join(' ')} ${
        problem.latex || ''
      }`
        .toLowerCase()
        .includes(needle);
    });
    const sorters = {
      newest: (a, b) => dateOf(b) - dateOf(a),
      oldest: (a, b) => dateOf(a) - dateOf(b),
      'difficulty-desc': (a, b) => difficultyOf(b) - difficultyOf(a),
      'difficulty-asc': (a, b) => difficultyOf(a) - difficultyOf(b),
      endorsed: (a, b) => (Number(b.endorsements) || 0) - (Number(a.endorsements) || 0),
    };
    return [...list].sort(sorters[sortBy] || sorters.newest);
  })();

  const activeFilters = [
    stageFilter !== 'all' && {
      key: 'stage',
      label: `Stage: ${stageFilter}`,
      clear: () => setStageFilter('all'),
    },
    difficultyFilter !== 'all' && {
      key: 'difficulty',
      label: `Difficulty: ${difficultyFilter}/10`,
      clear: () => setDifficultyFilter('all'),
    },
    search.trim() && {
      key: 'search',
      label: `Search: “${search.trim()}”`,
      clear: () => setSearch(''),
    },
  ].filter(Boolean);

  const clearFilters = () => {
    setStageFilter('all');
    setDifficultyFilter('all');
    setSearch('');
  };

  const breakdown = [
    { key: 'published', label: 'Published', weight: weights.published, count: stats?.badges?.hallOfFame ?? 0, stage: 'Published' },
    { key: 'endorsed', label: 'Endorsed', weight: weights.endorsed, count: stats?.badges?.endorsed ?? 0, stage: 'Ready' },
    { key: 'idea', label: 'Idea', weight: weights.idea, count: stats?.badges?.idea ?? 0, stage: 'Draft' },
    { key: 'needsReview', label: 'Needs Edits', weight: weights.needsReview, count: stats?.badges?.needsReview ?? 0, stage: 'Needs a fix' },
    { key: 'resolved', label: 'Resolved', weight: weights.resolved, count: stats?.badges?.resolved ?? 0, stage: 'Resolved' },
    { key: 'archived', label: 'Archived', weight: 0, count: archivedCount, stage: 'Archived' },
    { key: 'reviews', label: 'Reviews', weight: weights.reviewGiven, count: stats?.reviewsDone ?? reviewCount, stage: null },
  ];

  const pickBreakdown = (row) => {
    if (row.key === 'reviews') {
      setTab('reviews');
      return;
    }
    setTab('problems');
    setStageFilter((current) => (current === row.stage ? 'all' : row.stage));
  };

  const renderProblemRow = (problem) => {
    const stage = toUiStage(problem._displayStatus || problem.stage);
    // A submission is a problem, so the number beside it is the problem's
    // Elo — the same rating My Problems reads — never the author's own 1-10
    // difficulty, which says nothing about this row.
    const elo = numberOrNull(problem.rating ?? problem.eloRating);
    return (
      <Link
        key={problem.id || problem.displayId}
        to={`/problem/${encodeURIComponent(problem.displayId || problem.id)}`}
        className="v2-prof-row"
      >
        <span className="v2-prof-row__main">
          <span className="v2-prof-row__top">
            <span className="v2-prof-row__id">{problem.displayId || problem.id}</span>
            {(problem.topics || []).slice(0, 3).map((topic) => (
              <span key={topic} className="v2-prof-topic">
                {topic}
              </span>
            ))}
            {elo != null && elo > 0 ? (
              <span className="v2-prof-row__elo" title="Elo rating">
                {formatRating(elo)} <em>Elo</em>
              </span>
            ) : null}
          </span>
          <span className="v2-prof-row__stmt">
            <KatexRenderer latex={previewStatement(problem.latex || problem.title || '')} preview />
          </span>
        </span>
        <span className="v2-prof-row__side">
          <span className="v2-prof-row__stage">{stage}</span>
          {problem.createdAt ? (
            <span className="v2-prof-row__date">
              {new Date(problem.createdAt).toLocaleDateString('en-US', {
                month: 'numeric',
                day: 'numeric',
                year: 'numeric',
              })}
            </span>
          ) : null}
        </span>
      </Link>
    );
  };

  return (
    <>
      {embedded ? null : (
        <Header
          title="Profile"
          crumbs={<b>Profile</b>}
          right={
            isSelf ? (
              <button
                type="button"
                className="ib v2-prof-growth-toggle"
                aria-label={showGrowth ? 'Hide growth graph' : 'Show growth graph'}
                aria-expanded={showGrowth}
                aria-controls="profile-growth"
                title={showGrowth ? 'Hide growth graph' : 'Show growth graph'}
                onClick={toggleGrowth}
              >
                <TrendingUp size={16} strokeWidth={1.7} />
              </button>
            ) : null
          }
        />
      )}
      <div className={`v2-prof${embedded ? ' v2-prof--embedded' : ''}`}>
        <div className="v2-prof-shell">
          <section className="v2-prof-hero" aria-busy={heroLoading || undefined}>
            <div className="v2-prof-identity">
              <div className="av" aria-hidden="true">
                {heroLoading ? (
                  <Skeleton width={56} height={56} radius={28} />
                ) : (
                  profile?.initials || user?.initials || initialsFor(name)
                )}
              </div>
              <div className="v2-prof-identity-copy">
                <h2>
                  {heroLoading && !name ? (
                    <Skeleton width={210} height={26} radius={5} style={{ display: 'inline-block' }} />
                  ) : (
                    name
                  )}
                </h2>
                {heroLoading ? (
                  <div className="v2-prof-meta v2-prof-meta--loading" aria-hidden="true">
                    <Skeleton width={30} height={20} radius={5} />
                    <Skeleton width={54} height={12} />
                    <Skeleton width={78} height={12} />
                    <Skeleton width={112} height={12} />
                  </div>
                ) : (
                  <div className="v2-prof-meta">
                    <span className="v2-prof-chip">{profile?.initials || initialsFor(name)}</span>
                    <span>{problemCount} items</span>
                    <span aria-hidden="true">·</span>
                    <span>{reviewTotal} reviews</span>
                    {stats?.rank ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          Rank #{stats.rank} of {stats.total}
                        </span>
                      </>
                    ) : null}
                    {canViewElo && rating != null ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="v2-prof-elo">
                          <b>{formatRating(rating)}</b>
                          <span>Elo</span>
                        </span>
                      </>
                    ) : null}
                  </div>
                )}
                {bio ? <p className="v2-prof-bio">{bio}</p> : null}
              </div>
              {isSelf ? (
                <button
                  type="button"
                  className="btn secondary v2-prof-edit"
                  aria-haspopup="dialog"
                  onClick={() => setEditOpen(true)}
                >
                  Edit profile
                </button>
              ) : null}
            </div>

            <div className="v2-prof-stats">
              <div className="v2-prof-stat is-points">
                <span>Points</span>
                <b>{heroLoading ? <Skeleton width={44} height={22} radius={5} /> : points ?? '—'}</b>
              </div>
              <div className="v2-prof-stat">
                <span>Items</span>
                <b>{heroLoading ? <Skeleton width={28} height={22} radius={5} /> : problemCount}</b>
              </div>
              <div className="v2-prof-stat">
                <span>Reviews</span>
                <b>{heroLoading ? <Skeleton width={32} height={22} radius={5} /> : reviewTotal}</b>
              </div>
              <div className="v2-prof-stat">
                <span>Endorsed</span>
                <b>
                  {heroLoading ? (
                    <Skeleton width={32} height={22} radius={5} />
                  ) : (
                    stats?.badges?.endorsed ?? 0
                  )}
                </b>
              </div>
            </div>
          </section>

          {isSelf && showGrowth && !loading ? (
            <RatingGraph id="profile-growth" history={history} range={range} onRange={setRange} />
          ) : null}

          {/* Review history is part of the workspace record, so a teammate's
              profile has Work and Reviews too. Activity stays personal. */}
          <div className="v2-prof-tabbar" role="tablist">
            {[
              ['problems', 'Work', problemCount],
              ['reviews', 'Reviews', reviewTotal],
              ...(isSelf ? [['activity', 'Activity', null]] : []),
            ].map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                className={tab === key ? 'on' : ''}
                onClick={() => setTab(key)}
              >
                {label}
                {count != null ? <span className="v2-prof-count">{count}</span> : null}
              </button>
            ))}
          </div>

          <div className="v2-prof-body">
            <aside className="v2-prof-side">
              <section className="v2-prof-card">
                <header className="v2-prof-cardhead">Points breakdown</header>
                <div className="v2-prof-breakdown">
                  {breakdown.map((row) => {
                    const active =
                      row.key === 'reviews'
                        ? tab === 'reviews'
                        : tab === 'problems' && stageFilter === row.stage;
                    return (
                      <button
                        key={row.key}
                        type="button"
                        className={active ? 'on' : ''}
                        aria-pressed={active}
                        aria-label={`Filter by ${row.label}`}
                        onClick={() => pickBreakdown(row)}
                      >
                        <span className="v2-prof-pill">
                          {row.label}
                          <span
                            className="v2-prof-mult"
                            title={`${signedPoints(row.weight)} points each`}
                          >
                            {signedPoints(row.weight)}
                          </span>
                        </span>
                        <span className="v2-prof-value">
                          {heroLoading ? (
                            <Skeleton width={18} height={12} radius={4} />
                          ) : (
                            row.count
                          )}
                        </span>
                      </button>
                    );
                  })}
                  <div className="v2-prof-total">
                    <span>Total</span>
                    <b>
                      {heroLoading ? (
                        <Skeleton width={36} height={15} radius={4} />
                      ) : (
                        points ?? '—'
                      )}
                    </b>
                  </div>
                </div>
              </section>
            </aside>

            <main className="v2-prof-card">
              {tab === 'problems' ? (
                <>
                  <header className="v2-prof-cardhead">
                    Submissions
                    <span className="v2-prof-count">
                      {heroLoading ? (
                        <Skeleton width={12} height={10} radius={4} />
                      ) : (
                        workRows.length
                      )}
                    </span>
                  </header>
                  <div className="v2-prof-controls">
                    <label className="v2-prof-search">
                      <Search size={13} strokeWidth={1.8} aria-hidden="true" />
                      <input
                        type="search"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder="Search ID, topic, or LaTeX…"
                        aria-label="Search submissions"
                      />
                    </label>
                    <select
                      aria-label="Stage"
                      value={stageFilter}
                      onChange={(event) => setStageFilter(event.target.value)}
                    >
                      <option value="all">All stages</option>
                      {stageOptions.map((stage) => (
                        <option key={stage} value={stage}>
                          {stage}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Difficulty"
                      value={difficultyFilter}
                      onChange={(event) => setDifficultyFilter(event.target.value)}
                    >
                      <option value="all">All difficulties</option>
                      {difficultyOptions.map((value) => (
                        <option key={value} value={String(value)}>
                          Diff {value}/10
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Sort"
                      value={sortBy}
                      onChange={(event) => setSortBy(event.target.value)}
                    >
                      <option value="newest">Newest first</option>
                      <option value="oldest">Oldest first</option>
                      <option value="difficulty-desc">Hardest first</option>
                      <option value="difficulty-asc">Easiest first</option>
                      <option value="endorsed">Most endorsed</option>
                    </select>
                  </div>
                  {activeFilters.length ? (
                    <div className="v2-prof-filterline" role="status">
                      <span className="v2-prof-filterline__label">Showing</span>
                      {activeFilters.map((filter) => (
                        <button
                          key={filter.key}
                          type="button"
                          className="v2-prof-filterchip"
                          onClick={filter.clear}
                          title={`Remove filter: ${filter.label}`}
                        >
                          {filter.label}
                          <span aria-hidden="true">×</span>
                        </button>
                      ))}
                      {activeFilters.length > 1 ? (
                        <button type="button" className="v2-prof-filterclear" onClick={clearFilters}>
                          Clear all
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  {loading ? (
                    <SkeletonList count={6} label="Loading your work…" />
                  ) : workRows.length ? (
                    workRows.map(renderProblemRow)
                  ) : (
                    <div className="v2-prof-empty">
                      {problems.length
                        ? 'No submissions match these filters.'
                        : 'No work here yet.'}
                    </div>
                  )}
                </>
              ) : null}

              {tab === 'reviews' ? (
                <>
                  <header className="v2-prof-cardhead">
                    Reviews given
                    <span className="v2-prof-count">{isSelf ? reviews.length : reviewTotal}</span>
                  </header>
                  {reviewsState === 'loading' ? (
                    <SkeletonList count={5} label="Loading reviews…" />
                  ) : reviewsState === 'error' ? (
                    <p className="v2-prof-empty">
                      Could not load these reviews.{' '}
                      <button type="button" className="ghost" onClick={loadReviews}>
                        Try again
                      </button>
                    </p>
                  ) : reviews.length === 0 ? (
                    <p className="v2-prof-empty">
                      {isSelf ? (
                        <>
                          No reviews yet. <Link to="/review">Review a problem</Link>.
                        </>
                      ) : (
                        'No reviews recorded.'
                      )}
                    </p>
                  ) : (
                    <div className="v2-prof-reviewlist">
                      {reviews.map((review) => (
                        <ReviewRow
                          key={review.id}
                          review={review}
                          readOnly={!isSelf}
                        />
                      ))}
                    </div>
                  )}
                </>
              ) : null}

              {tab === 'activity' ? (
                <>
                  <header className="v2-prof-cardhead">Activity</header>
                  {loading ? (
                    <SkeletonList count={4} label="Loading profile activity…" />
                  ) : activityEvents.length === 0 ? (
                    <p className="v2-prof-empty">No recent activity.</p>
                  ) : (
                    activityEvents.map((event) => (
                      <div key={event.when + event.text} className="v2-prof-row">
                        <span className="v2-prof-row__main">
                          <span className="v2-prof-row__id">{event.when}</span>
                          <span className="v2-prof-row__stmt">{event.text}</span>
                        </span>
                      </div>
                    ))
                  )}
                </>
              ) : null}
            </main>
          </div>
        </div>
      </div>
      {isSelf ? (
        <EditProfileDialog
          open={editOpen}
          profile={profile || user}
          onClose={() => setEditOpen(false)}
          onSaved={(saved) => {
            // Show the saved name and bio immediately; the reload below is for
            // the derived values, not another trip through the old profile.
            setProfile((current) => (current ? { ...current, ...saved } : current));
            load();
          }}
        />
      ) : null}
    </>
  );
}
