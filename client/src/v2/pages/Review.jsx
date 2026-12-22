import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  ListChecks,
  Search,
  SlidersHorizontal,
  Undo2,
  X,
} from 'lucide-react';
import api from '../../utils/api.js';
import { useAuth } from '../../utils/AuthContext.jsx';
import { useDemo } from '../../utils/DemoContext.jsx';
import LatexEditor from '../../components/latex/LatexEditor.jsx';
import KatexRenderer from '../../components/KatexRenderer.jsx';
import Header from '../shell/Header.jsx';
import TagPill from '../components/TagPill.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { SkeletonRegion } from '../ui/Skeleton.jsx';
import { canSeeSolution, filterProblemForViewer } from '../lib/blindReview.js';
import { formatRating } from '../domain/rating.js';
import { parseProblemParts, formatReviewPartAnswers } from '../../utils/problemParts.js';
import { getProblemStatus } from '../../utils/problemStatus.js';
import { browseText } from '../lib/browseExcerpt.js';
import { previewStatement } from '../../lib/latexPreview.js';
import ReviewRatingFields, {
  RATING_ROWS,
  RATING_VALUES,
  ReviewScorePills,
  reviewScoresFrom,
} from '../components/ReviewRatingFields.jsx';
import { reviewCommentText } from '../lib/reviewText.js';
import { setScoutPageContext } from '../scout/liveContext.js';
import './Review.css';

export { RATING_ROWS, RATING_VALUES };

/* Review is a decision, not a dashboard. One problem, three pieces of
   evidence, one binary verdict. None of the evidence gates the verdict: a
   rough, easy, unoriginal problem can still be endorsed if the reviewer
   believes it belongs in the bank. Nothing here counts a queue or tracks a
   reviewer's activity, because none of that helps anyone review a problem. */

/* The three independent surfaces. They describe the problem, not the author,
   and they are recorded as evidence for calibration rather than summed into a
   score. */
const DEFAULT_TOPICS = ['Algebra', 'Combinatorics', 'Geometry', 'Number Theory'];
const PREFS_KEY = 'prose_review_preferences';

/* The work column is the reviewer's to size: the divider drags, the arrow keys
   nudge it, Home or a double-click restores it, and the choice survives a
   reload. Values are percentages of the desk, clamped so neither the problem
   nor the work side can be squeezed to nothing. */
const PREVIEW_SPLIT_KEY = 'prose_review_preview_split';
// A Needs-work verdict has to tell the author what to change. The server takes
// any non-empty note, so the floor lives here — beside the field, with a live
// count, because a dimmed Submit with no visible reason reads as a broken
// button (that is how the review desk was reported from the demo).
const NOTE_MIN_LENGTH = 8;
const PREVIEW_SPLIT_MIN = 24;
const PREVIEW_SPLIT_MAX = 60;
const PREVIEW_SPLIT_DEFAULT = 46;

const readPreviewSplit = () => {
  if (typeof window === 'undefined') return PREVIEW_SPLIT_DEFAULT;
  try {
    const raw = window.localStorage.getItem(PREVIEW_SPLIT_KEY);
    if (raw !== null && raw !== '') {
      const stored = Number(raw);
      if (Number.isFinite(stored)) {
        return Math.min(PREVIEW_SPLIT_MAX, Math.max(PREVIEW_SPLIT_MIN, stored));
      }
    }
  } catch {
    // Persistence is a convenience; the default split still works.
  }
  return PREVIEW_SPLIT_DEFAULT;
};

/* The work/preview boundary is a second, vertical split. It is a percentage of
   the right column, so the reviewer can hand height to whichever box needs it
   without changing the problem/work width. */
const WORK_HEIGHT_KEY = 'prose_review_work_height';
const WORK_HEIGHT_MIN = 22;
const WORK_HEIGHT_MAX = 78;
const WORK_HEIGHT_DEFAULT = 52;

const readWorkHeight = () => {
  if (typeof window === 'undefined') return WORK_HEIGHT_DEFAULT;
  try {
    const raw = window.localStorage.getItem(WORK_HEIGHT_KEY);
    if (raw !== null && raw !== '') {
      const stored = Number(raw);
      if (Number.isFinite(stored)) {
        return Math.min(WORK_HEIGHT_MAX, Math.max(WORK_HEIGHT_MIN, stored));
      }
    }
  } catch {
    // Persistence is a convenience; the default split still works.
  }
  return WORK_HEIGHT_DEFAULT;
};

/* Kept for the surfaces that still import the older helpers. The desk itself
   no longer sorts, counts, or bands by difficulty unless a reviewer asks. */
export const DIFFICULTY_TIERS = [
  { id: 'novice', label: 'Novice', min: 1, max: 3 },
  { id: 'competitor', label: 'Competitor', min: 4, max: 6 },
  { id: 'expert', label: 'Expert', min: 7, max: 8 },
  { id: 'olympiad', label: 'Olympiad', min: 9, max: 10 },
];

export const DIFFICULTY_BANDS = [
  { id: '', label: 'Difficulty — any', min: 1, max: 10 },
  { id: '1-3', label: 'Introductory (1–3)', min: 1, max: 3 },
  { id: '4-6', label: 'Intermediate (4–6)', min: 4, max: 6 },
  { id: '7-8', label: 'Advanced (7–8)', min: 7, max: 8 },
  { id: '9-10', label: 'Olympiad (9–10)', min: 9, max: 10 },
];

export const RUBRIC_ROWS = RATING_ROWS;
export const RUBRIC_OPTIONS = RATING_VALUES.map((value) => ({ value, label: String(value) }));

export const difficultyOf = (p) => {
  const raw = p?.difficulty ?? p?.quality ?? (p?.rating ? Math.round(Number(p.rating) / 250) : null);
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
};

const clampLevel = (value) => Math.min(10, Math.max(1, Math.round(value)));

const clampElo = (value) =>
  Math.min(ELO_MAX, Math.max(ELO_MIN, Math.round(Number(value) / ELO_STEP) * ELO_STEP));

/* A reviewer's own band is a starting point, not a measurement. It comes from
   the author-facing 1–10 when present, otherwise from their Elo. */
export function reviewerLevel(user) {
  const explicit = Number(user?.difficulty);
  if (Number.isFinite(explicit) && explicit >= 1 && explicit <= 10) return clampLevel(explicit);
  const elo = Number(user?.combinedElo ?? user?.rating ?? user?.eloRating);
  if (Number.isFinite(elo) && elo > 0) return clampLevel(elo / 250);
  return 6;
}

/* The level filter now speaks Elo, the same number the problem header shows.
   Accounts that still only carry the 1–10 band fall back to its old centre. */
export function reviewerRating(user) {
  const elo = Number(user?.combinedElo ?? user?.rating ?? user?.eloRating);
  if (Number.isFinite(elo) && elo > 0) return Math.round(elo);
  return reviewerLevel(user) * 250;
}

export const ELO_MIN = 800;
export const ELO_MAX = 3000;
export const ELO_STEP = 25;
const FULL_ELO = { min: ELO_MIN, max: ELO_MAX };

export const SIMPLE_LEVELS = [
  { id: 'easier', label: 'Easier' },
  { id: 'about', label: 'About your level' },
  { id: 'harder', label: 'Harder' },
];

/* The three simple choices are bands around the reviewer's own Elo. The
   advanced mode edits the same bands directly with two thumbs. */
export function simpleLevelBounds(preset, ownRating = 1500) {
  const own = clampElo(ownRating);
  if (preset === 'easier') {
    return { min: ELO_MIN, max: clampElo(Math.max(ELO_MIN + ELO_STEP, own - 100)) };
  }
  if (preset === 'about') {
    return {
      min: clampElo(Math.max(ELO_MIN, own - 150)),
      max: clampElo(Math.min(ELO_MAX, own + 150)),
    };
  }
  if (preset === 'harder') {
    return { min: clampElo(Math.min(ELO_MAX - ELO_STEP, own + 100)), max: ELO_MAX };
  }
  return { ...FULL_ELO };
}

export function levelBounds(prefs = {}, ownRating = 1500) {
  if (prefs.mode === 'advanced') {
    const min = Number(prefs.ratingMin);
    const max = Number(prefs.ratingMax);
    if (Number.isFinite(min) && Number.isFinite(max)) {
      return { min: clampElo(Math.min(min, max)), max: clampElo(Math.max(min, max)) };
    }
    return { ...FULL_ELO };
  }
  if (prefs.mode === 'simple') {
    return simpleLevelBounds(prefs.preset, ownRating);
  }
  // Legacy saved shapes from before the Elo range existed.
  if (prefs.level === 'below' || prefs.level === 'level' || prefs.level === 'above') {
    return simpleLevelBounds(
      prefs.level === 'below' ? 'easier' : prefs.level === 'level' ? 'about' : 'harder',
      ownRating
    );
  }
  const min = Number(prefs.levelMin);
  const max = Number(prefs.levelMax);
  if (Number.isFinite(min) && Number.isFinite(max)) {
    const ownLevel = clampLevel(ownRating / 250);
    return {
      min: clampElo(ownRating + (min - ownLevel) * 250),
      max: clampElo(ownRating + (max - ownLevel) * 250),
    };
  }
  return { ...FULL_ELO };
}

export const levelPercent = (value) =>
  ((clampElo(value) - ELO_MIN) / (ELO_MAX - ELO_MIN)) * 100;

const formatElo = (value) => Number(value).toLocaleString('en-US');

const EMPTY_PREFS = {
  mode: 'simple',
  preset: '',
  ratingMin: ELO_MIN,
  ratingMax: ELO_MAX,
  topics: [],
  exclude: [],
};

const loadPrefs = (ownRating = 1500) => {
  try {
    const parsed = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object') return { ...EMPTY_PREFS };

    let mode = parsed.mode === 'advanced' ? 'advanced' : 'simple';
    let preset = SIMPLE_LEVELS.some((row) => row.id === parsed.preset) ? parsed.preset : '';
    let ratingMin = Number(parsed.ratingMin);
    let ratingMax = Number(parsed.ratingMax);
    const hasRatingRange = Number.isFinite(ratingMin) && Number.isFinite(ratingMax);

    if (!hasRatingRange) {
      // Old prefs stored a 1–10 band or Below / My level / Above. Preserve
      // the reviewer's scope relative to their own band instead of widening it.
      if (parsed.level === 'below' || parsed.level === 'level' || parsed.level === 'above') {
        mode = 'simple';
        preset = parsed.level === 'below' ? 'easier' : parsed.level === 'level' ? 'about' : 'harder';
        const bounds = simpleLevelBounds(preset, ownRating);
        ratingMin = bounds.min;
        ratingMax = bounds.max;
      } else {
        const oldMin = Number(parsed.levelMin);
        const oldMax = Number(parsed.levelMax);
        if (Number.isFinite(oldMin) && Number.isFinite(oldMax) && (oldMin > 1 || oldMax < 10)) {
          mode = 'advanced';
          preset = '';
          const ownLevel = clampLevel(ownRating / 250);
          ratingMin = ownRating + (oldMin - ownLevel) * 250;
          ratingMax = ownRating + (oldMax - ownLevel) * 250;
        } else {
          mode = 'simple';
          preset = '';
        }
      }
    }

    return {
      mode,
      preset,
      ratingMin: Number.isFinite(ratingMin) ? clampElo(ratingMin) : ELO_MIN,
      ratingMax: Number.isFinite(ratingMax) ? clampElo(ratingMax) : ELO_MAX,
      // Old prefs only filtered by tags when `onlyTopics` was on; new prefs
      // always mean "draw from these" when a tag is selected.
      topics:
        Array.isArray(parsed.topics) && parsed.onlyTopics !== false
          ? parsed.topics.filter((t) => typeof t === 'string')
          : [],
      exclude: Array.isArray(parsed.exclude) ? parsed.exclude.filter((t) => typeof t === 'string') : [],
    };
  } catch {
    return { ...EMPTY_PREFS };
  }
};

const savePrefs = (prefs) => {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Preferences are local convenience; a blocked store must not block review.
  }
};

/* The problem a reviewer is on survives leaving the page. Entering Review from
   the rail lands on /review without an id, which used to mean the oldest item
   and forced everyone to re-skip what they had already passed. */
const lastReviewKey = (userId) => (userId ? `prose:review:last:${userId}` : '');

const readLastReviewProblem = (userId) => {
  const key = lastReviewKey(userId);
  if (!key) return '';
  try {
    return String(window.localStorage.getItem(key) || '');
  } catch {
    return '';
  }
};

const saveLastReviewProblem = (userId, problemId) => {
  const key = lastReviewKey(userId);
  if (!key) return;
  try {
    if (problemId) window.localStorage.setItem(key, String(problemId));
    else window.localStorage.removeItem(key);
  } catch {
    // Remembering the place is convenience; a blocked store must not block review.
  }
};

/* A new pass through the queue gets a new order. Lap zero keeps the oldest-first
   promise; each later lap is a deterministic shuffle seeded for this reviewer,
   so the same skipped problems do not come back in the same sequence. */
const reviewLapKey = (userId) => (userId ? `prose:review:lap:${userId}` : '');

const readReviewLap = (userId) => {
  const key = reviewLapKey(userId);
  if (!key) return 0;
  try {
    const value = Math.floor(Number(window.sessionStorage.getItem(key)));
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
};

const saveReviewLap = (userId, lap) => {
  const key = reviewLapKey(userId);
  if (!key) return;
  try {
    window.sessionStorage.setItem(key, String(Math.max(0, Math.floor(Number(lap) || 0))));
  } catch {
    // The lap still works without storage.
  }
};

const hashSeed = (value) => {
  let hash = 2166136261;
  const text = String(value);
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

export const reviewLapSeed = (userId, lap) =>
  lap > 0 ? hashSeed(`${userId || 'reviewer'}:lap:${lap}`) : 0;

export function shuffleReviewQueue(problems, seed = 0) {
  const list = [...(problems || [])];
  if (!list.length || !seed) return list;
  let state = seed >>> 0;
  const nextRandom = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  for (let index = list.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(nextRandom() * (index + 1));
    [list[index], list[swap]] = [list[swap], list[index]];
  }
  return list;
}

const topicsOf = (p) => (Array.isArray(p?.topics) ? p.topics : p?.topic ? [p.topic] : []);
const lower = (value) => String(value || '').toLowerCase();

/* Never-show wins over everything. Selected include tags now always mean
   "draw from these", so there is no second switch to explain. */
export function matchesPreferences(problem, prefs = {}, ownRating = 1500) {
  if (!problem) return false;
  const topics = topicsOf(problem).map(lower);
  if ((prefs.exclude || []).some((topic) => topics.includes(lower(topic)))) return false;

  if ((prefs.topics || []).length) {
    const selected = prefs.topics.map(lower);
    if (!topics.some((topic) => selected.includes(topic))) return false;
  }

  const bounds = levelBounds(prefs, ownRating);
  if (bounds.min > ELO_MIN || bounds.max < ELO_MAX) {
    const rating = Number(problem?.rating ?? problem?.eloRating ?? problem?.combinedElo);
    if (Number.isFinite(rating) && rating > 0 && (rating < bounds.min || rating > bounds.max)) {
      return false;
    }
  }

  return true;
}

export function filterReviewQueue(queue, { prefs = {}, ownRating = 1500 } = {}) {
  return (queue || []).filter((problem) => matchesPreferences(problem, prefs, ownRating));
}

const submittedOf = (p) => new Date(p?.submittedAt || p?.createdAt || 0).getTime() || 0;

/* Oldest first: a queue is a promise to an author, so waiting is the only
   ordering the desk applies on its own. */
export function sortReviewQueue(problems) {
  return [...(problems || [])].sort((a, b) => submittedOf(a) - submittedOf(b));
}

export function pickBestProblem(queue) {
  return sortReviewQueue(queue)[0] || null;
}

export const REVIEW_SORT_OPTIONS = [{ id: 'oldest', label: 'Oldest first' }];

const reviewDraftKey = (userId, problemId) =>
  userId && problemId ? `prose:review:${userId}:${problemId}` : null;

const readReviewDraft = (key) => {
  if (!key) return null;
  try {
    const parsed = JSON.parse(sessionStorage.getItem(key) || 'null');
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
};

const DEMO_QUEUE = [
  {
    id: 'ML-0026',
    displayId: 'ML-0026',
    latex: 'In triangle $ABC$, $AB = 13$, $BC = 14$, and $CA = 15$. The incircle touches $BC$ at $X$. Find $BX \\cdot XC$.',
    authorId: 'maya',
    author: { firstName: 'Maya', lastName: 'Lin', initials: 'ML' },
    rating: 1672,
    difficulty: 6,
    topics: ['Geometry'],
    submittedAt: '2026-10-30',
    solution: 'The semiperimeter is $21$, so $BX = s-b = 7$ and $XC = s-c = 6$. Thus $BX \\cdot XC = 42$.',
    answer: '42',
  },
  {
    id: 'CP-0031',
    displayId: 'CP-0031',
    latex: 'Let $p$ be an odd prime. Find all positive integers $n$ such that $\\varphi(n)=p-1$.',
    authorId: 'chloe',
    author: { firstName: 'Chloe', lastName: 'Park', initials: 'CP' },
    rating: 1742,
    difficulty: 7,
    topics: ['Number Theory'],
    submittedAt: '2026-10-28',
    solution: 'The only solutions are $n=p$ and $n=2p$.',
    answer: '$p$ and $2p$',
  },
  {
    id: 'AU-0014',
    displayId: 'AU-0014',
    latex: 'Two weights $a$ and $b$ satisfy $3a + 2b = 31$ and $a + 2b = 13$. Find $a^{2} + 3ab - b$.',
    authorId: 'akilan',
    author: { firstName: 'Akilan', lastName: 'Paramasivam', initials: 'AP' },
    rating: 1518,
    difficulty: 4,
    topics: ['Algebra'],
    submittedAt: '2026-10-27',
    solution: 'From $a+2b=13$, $a=13-2b$. Then $b=2$, $a=9$, so $133$.',
    answer: '133',
  },
];

function firstLine(p) {
  const raw = p?.title || p?.latex || '';
  return String(raw).split('\n')[0];
}


function mapApiRow(p) {
  return {
    id: p.displayId || p.id,
    displayId: p.displayId || p.id,
    problemId: p.id,
    title: firstLine(p),
    latex: p.latex || p.title || '',
    authorId: p.authorId || p.author?.id,
    author: p.author || { firstName: 'Author', initials: '??' },
    rating: p.rating ?? p.eloRating ?? p.combinedElo ?? 1500,
    difficulty: p.difficulty ?? (p.rating ? Math.round(p.rating / 250) : 5),
    topics: p.topics || (p.topic ? [p.topic] : []),
    stage: p.stage || getProblemStatus(p, p.feedbacks),
    submittedAt: p.submittedAt || p.createdAt || p.updatedAt,
    latestRevisionId: p.latestRevisionId || null,
    latestVersion: p.latestVersion ?? null,
    solution: p.solution || p.solutionLatex || null,
    answer: p.answer || p.answerKey || null,
    notes: p.notes || '',
  };
}

function useElapsed(initial = 0, paused = false) {
  const [secs, setSecs] = useState(initial);
  useEffect(() => {
    if (paused) return undefined;
    const t = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [paused]);
  return `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
}

/* ── Preferences ───────────────────────────────────────────────────── */

/* A single dropdown search field with multi-select. Nothing is listed until
   the reviewer opens it, so the sheet stays short regardless of tag count. */
function TagSelect({ id, label, placeholder, topics, selected, onChange }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    const focusTimer = setTimeout(() => inputRef.current?.focus(), 0);
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const q = query.trim().toLowerCase();
  const visible = q ? topics.filter((topic) => lower(topic).includes(q)) : topics;
  const toggle = (topic) =>
    onChange(selected.includes(topic) ? selected.filter((item) => item !== topic) : [...selected, topic]);

  return (
    <div className="v2-tagselect" ref={rootRef}>
      <div
        className={`v2-tagselect__control${open ? ' is-open' : ''}`}
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-menu`}
        aria-haspopup="listbox"
        aria-label={label}
        tabIndex={0}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            setOpen((value) => !value);
          }
        }}
      >
        {selected.length ? (
          selected.map((topic) => (
            <TagPill key={topic} tag={topic} className="v2-tagselect__chip">
              {topic}
              <button
                type="button"
                aria-label={`Remove ${topic}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onChange(selected.filter((item) => item !== topic));
                }}
              >
                <X size={10} strokeWidth={2.2} aria-hidden="true" />
              </button>
            </TagPill>
          ))
        ) : (
          <span className="v2-tagselect__placeholder">{placeholder}</span>
        )}
        <ChevronDown size={13} strokeWidth={1.8} className="v2-tagselect__chevron" aria-hidden="true" />
      </div>

      {open ? (
        <div className="v2-tagselect__menu" id={`${id}-menu`}>
          <label className="v2-tagselect__search">
            <Search size={12} strokeWidth={1.8} aria-hidden="true" />
            <input
              ref={inputRef}
              type="text"
              role="searchbox"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search tags"
              aria-label={`Search ${label.toLowerCase()}`}
            />
            {query ? (
              <button
                type="button"
                className="ib"
                aria-label="Clear tag search"
                onClick={() => setQuery('')}
              >
                <X size={11} strokeWidth={1.8} />
              </button>
            ) : null}
          </label>
          <div className="v2-tagselect__list" role="listbox" aria-label={label} aria-multiselectable="true">
            {visible.map((topic) => {
              const on = selected.includes(topic);
              return (
                <button
                  key={topic}
                  type="button"
                  role="option"
                  aria-selected={on}
                  className={`v2-tagselect__option${on ? ' on' : ''}`}
                  onClick={() => toggle(topic)}
                >
                  <span className="v2-tagselect__check" aria-hidden="true">
                    {on ? <Check size={11} strokeWidth={2.4} /> : null}
                  </span>
                  {topic}
                </button>
              );
            })}
            {!visible.length ? (
              <p className="v2-tagselect__none">No tag matches “{query.trim()}”.</p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function PreferencesSheet({ open, prefs, topics, ownRating = 1500, onSave, onClose }) {
  const panelRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // Edits are a draft: the problem underneath cannot change while it is open.
  const [draft, setDraft] = useState(() => {
    const bounds = levelBounds(prefs, ownRating);
    return {
      mode: prefs.mode === 'advanced' ? 'advanced' : 'simple',
      preset: prefs.preset || '',
      ratingMin: bounds.min,
      ratingMax: bounds.max,
      topics: [...(prefs.topics || [])],
      exclude: [...(prefs.exclude || [])],
    };
  });

  useEffect(() => {
    if (!open) return undefined;
    const previouslyFocused = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event) => {
      if (event.key === 'Escape') closeRef.current?.();
    };
    document.addEventListener('keydown', onKey);
    panelRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  const chooseMode = (mode) => {
    setDraft((current) => {
      if (current.mode === mode) return current;
      if (mode === 'advanced') {
        const bounds = simpleLevelBounds(current.preset, ownRating);
        return { ...current, mode, ratingMin: bounds.min, ratingMax: bounds.max };
      }
      return { ...current, mode };
    });
  };

  const resetDraft = () => {
    setDraft({
      mode: 'simple',
      preset: '',
      ratingMin: ELO_MIN,
      ratingMax: ELO_MAX,
      topics: [],
      exclude: [],
    });
  };

  const savedMode = prefs.mode === 'advanced' ? 'advanced' : 'simple';
  const savedBounds = levelBounds(prefs, ownRating);
  const levelDirty =
    draft.mode !== savedMode ||
    (draft.mode === 'advanced'
      ? draft.ratingMin !== savedBounds.min || draft.ratingMax !== savedBounds.max
      : draft.preset !== (prefs.preset || ''));
  const dirty =
    levelDirty ||
    draft.topics.length !== (prefs.topics || []).length ||
    draft.topics.some((topic) => !(prefs.topics || []).includes(topic)) ||
    draft.exclude.length !== (prefs.exclude || []).length ||
    draft.exclude.some((topic) => !(prefs.exclude || []).includes(topic));

  const dialog = (
    <div
      className="v2-review-modal"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="v2-review-prefs"
        role="dialog"
        aria-modal="true"
        aria-labelledby="review-filters-title"
        tabIndex={-1}
        ref={panelRef}
      >
        <div className="v2-review-prefs__head">
          <div>
            <h2 id="review-filters-title" className="v2-review-prefs__title">Filters</h2>
            <p className="v2-review-prefs__sub">Saved for this browser. Nothing changes until you save.</p>
          </div>
          <button type="button" className="ib" aria-label="Close filters" onClick={onClose}>
            <X size={14} strokeWidth={1.8} />
          </button>
        </div>

        <div className="v2-review-prefs__body">
          <section className="v2-review-prefs__group">
            <div className="v2-review-prefs__label">
              <span className="k">Level</span>
              <div className="seg v2-review-prefs__mode" role="group" aria-label="Level mode">
                <button
                  type="button"
                  className={draft.mode === 'simple' ? 'on' : ''}
                  aria-pressed={draft.mode === 'simple'}
                  onClick={() => chooseMode('simple')}
                >
                  Simple
                </button>
                <button
                  type="button"
                  className={draft.mode === 'advanced' ? 'on' : ''}
                  aria-pressed={draft.mode === 'advanced'}
                  onClick={() => chooseMode('advanced')}
                >
                  Advanced
                </button>
              </div>
            </div>
            {draft.mode === 'simple' ? (
              <div className="seg v2-review-prefs__simple" role="group" aria-label="Level">
                {SIMPLE_LEVELS.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    className={draft.preset === row.id ? 'on' : ''}
                    aria-pressed={draft.preset === row.id}
                    onClick={() =>
                      setDraft((current) => ({
                        ...current,
                        preset: current.preset === row.id ? '' : row.id,
                      }))
                    }
                  >
                    {row.label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="v2-level" role="group" aria-label="Elo range">
                <div className="v2-level__head">
                  <span className="v2-level__value">
                    {formatElo(draft.ratingMin)}–{formatElo(draft.ratingMax)}
                  </span>
                  <span className="v2-level__you">
                    <i aria-hidden="true" /> You · {formatElo(ownRating)}
                  </span>
                </div>
                <div className="v2-level__track">
                  <span className="v2-level__rail" aria-hidden="true" />
                  <span
                    className="v2-level__fill"
                    aria-hidden="true"
                    style={{
                      left: `${levelPercent(draft.ratingMin)}%`,
                      right: `${100 - levelPercent(draft.ratingMax)}%`,
                    }}
                  />
                  <span
                    className="v2-level__marker"
                    aria-hidden="true"
                    style={{ left: `${levelPercent(ownRating)}%` }}
                    title={`Your rating: ${formatElo(ownRating)}`}
                  />
                  <input
                    type="range"
                    min={ELO_MIN}
                    max={ELO_MAX}
                    step={ELO_STEP}
                    value={draft.ratingMin}
                    aria-label="Lowest Elo"
                    onChange={(event) => {
                      const next = Number(event.target.value);
                      setDraft((current) => ({
                        ...current,
                        ratingMin: Math.min(next, current.ratingMax),
                      }));
                    }}
                  />
                  <input
                    type="range"
                    min={ELO_MIN}
                    max={ELO_MAX}
                    step={ELO_STEP}
                    value={draft.ratingMax}
                    aria-label="Highest Elo"
                    onChange={(event) => {
                      const next = Number(event.target.value);
                      setDraft((current) => ({
                        ...current,
                        ratingMax: Math.max(next, current.ratingMin),
                      }));
                    }}
                  />
                </div>
                <div className="v2-level__scale" aria-hidden="true">
                  <span>{formatElo(ELO_MIN)}</span>
                  <span>{formatElo(ELO_MAX)}</span>
                </div>
              </div>
            )}
          </section>

          <section className="v2-review-prefs__group">
            <div className="v2-review-prefs__label">
              <span className="k">Include tags</span>
            </div>

            <TagSelect
              id="review-include-tags"
              label="Include tags"
              placeholder="Search tags"
              topics={topics}
              selected={draft.topics}
              onChange={(next) => setDraft((current) => ({ ...current, topics: next }))}
            />
          </section>

          <section className="v2-review-prefs__group">
            <div className="v2-review-prefs__label">
              <span className="k">Never show</span>
            </div>

            <TagSelect
              id="review-exclude-tags"
              label="Never show"
              placeholder="Search tags to skip"
              topics={topics}
              selected={draft.exclude}
              onChange={(next) => setDraft((current) => ({ ...current, exclude: next }))}
            />
          </section>
        </div>

        <footer className="v2-review-prefs__foot">
          <button type="button" className="btn secondary" onClick={resetDraft}>
            Reset
          </button>
          <span className="v2-review-prefs__spacer" />
          <button type="button" className="ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={!dirty} onClick={() => onSave({ ...draft, level: '' })}>
            Save filters
          </button>
        </footer>
      </div>
    </div>
  );

  return createPortal(dialog, document.body);
}

/* ── Browse ────────────────────────────────────────────────────────── */

function BrowseDialog({ rows, onPick, onClose }) {
  const [query, setQuery] = useState('');
  const [topic, setTopic] = useState('');
  const [stage, setStage] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const topicOptions = useMemo(
    () => [...new Set(rows.flatMap((row) => topicsOf(row)))].sort(),
    [rows]
  );
  const stageOptions = useMemo(
    () => [...new Set(rows.map((row) => row.stage).filter(Boolean))].sort(),
    [rows]
  );

  /* Search and the three pickers narrow the same list; none of them leaves the
     scope the reviewer is already in. */
  const hits = useMemo(() => {
    const q = query.trim().toLowerCase();
    const band = DIFFICULTY_BANDS.find((row) => row.id === difficulty) || null;
    return rows.filter((row) => {
      if (topic && !topicsOf(row).includes(topic)) return false;
      if (stage && String(row.stage || '') !== stage) return false;
      if (band) {
        const level = difficultyOf(row);
        if (level == null || level < band.min || level > band.max) return false;
      }
      if (!q) return true;
      return (
        lower(row.displayId).includes(q) ||
        lower(browseText(row.latex)).includes(q) ||
        topicsOf(row).some((item) => lower(item).includes(q)) ||
        lower(row.stage).includes(q)
      );
    });
  }, [rows, query, topic, stage, difficulty]);

  const filtering = Boolean(query.trim() || topic || stage || difficulty);
  const clearFilters = () => {
    setQuery('');
    setTopic('');
    setStage('');
    setDifficulty('');
    inputRef.current?.focus();
  };

  const dialog = (
    <div
      className="v2-review-browse"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="v2-review-browse__panel" role="dialog" aria-modal="true" aria-label="Browse problems">
        <div className="v2-review-browse__search">
          <Search size={14} strokeWidth={1.8} aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by ID, statement, or tag"
            aria-label="Search problems"
          />
          <button type="button" className="ib" aria-label="Close browse" onClick={onClose}>
            <X size={14} strokeWidth={1.8} />
          </button>
        </div>

        <div className="v2-review-browse__filters">
          <select value={topic} onChange={(event) => setTopic(event.target.value)} aria-label="Filter by tag">
            <option value="">All tags</option>
            {topicOptions.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>

          <select value={stage} onChange={(event) => setStage(event.target.value)} aria-label="Filter by stage">
            <option value="">All stages</option>
            {stageOptions.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>

          <select
            value={difficulty}
            onChange={(event) => setDifficulty(event.target.value)}
            aria-label="Filter by difficulty"
          >
            <option value="">All difficulty</option>
            {DIFFICULTY_BANDS.filter((band) => band.id).map((band) => (
              <option key={band.id} value={band.id}>
                {band.label}
              </option>
            ))}
          </select>

          {filtering ? (
            <button type="button" className="link" onClick={clearFilters}>
              Clear
            </button>
          ) : null}

          <span className="count" aria-live="polite">
            {hits.length} of {rows.length}
          </span>
        </div>

        <div className="v2-review-browse__list">
          {hits.map((row) => {
            const elo = Number(row.rating ?? row.eloRating);
            const level = difficultyOf(row);
            const excerpt = previewStatement(row.latex || row.title);
            return (
              <button key={row.id} type="button" className="v2-review-browse__row" onClick={() => onPick(row)}>
                <span className="v2-review-browse__meta">
                  <span className="code">{row.displayId}</span>
                  {topicsOf(row).map((item) => (
                    <span className="tag" key={item}>
                      {item}
                    </span>
                  ))}
                  {row.stage ? <span className="stage">{row.stage}</span> : null}
                  {level != null ? <span className="level">Difficulty {level}/10</span> : null}
                  {Number.isFinite(elo) && elo > 0 ? <span className="elo">ELO {formatRating(elo)}</span> : null}
                </span>
                <span className="stmt">
                  {excerpt ? (
                    <KatexRenderer latex={excerpt} preview />
                  ) : (
                    <span className="muted">Diagram-only statement</span>
                  )}
                </span>
              </button>
            );
          })}
          {!hits.length ? <p className="v2-review-browse__empty">Nothing in this scope matches.</p> : null}
        </div>
      </div>
    </div>
  );

  return createPortal(dialog, document.body);
}

/* ── Work & verdict ────────────────────────────────────────────────── */

const verdictOfReview = (review) => (review?.isEndorsement ? 'endorse' : 'work');

function WorkView({ problem, userId, seeSolutions, focusEdit = false, onSkip, onBrowse, onPrevious, canPrevious, prefs, topics, ownRating = 1500, onPrefsSave }) {
  const pid = problem.problemId || problem.id;
  const navigate = useNavigate();
  const draftKey = reviewDraftKey(userId, pid);
  const [initialDraft] = useState(() => readReviewDraft(draftKey));

  const [phase, setPhase] = useState('solve');
  const [work, setWork] = useState(() => (typeof initialDraft?.work === 'string' ? initialDraft.work : ''));
  const [answer, setAnswer] = useState(() => (typeof initialDraft?.answer === 'string' ? initialDraft.answer : ''));
  const [images, setImages] = useState(() => (Array.isArray(initialDraft?.images) ? initialDraft.images : []));
  const [error, setError] = useState('');
  const [reloadError, setReloadError] = useState('');
  const [storageError, setStorageError] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [attemptId, setAttemptId] = useState(null);
  const [score, setScore] = useState(null);
  const [isArithmetic, setIsArithmetic] = useState(false);
  const [gradeSummary, setGradeSummary] = useState('');
  const [attemptSnapshot, setAttemptSnapshot] = useState(null);
  const [gradeSaving, setGradeSaving] = useState(false);
  const [gradeError, setGradeError] = useState('');

  const [detail, setDetail] = useState(null);
  const detailRequestRef = useRef(0);
  const [myReview, setMyReview] = useState(null);
  const [reviewNotice, setReviewNotice] = useState('');
  const [showPrevious, setShowPrevious] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editComment, setEditComment] = useState('');
  const [editVerdict, setEditVerdict] = useState(null);
  const [editRatings, setEditRatings] = useState({});
  const [leaveTarget, setLeaveTarget] = useState('');
  const autoEditRef = useRef(false);
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const [confirmRevert, setConfirmRevert] = useState(false);
  const [reverting, setReverting] = useState(false);
  const [revertError, setRevertError] = useState('');

  // The decision.
  const [verdict, setVerdict] = useState(null); // 'endorse' | 'work'
  const [comment, setComment] = useState(() => (typeof initialDraft?.feedback === 'string' ? initialDraft.feedback : ''));
  const [ratings, setRatings] = useState(() => (initialDraft?.ratings && typeof initialDraft.ratings === 'object' ? initialDraft.ratings : {}));

  const [prefsOpen, setPrefsOpen] = useState(false);

  // Split between the problem column and the work column; see PREVIEW_SPLIT_KEY.
  const [previewSplit, setPreviewSplit] = useState(readPreviewSplit);
  const [resizingSplit, setResizingSplit] = useState(false);
  const splitRef = useRef(null);

  // Split between the work editor and its preview; see WORK_HEIGHT_KEY.
  const [workHeight, setWorkHeight] = useState(readWorkHeight);
  const workStackRef = useRef(null);
  // The editor is the last block in a long scroll; opening it must bring it
  // into view instead of leaving the reader at the solution.
  const mineEditRef = useRef(null);

  // Hundredths of a percent are sub-pixel at desk widths: continuous to the
  // eye, without keeping fifteen decimal places in state or storage.
  const clampPreviewSplit = (value) =>
    Math.round(Math.min(PREVIEW_SPLIT_MAX, Math.max(PREVIEW_SPLIT_MIN, value)) * 100) / 100;

  const persistPreviewSplit = (value) => {
    try {
      window.localStorage.setItem(PREVIEW_SPLIT_KEY, String(Math.round(value * 100) / 100));
    } catch {
      // Persistence is a convenience; the split still works without it.
    }
  };

  const rememberPreviewSplit = (value) => {
    const next = clampPreviewSplit(value);
    setPreviewSplit(next);
    persistPreviewSplit(next);
  };

  const beginPreviewDrag = (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    const split = splitRef.current;
    if (!split) return;
    event.preventDefault();
    const rect = split.getBoundingClientRect();
    if (!rect.width) return;
    let latest = previewSplit;
    const move = (moveEvent) => {
      // The divider follows the pointer, so measure the work column from the
      // right edge of the desk. Keep fractional percentages: rounding to whole
      // steps made the line jump several pixels per pointer move.
      latest = clampPreviewSplit(((rect.right - moveEvent.clientX) / rect.width) * 100);
      setPreviewSplit(latest);
    };
    const stop = () => {
      setPreviewSplit(latest);
      persistPreviewSplit(latest);
      setResizingSplit(false);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    setResizingSplit(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  const onPreviewSplitKeyDown = (event) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      rememberPreviewSplit(previewSplit + 2);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      rememberPreviewSplit(previewSplit - 2);
    } else if (event.key === 'Home') {
      event.preventDefault();
      rememberPreviewSplit(PREVIEW_SPLIT_DEFAULT);
    }
  };

  const rememberWorkHeight = (value) => {
    const next = Math.min(WORK_HEIGHT_MAX, Math.max(WORK_HEIGHT_MIN, Math.round(value)));
    setWorkHeight(next);
    try {
      window.localStorage.setItem(WORK_HEIGHT_KEY, String(next));
    } catch {
      // Persistence is a convenience; the split still works without it.
    }
  };

  const beginWorkDrag = (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    const stack = workStackRef.current;
    if (!stack) return;
    event.preventDefault();
    const rect = stack.getBoundingClientRect();
    if (!rect.height) return;
    const move = (moveEvent) => {
      rememberWorkHeight(((moveEvent.clientY - rect.top) / rect.height) * 100);
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  const onWorkHeightKeyDown = (event) => {
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      rememberWorkHeight(workHeight - 2);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      rememberWorkHeight(workHeight + 2);
    } else if (event.key === 'Home') {
      event.preventDefault();
      rememberWorkHeight(WORK_HEIGHT_DEFAULT);
    }
  };

  const timer = useElapsed(initialDraft?.elapsed || 0, phase === 'verdict');
  const multipart = useMemo(() => parseProblemParts(problem), [problem]);

  const [partAnswers, setPartAnswers] = useState(() => {
    if (initialDraft?.partAnswers && Object.keys(initialDraft.partAnswers).length) return initialDraft.partAnswers;
    if (multipart?.parts?.length) return Object.fromEntries(multipart.parts.map((p) => [p.label, '']));
    return {};
  });

  const hasSubmittedAttempt = phase !== 'solve';
  const visible = useMemo(
    () =>
      filterProblemForViewer(problem, {
        userId,
        hasSubmittedAttempt,
        inReviewSession: true,
        seeSolutions,
      }),
    [problem, userId, hasSubmittedAttempt, seeSolutions]
  );

  const revealed = canSeeSolution({
    userId,
    problem,
    hasSubmittedAttempt,
    inReviewSession: true,
    seeSolutions,
  });

  const source = detail || problem;

  // Restore a saved attempt from the server.
  useEffect(() => {
    let cancelled = false;
    setReloadError('');
    api
      .get(`/feedback/attempts/mine/${encodeURIComponent(pid)}`)
      .then(({ data }) => {
        if (cancelled || !data?.attemptId) return;
        setAttemptId(data.attemptId);
        const restoredWork = typeof data.work === 'string' ? data.work : '';
        const restoredAnswer = typeof data.answer === 'string' ? data.answer : '';
        setWork(restoredWork);
        setAnswer(restoredAnswer);
        setAttemptSnapshot({ work: restoredWork, answer: restoredAnswer });
        setScore(data.score ?? null);
        if (data.summary) setGradeSummary(data.summary);
        setIsArithmetic(Boolean(data.isArithmeticError || (data.score != null && data.score >= 0.5 && data.score < 0.95)));
        setPhase('verdict');
      })
      .catch(() => {
        if (!cancelled) setReloadError("Couldn't check your saved attempt. Your work is still here; reload to try again.");
      });
    return () => {
      cancelled = true;
    };
  }, [pid]);

  // The author's solution and any verdict already filed here. This runs on
  // mount so View review can open a filed review even when there is no recorded
  // attempt (the review came from the problem page or the profile, not the
  // queue). Without it the page fell back to a fresh work screen.
  useEffect(() => {
    let cancelled = false;
    const requestId = ++detailRequestRef.current;

    api
      .get(`/problems/${encodeURIComponent(pid)}`)
      .then(({ data }) => {
        if (!cancelled && detailRequestRef.current === requestId && data && !Array.isArray(data)) {
          setDetail(data);
        }
      })
      .catch(() => {});

    api
      .get(`/feedback/problem/${encodeURIComponent(pid)}`)
      .then(({ data }) => {
        if (cancelled || !Array.isArray(data)) return;
        const mine = data.find(
          (row) =>
            String(row.userId ?? row.reviewer?.id ?? row.user?.id) === String(userId)
        );
        if (mine) {
          setMyReview(mine);
          setEditComment(reviewCommentText(mine.feedback || mine.comment || ''));
          setEditVerdict(verdictOfReview(mine));
          setEditRatings(mine.ratings && typeof mine.ratings === 'object' ? mine.ratings : {});
          setPhase('verdict');
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [pid, userId]);

  // Session draft autosave.
  useEffect(() => {
    if (!draftKey || phase === 'grading') return;
    try {
      sessionStorage.setItem(
        draftKey,
        JSON.stringify({ work, answer, partAnswers, images, feedback: comment, ratings })
      );
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [draftKey, phase, work, answer, partAnswers, images, comment, ratings]);

  const effectiveAnswer = multipart?.parts?.length
    ? formatReviewPartAnswers(multipart.parts, partAnswers)
    : answer;
  const submittedWork = attemptSnapshot ? attemptSnapshot.work : work;
  const submittedAnswer = attemptSnapshot ? attemptSnapshot.answer : effectiveAnswer;

  const canSubmitWork = Boolean(work.trim() && effectiveAnswer.trim());

  const clearDraft = () => {
    try {
      if (draftKey) sessionStorage.removeItem(draftKey);
    } catch {
      // A blocked store must not block skip or filing.
    }
  };

  const discardAttempt = async ({ keepWork = false } = {}) => {
    if (!attemptId) return { ok: true };
    if (myReview) {
      return { ok: false, message: 'Your review is already filed, so this attempt can no longer be discarded.' };
    }
    setReverting(true);
    setRevertError('');
    try {
      await api.delete(`/feedback/attempts/${encodeURIComponent(attemptId)}`);
      setAttemptId(null);
      setAttemptSnapshot(null);
      setScore(null);
      setGradeError('');
      setConfirmRevert(false);
      setPhase('solve');
      if (!keepWork) {
        setWork('');
        setAnswer('');
        setPartAnswers(
          multipart?.parts?.length
            ? Object.fromEntries(multipart.parts.map((part) => [part.label, '']))
            : {}
        );
        setImages([]);
      }
      return { ok: true };
    } catch (err) {
      const code = err?.response?.data?.error?.code;
      const message =
        code === 'REVIEW_ALREADY_SUBMITTED'
          ? 'Your review is already filed, so this attempt can no longer be discarded.'
          : "Couldn't discard this attempt. It is still saved; try again in a moment.";
      setRevertError(message);
      return { ok: false, message };
    } finally {
      setReverting(false);
    }
  };

  const revertToSolve = async () => {
    const result = await discardAttempt({ keepWork: true });
    if (!result.ok) setConfirmRevert(true);
  };

  const skipWithoutSaving = async () => {
    setError('');
    clearDraft();
    if (attemptId && !myReview) {
      const result = await discardAttempt();
      if (!result.ok) {
        setError(result.message);
        return;
      }
    }
    onSkip();
  };

  const applyGrade = async (gradeValue) => {
    if (!attemptId || gradeSaving) return;
    setGradeSaving(true);
    setGradeError('');
    try {
      const isCorrect = Boolean(gradeValue);
      const payload = { correct: isCorrect };
      const { data } = await api.patch(`/feedback/attempts/${encodeURIComponent(attemptId)}/grade`, payload);
      const nextScore = typeof data?.score === 'number' ? data.score : (isCorrect ? 1 : 0);
      const nextIsArith = Boolean(data?.isArithmeticError);
      setScore(nextScore);
      setIsArithmetic(nextIsArith);
      if (data?.summary) setGradeSummary(data.summary);
    } catch {
      setGradeError("Couldn't change the grade. Try again in a moment.");
    } finally {
      setGradeSaving(false);
    }
  };

  const submitWork = async () => {
    if (!canSubmitWork || phase === 'grading') return;
    setPhase('grading');
    setError('');
    try {
      const res = await api.post(`/feedback/${pid}/attempt`, {
        work,
        answer: effectiveAnswer,
        images,
      });
      const data = res?.data || {};
      if (!data.attemptId) throw new Error('Attempt acknowledgement missing');
      setAttemptId(data.attemptId);
      setAttemptSnapshot({ work, answer: effectiveAnswer });
      setScore(data.score ?? null);
      setConfirmRevert(false);
      setRevertError('');
      if (data.summary) setGradeSummary(data.summary);
      setIsArithmetic(Boolean(data.isArithmeticError || (data.score != null && data.score >= 0.5 && data.score < 0.95)));
      const detailRequestId = ++detailRequestRef.current;
      try {
        const { data: refreshedDetail } = await api.get(`/problems/${encodeURIComponent(pid)}`);
        if (
          detailRequestRef.current === detailRequestId &&
          refreshedDetail &&
          !Array.isArray(refreshedDetail)
        ) {
          setDetail(refreshedDetail);
          setReloadError('');
        }
      } catch {
        if (detailRequestRef.current === detailRequestId) {
          setReloadError("Your work was saved, but the official solution and answer key couldn't load. Reload to try again.");
        }
      }
      setPhase('verdict');
    } catch (err) {
      const code = err?.response?.data?.error?.code;
      const msg =
        err?.response?.data?.error?.message ||
        (typeof err?.response?.data?.error === 'string' ? err?.response?.data?.error : '');
      setError(
        code === 'ATTEMPT_ALREADY_RECORDED'
          ? 'You already recorded an attempt for this problem. Reload to see its grade.'
          : code === 'FORBIDDEN'
            ? 'You cannot review a problem you wrote.'
            : msg || "Couldn't submit your work. Your input is still here; please try again."
      );
      setPhase('solve');
    }
  };

  // The three scores are optional: an untouched slider says "Unsure" and the
  // reviewer can still file. Only the verdict, and the sentence a Needs-work
  // verdict needs, gate submission.
  const scored = RATING_ROWS.reduce((acc, row) => {
    const value = Number(ratings[row.key]);
    if (Number.isFinite(value) && value >= 1) acc[row.key] = value;
    return acc;
  }, {});
  const needsSentence = verdict === 'work';
  const noteLength = comment.trim().length;
  const noteShort = needsSentence && noteLength < NOTE_MIN_LENGTH;
  const canFile = Boolean(verdict) && !noteShort;
  const noteHint = noteShort
    ? `One clear sentence, please — ${NOTE_MIN_LENGTH - noteLength} more character${
        NOTE_MIN_LENGTH - noteLength === 1 ? '' : 's'
      }.`
    : '';

  const submitReview = async () => {
    if (submitting || myReview) return;
    if (!verdict) {
      setError('Choose Endorse or Needs work.');
      return;
    }
    if (noteShort) {
      setError('Say what needs to change — one clear sentence is enough.');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const text = comment.trim() || 'Endorsed — no changes requested.';
      const payload = {
        problemId: pid,
        // Bind the verdict to the exact revision the reviewer saw. If the
        // author saved v5 while this tab was open, the server rejects it
        // instead of approving content the reviewer never read.
        revisionId: problem.latestRevisionId || undefined,
        items: [{ text, type: verdict === 'endorse' ? 'Endorse' : 'To do' }],
        // Only the scores the reviewer actually set travel; an untouched
        // slider is not a zero and must not be averaged in as one.
        ratings: scored,
      };
      if (scored.quality) payload.quality = scored.quality;
      await api.post('/feedback', payload);

      clearDraft();
      onSkip();
    } catch (err) {
      const code = err?.response?.data?.error?.code;
      setError(
        code === 'ATTEMPT_REQUIRED'
          ? 'Submit your own work before reviewing this problem.'
          : code === 'REVIEW_ALREADY_SUBMITTED' || code === 'YOU_HAVE_ALREADY_SUBMITTED_FEEDBACK_FOR_THIS_ITEM'
            ? 'You already reviewed this problem — edit that verdict instead.'
            : code === 'REVISION_NOT_FOUND'
              ? 'This problem changed while you were reading it. Reload before filing your verdict.'
              : "Couldn't submit your review. Your feedback is still here; please try again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = () => {
    setEditing(true);
    setShowPrevious(false);
    setEditComment(reviewCommentText(myReview?.feedback || myReview?.comment || ''));
    setEditVerdict(verdictOfReview(myReview));
    setEditRatings(myReview?.ratings && typeof myReview.ratings === 'object' ? myReview.ratings : {});
    requestAnimationFrame(() => {
      mineEditRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  };

  // A focused edit route opens the existing review immediately, once. Resolved
  // reviews stay amendable, so the same path works after the author resolves.
  // Cancel still closes it; leaving and returning mounts a fresh work view.
  useEffect(() => {
    if (!focusEdit || !myReview || autoEditRef.current) return;
    autoEditRef.current = true;
    setEditing(true);
    setShowPrevious(false);
    setEditComment(reviewCommentText(myReview.feedback || myReview.comment || ''));
    setEditVerdict(verdictOfReview(myReview));
    setEditRatings(myReview.ratings && typeof myReview.ratings === 'object' ? myReview.ratings : {});
  }, [focusEdit, myReview]);

  // A filed review belongs on the verdict side even if the attempt lookup is
  // slow or missing; the focused route must never drop back to solving.
  useEffect(() => {
    if (focusEdit && myReview) setPhase('verdict');
  }, [focusEdit, myReview]);

  const savedComment = reviewCommentText(myReview?.feedback || myReview?.comment || '');
  const savedVerdict = verdictOfReview(myReview);
  const editDirty = Boolean(
    editing &&
      myReview &&
      (reviewCommentText(editComment).trim() !== savedComment.trim() ||
        (editVerdict || savedVerdict) !== savedVerdict ||
        JSON.stringify(reviewScoresFrom(editRatings)) !==
          JSON.stringify(reviewScoresFrom(myReview.ratings)))
  );
  const editState = !myReview
    ? 'Loading…'
    : submitting
      ? 'Saving…'
      : editDirty
        ? 'Unsaved changes'
        : 'Saved';

  const requestLeave = (target) => {
    if (editDirty) {
      setLeaveTarget(target);
      return;
    }
    navigate(target);
  };

  // Browser close or reload gets the native prompt while edits are unsaved.
  // Same-origin links (sidebar, header, profile) go through the in-app dialog
  // so a mouse user sees the same warning before the route changes.
  useEffect(() => {
    if (!focusEdit || !editDirty) return undefined;
    const warnBeforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    const interceptLink = (event) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        !(event.target instanceof Element)
      ) {
        return;
      }
      const anchor = event.target.closest('a[href]');
      if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return;
      let url;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setLeaveTarget(`${url.pathname}${url.search}${url.hash}`);
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    document.addEventListener('click', interceptLink, true);
    return () => {
      window.removeEventListener('beforeunload', warnBeforeUnload);
      document.removeEventListener('click', interceptLink, true);
    };
  }, [editDirty, focusEdit]);

  const saveEdit = async () => {
    if (!myReview?.id) return;
    setSubmitting(true);
    setReviewNotice('');
    try {
      const scores = reviewScoresFrom(editRatings);
      const nextIsEndorsement = (editVerdict || savedVerdict) === 'endorse';
      const { data } = await api.patch(`/feedback/${myReview.id}`, {
        comment: reviewCommentText(editComment),
        ratings: scores,
        isEndorsement: nextIsEndorsement,
      });
      setMyReview({
        ...myReview,
        ...(data && !Array.isArray(data) ? data : {}),
        isEndorsement: data?.isEndorsement ?? nextIsEndorsement,
        feedback: reviewCommentText(editComment),
        ratings: data?.ratings ?? scores,
        editedAt: new Date().toISOString(),
      });
      setEditing(false);
      setReviewNotice('Saved. The author sees the amended wording with an edited stamp.');
    } catch (err) {
      setReviewNotice(
        "Couldn't save your edit. Your wording is still here; please try again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const withdrawReview = async () => {
    if (!myReview?.id) return;
    setSubmitting(true);
    setReviewNotice('');
    try {
      await api.delete(`/feedback/${myReview.id}`);
      setMyReview(null);
      setConfirmWithdraw(false);
      setReviewNotice('Review withdrawn. It is no longer on the author’s list.');
    } catch (err) {
      setReviewNotice(err?.response?.data?.error?.message || "Couldn't withdraw this review. Try again in a moment.");
    } finally {
      setSubmitting(false);
    }
  };

  const autoCorrect = score != null && Number.isFinite(Number(score)) && Number(score) >= 0.95;
  const autoIncorrect = score != null && Number.isFinite(Number(score)) && Number(score) < 0.95;
  const elo = Number(problem?.rating ?? problem?.eloRating ?? problem?.combinedElo);

  return (
    <div className={`v2-review-work ${phase === 'verdict' ? 'verdict' : 'solving'}`}>
      <Header title="Review Problems" crumbs={<b>Review Problems</b>} />
      <div className="v2-review-page">
        <section className="v2-review-surface" aria-label="Review problem">
          <header className="v2-review-head">
            <div className="v2-review-meta">
              <span className="v2-review-meta-code">{problem.displayId}</span>
              {topicsOf(problem).map((topic) => (
                <TagPill tag={topic} className="v2-review-tag" key={topic} />
              ))}
              {Number.isFinite(elo) && elo > 0 ? (
                <span className="v2-review-elo">ELO {formatRating(elo)}</span>
              ) : null}
              <span className="v2-review-meta-time">
                <Clock3 size={13} strokeWidth={1.8} />
                {timer}
              </span>
            </div>

            {focusEdit ? (
              <div className="v2-review-actions" role="group" aria-label="Review edit controls">
                <button
                  type="button"
                  className="btn secondary v2-review-back"
                  onClick={() => requestLeave('/profile?tab=reviews')}
                >
                  <ChevronLeft size={14} strokeWidth={1.8} />
                  Back to profile
                </button>
              </div>
            ) : (
              <div className="v2-review-actions" role="group" aria-label="Review controls">
                <button
                  type="button"
                  className="btn secondary"
                  onClick={onPrevious}
                  disabled={!canPrevious}
                  aria-label="Previous"
                  title={canPrevious ? 'Go back to the previous problem you opened' : 'Nothing to go back to yet'}
                >
                  <ChevronLeft size={14} strokeWidth={1.8} />
                </button>
                <button
                  type="button"
                  className="btn secondary"
                  onClick={skipWithoutSaving}
                  aria-label="Skip"
                  title="Skip this problem; nothing is recorded"
                >
                  <ChevronRight size={14} strokeWidth={1.8} />
                </button>
                <button
                  type="button"
                  className="btn secondary"
                  onClick={onBrowse}
                  aria-label="Browse"
                  title="Browse problems in this scope"
                >
                  <Search size={14} strokeWidth={1.8} />
                </button>
                <button
                  type="button"
                  className="btn secondary"
                  aria-expanded={prefsOpen}
                  aria-label="Filters"
                  title="Filter review problems"
                  onClick={() => setPrefsOpen(true)}
                >
                  <SlidersHorizontal size={14} strokeWidth={1.8} />
                </button>
              </div>
            )}
          </header>

          {focusEdit ? (
            <div
              className={`v2-review-editmode${editDirty ? ' is-dirty' : ''}`}
              role="status"
              aria-live="polite"
            >
              <div className="v2-review-editmode__copy">
                <b>
                  {!myReview
                    ? 'Loading your review…'
                    : editing
                      ? 'Editing your review'
                      : 'Your review is saved'}
                </b>
                <span>
                  {myReview?.resolved
                    ? 'The author has resolved this problem. You can still amend your note and scores.'
                    : 'Changes are only saved when you choose Save changes. Leaving early discards them.'}
                </span>
              </div>
              <span className="v2-review-editmode__state">{editState}</span>
            </div>
          ) : null}

          {prefsOpen ? (
            <PreferencesSheet
              open={prefsOpen}
              prefs={prefs}
              topics={topics}
              ownRating={ownRating}
              onSave={(next) => {
                onPrefsSave(next);
                setPrefsOpen(false);
              }}
              onClose={() => setPrefsOpen(false)}
            />
          ) : null}

          <div className="v2-review-main">
            <div
              className="v2-review-split"
              ref={splitRef}
              style={{ '--review-preview-width': `${previewSplit}%` }}
            >
              <div className="v2-review-problem-pane">
                <div className="v2-review-item">
                  <div className="v2-review-kicker">Item</div>
                  <div className="v2-review-stmtbig">
                    {multipart ? (
                      <div className="v2-review-multipart-stmt">
                        {multipart.preamble && (
                          <div className="preamble">
                            <KatexRenderer latex={multipart.preamble} block />
                          </div>
                        )}
                        <div className="parts-list">
                          {multipart.parts.map((p) => (
                            <div key={p.label} className="part-stmt-row">
                              <span className="part-tag">Part ({p.label})</span>
                              <KatexRenderer latex={p.statement} block />
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <KatexRenderer latex={problem.latex || firstLine(problem)} block />
                    )}
                  </div>
                </div>
              </div>

              <div
                className={`v2-review-resizer${resizingSplit ? ' is-resizing' : ''}`}
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize problem and work"
                aria-valuemin={PREVIEW_SPLIT_MIN}
                aria-valuemax={PREVIEW_SPLIT_MAX}
                aria-valuenow={Math.round(previewSplit)}
                tabIndex={0}
                title="Drag to resize; double-click to reset"
                onPointerDown={beginPreviewDrag}
                onPointerMove={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  event.currentTarget.style.setProperty(
                    '--resize-y',
                    `${Math.max(0, event.clientY - rect.top)}px`,
                  );
                }}
                onKeyDown={onPreviewSplitKeyDown}
                onDoubleClick={() => rememberPreviewSplit(PREVIEW_SPLIT_DEFAULT)}
              />

              <div className={`v2-review-work-pane${phase === 'solve' || phase === 'grading' ? ' is-solve' : ' is-verdict'}`}>
                {reloadError ? <p role="alert">{reloadError}</p> : null}
                {storageError ? (
                  <p role="alert">This tab cannot save your draft. Your work will be lost if you reload or close it.</p>
                ) : null}
                {problem.approval?.revisionId && !problem.approval.isCurrent ? (
                  <p className="v2-review-stale" role="status">
                    v{problem.approval.version} was approved, but you are reviewing v{problem.latestVersion}. Your verdict applies to v{problem.latestVersion}.
                  </p>
                ) : null}

                {phase === 'solve' || phase === 'grading' ? (
                  <>
                    <div
                      className="v2-review-stack"
                      ref={workStackRef}
                      style={{ '--review-work-height': `${workHeight}%` }}
                    >
                      <div className="v2-review-compose-pane">
                        <div className="v2-review-compose">
                  {multipart?.parts?.length ? (
                    <div className="v2-review-multipart-inputs">
                      <div className="v2-review-lbl">Your response</div>
                      <div className="parts-grid">
                        {multipart.parts.map((part) => (
                          <div key={part.label} className="v2-review-part-ans">
                            <span className="part-k">Part ({part.label})</span>
                            <input
                              className="input"
                              value={partAnswers[part.label] || ''}
                              onChange={(e) => setPartAnswers((prev) => ({ ...prev, [part.label]: e.target.value }))}
                              placeholder={`Part (${part.label})`}
                              aria-label={`Answer for Part (${part.label})`}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="v2-review-ansrow">
                      <label className="v2-review-lbl" htmlFor="review-answer">
                        Your response
                      </label>
                      <input
                        id="review-answer"
                        className="input"
                        value={answer}
                        onChange={(e) => setAnswer(e.target.value)}
                        placeholder="Number, expression, or interval"
                        aria-label="Your response"
                      />
                    </div>
                  )}

                  <div className="v2-review-field">
                    <div className="v2-review-lbl">Your work</div>
                    <LatexEditor value={work} onChange={setWork} label="Your work" minHeight={160} />
                  </div>

                  {images.map((img) => (
                    <div key={img} className="v2-review-attach">
                      {img}
                      <button
                        type="button"
                        className="ib"
                        aria-label="Remove"
                        onClick={() => setImages((xs) => xs.filter((x) => x !== img))}
                      >
                        <X size={12} strokeWidth={1.6} />
                      </button>
                    </div>
                  ))}
                        </div>
                      </div>

                      <div
                        className="v2-review-hresizer"
                        role="separator"
                        aria-orientation="horizontal"
                        aria-label="Resize work and preview"
                        aria-valuemin={WORK_HEIGHT_MIN}
                        aria-valuemax={WORK_HEIGHT_MAX}
                        aria-valuenow={Math.round(workHeight)}
                        tabIndex={0}
                        title="Drag to resize; double-click to reset"
                        onPointerDown={beginWorkDrag}
                        onKeyDown={onWorkHeightKeyDown}
                        onDoubleClick={() => rememberWorkHeight(WORK_HEIGHT_DEFAULT)}
                      />

                      <div className="v2-review-preview-pane">
                        <aside className="v2-review-preview" aria-label="Preview">
                  <div className="v2-review-preview-head">Preview</div>
                  <div className="v2-review-preview-block">
                    <div className="v2-review-lbl">Response</div>
                    <div className="v2-review-preview-value">
                      {multipart?.parts?.length ? (
                        <div className="v2-review-preview-parts">
                          {multipart.parts.map((part) => (
                            <div className="v2-review-preview-part" key={part.label}>
                              <span>{part.label}</span>
                              <span>{partAnswers[part.label]?.trim() || '—'}</span>
                            </div>
                          ))}
                        </div>
                      ) : answer.trim() ? (
                        <KatexRenderer latex={answer} block />
                      ) : null}
                    </div>
                  </div>
                  <div className="v2-review-preview-block">
                    <div className="v2-review-lbl">Work</div>
                    <div className="v2-review-preview-value">
                      {work.trim() ? <KatexRenderer latex={work} block /> : null}
                    </div>
                  </div>
                        </aside>
                      </div>
                    </div>

                    <div className="v2-review-solve-foot">
                  <div className="v2-review-submitrow">
                {error ? <p className="v2-review-action-error" role="alert">{error}</p> : null}
                <button
                  type="button"
                  className="btn secondary"
                  disabled={!canSubmitWork || phase === 'grading'}
                  onClick={submitWork}
                >
                  {phase === 'grading' ? 'Grading…' : 'Submit work'}
                </button>
              </div>

                    </div>
            </>
          ) : (
            <>
              <div className="v2-review-verdict">
                <div className="v2-review-verdict__top">
                  <div className="v2-review-submissions">
                    <section className="v2-review-submission" aria-label="Your work">
                      <div className="v2-review-submission__head">
                        <span className="k">Your work</span>
                        {attemptId && !myReview ? (
                          <button
                            type="button"
                            className="v2-review-revert-trigger"
                            onClick={() => {
                              setRevertError('');
                              setConfirmRevert(true);
                            }}
                            disabled={reverting}
                          >
                            <Undo2 size={12} strokeWidth={2} aria-hidden="true" />
                            Back to solve
                          </button>
                        ) : null}
                      </div>
                      <div className="v2-review-submission__body">
                        {String(submittedWork).trim() ? (
                          <KatexRenderer latex={submittedWork} block />
                        ) : (
                          <span className="muted">No work recorded.</span>
                        )}
                      </div>
                    </section>

                    <section className="v2-review-submission" aria-label="Your answer">
                      <div className="v2-review-submission__head">
                        <span className="k">Your answer</span>
                        <div
                          className="v2-review-submission__grade"
                          role="group"
                          aria-label="Grade this attempt; the automatic grade is selected, change it if it is wrong"
                        >
                          <button
                            type="button"
                            className="v2-review-submission__grade-btn correct"
                            aria-pressed={autoCorrect}
                            disabled={gradeSaving || !attemptId}
                            onClick={() => applyGrade(true)}
                          >
                            Correct
                          </button>
                          <button
                            type="button"
                            className="v2-review-submission__grade-btn incorrect"
                            aria-pressed={autoIncorrect}
                            disabled={gradeSaving || !attemptId}
                            onClick={() => applyGrade(false)}
                          >
                            Incorrect
                          </button>
                        </div>
                      </div>
                      <div className="v2-review-submission__body">
                        {String(submittedAnswer).trim() ? (
                          <KatexRenderer latex={submittedAnswer} block math />
                        ) : (
                          <span className="muted">No answer recorded.</span>
                        )}
                      </div>
                      {gradeError ? <p className="v2-review-submission__error" role="alert">{gradeError}</p> : null}
                    </section>
                  </div>
                </div>

                {confirmRevert && attemptId && !myReview ? (
                  <div className="v2-review-revert" role="group" aria-label="Reopen your work">
                    <p>
                      Discard this recorded attempt and return to your work? Your answers stay in the editor.
                    </p>
                    <div className="v2-review-revert__actions">
                      <button
                        type="button"
                        className="btn secondary"
                        onClick={() => {
                          setConfirmRevert(false);
                          setRevertError('');
                        }}
                        disabled={reverting}
                      >
                        Keep attempt
                      </button>
                      <button
                        type="button"
                        className="ghost danger"
                        onClick={revertToSolve}
                        disabled={reverting}
                      >
                        {reverting ? 'Reopening…' : 'Discard and edit'}
                      </button>
                    </div>
                    {revertError ? <p className="v2-review-revert__error" role="alert">{revertError}</p> : null}
                  </div>
                ) : null}

              <div className="v2-verdict-solution">
                {revealed ? (
                  <>
                    <div className="v2-verdict-pane">
                      <div className="k">Official solution</div>
                      <div className="v">
                        <KatexRenderer latex={source.solution || visible.solution || ''} block />
                      </div>
                    </div>
                    <div className="v2-verdict-pane">
                      <div className="k">Answer key</div>
                      <div className="v">
                        {source.answer || visible.answer ? (
                          <KatexRenderer latex={source.answer || visible.answer} math />
                        ) : (
                          '—'
                        )}
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="v2-verdict-pane">
                    <div className="k">Solution</div>
                    <div className="v">Not available to you on this problem.</div>
                  </div>
                )}
                {source.notes || problem.notes ? (
                  <div className="v2-verdict-pane notes">
                    <div className="k">Author notes</div>
                    <div className="v">
                      <KatexRenderer latex={source.notes || problem.notes} />
                    </div>
                  </div>
                ) : null}
              </div>

              {myReview ? (
                <div className="v2-review-mine">
                  <div className="v2-review-mine-head">
                    <span className="k">Your review</span>
                    {myReview.editedAt ? <span className="edited-stamp">(edited)</span> : null}
                    <span className={`v2-review-mine-tag is-${verdictOfReview(myReview)}`}>
                      {myReview.isEndorsement ? 'Endorsed' : 'Needs work'}
                    </span>
                  </div>

                  {myReview.editedAt && myReview.previousComment ? (
                    <>
                      <button type="button" className="link" onClick={() => setShowPrevious((s) => !s)}>
                        {showPrevious ? 'Hide previous wording' : 'View previous wording'}
                      </button>
                      {showPrevious ? (
                        <blockquote className="previous-comment">
                          {reviewCommentText(myReview.previousComment)}
                        </blockquote>
                      ) : null}
                    </>
                  ) : null}

                  {editing ? (
                    <div className="v2-review-mine-edit" ref={mineEditRef}>
                      <div className="v2-review-mine-verdict" role="group" aria-label="Review verdict">
                        <span className="k">Verdict</span>
                        <button
                          type="button"
                          className={`v2-verdict-btn${editVerdict === 'endorse' ? ' on' : ''}`}
                          aria-pressed={editVerdict === 'endorse'}
                          onClick={() => setEditVerdict('endorse')}
                        >
                          <Check size={15} strokeWidth={2} />
                          Endorse
                        </button>
                        <button
                          type="button"
                          className={`v2-verdict-btn${editVerdict === 'work' ? ' on' : ''}`}
                          aria-pressed={editVerdict === 'work'}
                          onClick={() => setEditVerdict('work')}
                        >
                          <ListChecks size={15} strokeWidth={1.8} />
                          Needs work
                        </button>
                      </div>
                      <label className="v2-review-lbl" htmlFor="review-edit-comment">
                        {editVerdict === 'work' ? 'What needs to change' : 'Note for the author (optional)'}
                      </label>
                      <textarea
                        id="review-edit-comment"
                        aria-label="Edit your review"
                        value={editComment}
                        onChange={(e) => setEditComment(e.target.value)}
                        placeholder={
                          editVerdict === 'work'
                            ? 'One clear statement of what to fix, and where.'
                            : 'Optional: what makes this problem worth endorsing?'
                        }
                      />
                      <ReviewRatingFields
                        values={editRatings}
                        onChange={(key, value) =>
                          setEditRatings((prev) => ({ ...prev, [key]: value }))
                        }
                        label="Scores (optional)"
                      />
                      <div className="mine-actions">
                        <button type="button" className="btn primary" onClick={saveEdit} disabled={submitting || !editComment.trim()}>
                          Save changes
                        </button>
                        <button type="button" className="ghost" onClick={() => setEditing(false)}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <p className="mine-body">
                        {reviewCommentText(myReview.feedback || myReview.comment)}
                      </p>
                      <ReviewScorePills values={myReview.ratings} />
                      <div className="mine-actions">
                        <button type="button" className="ghost" onClick={startEdit}>
                          Edit
                        </button>
                        {myReview.resolved ? (
                          <span className="muted small">Resolved by the author.</span>
                        ) : confirmWithdraw ? (
                          <>
                            <button type="button" className="ghost danger" onClick={withdrawReview} disabled={submitting}>
                              Confirm withdraw
                            </button>
                            <button type="button" className="ghost" onClick={() => setConfirmWithdraw(false)}>
                              Keep it
                            </button>
                          </>
                        ) : (
                          <button type="button" className="ghost danger" onClick={() => setConfirmWithdraw(true)}>
                            Withdraw
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="v2-verdict-form">
                  <div className="v2-verdict-form__body">
                    <div className="v2-verdict-form__ratings">
                      <ReviewRatingFields
                        values={ratings}
                        onChange={(key, value) =>
                          setRatings((prev) => ({ ...prev, [key]: value }))
                        }
                        label="Scores (optional)"
                      />
                    </div>

                    <div className="v2-review-fb">
                      <label className="v2-review-lbl" htmlFor="verdict-comment">
                        {verdict === 'work' ? 'What needs to change' : 'Note for the author (optional)'}
                      </label>
                      <textarea
                        id="verdict-comment"
                        value={comment}
                        maxLength={2000}
                        aria-describedby={noteShort ? 'verdict-comment-hint' : undefined}
                        onChange={(e) => setComment(e.target.value)}
                        placeholder={
                          verdict === 'work'
                            ? 'One clear statement of what to fix, and where.'
                            : 'Optional: what makes this problem worth endorsing?'
                        }
                      />
                      {noteShort ? (
                        <p className="v2-review-note-hint" id="verdict-comment-hint">
                          {noteHint}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </div>
              )}
                {reviewNotice ? <p className="mine-notice">{reviewNotice}</p> : null}
              </div>

              {/* No verdict bar under the editor: the Endorse / Needs work
                  buttons belong to the composer, and leaving the empty bar
                  here made them read as part of the note field. */}
              {editing ? null : <div className="v2-review-verdict-foot">
                {error ? <p className="v2-review-action-error" role="alert">{error}</p> : null}
                {!myReview ? (
                  <>
                    <div className="v2-review-verdict-foot__group" role="group" aria-label="Verdict">
                      <span className="k">Verdict</span>
                    <button
                      type="button"
                      className={`v2-verdict-btn${verdict === 'endorse' ? ' on' : ''}`}
                      aria-pressed={verdict === 'endorse'}
                      onClick={() => setVerdict((v) => (v === 'endorse' ? null : 'endorse'))}
                    >
                      <Check size={15} strokeWidth={2} />
                      Endorse
                    </button>
                    <button
                      type="button"
                      className={`v2-verdict-btn${verdict === 'work' ? ' on' : ''}`}
                      aria-pressed={verdict === 'work'}
                      onClick={() => setVerdict((v) => (v === 'work' ? null : 'work'))}
                    >
                      <ListChecks size={15} strokeWidth={1.8} />
                      Needs work
                    </button>
                  </div>
                    <button
                      type="button"
                      className="btn secondary v2-review-verdict-foot__submit"
                      onClick={submitReview}
                      disabled={submitting || !canFile}
                      title={
                        !verdict
                          ? 'Choose Endorse or Needs work'
                          : noteShort
                            ? 'Add one clear sentence about what needs to change'
                            : 'File your verdict'
                      }
                    >
                      Submit review
                    </button>
                  </>
                ) : null}
              </div>}
            </>
          )}
              </div>
            </div>
          </div>
        </section>
      </div>

      <Dialog
        open={Boolean(leaveTarget)}
        onClose={() => setLeaveTarget('')}
        title="Leave without saving?"
        initialFocus="panel"
        footer={
          <>
            <button type="button" className="btn secondary" onClick={() => setLeaveTarget('')}>
              Keep editing
            </button>
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                const target = leaveTarget;
                setLeaveTarget('');
                setEditing(false);
                navigate(target);
              }}
            >
              Leave without saving
            </button>
          </>
        }
      >
        <p>
          Your edits to this review have not been submitted. If you leave now, they will not be
          saved.
        </p>
      </Dialog>
    </div>
  );
}

/* ── Review page ───────────────────────────────────────────────────── */

export default function Review() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const focusEdit = Boolean(id) && location.pathname.endsWith('/edit');
  const { user } = useAuth() || {};
  const { isDemo } = useDemo() || {};

  const seeSolutions = user?.capabilities?.seeSolutions || user?.seeSolutions || 'Any';
  const ownRating = useMemo(() => reviewerRating(user), [user]);

  const [queue, setQueue] = useState([]);
  const [loading, setLoading] = useState(true);
  const [queueError, setQueueError] = useState('');
  const [direct, setDirect] = useState(null);
  const [directError, setDirectError] = useState('');
  const [prefs, setPrefs] = useState(() => loadPrefs(ownRating));
  const [browseOpen, setBrowseOpen] = useState(false);
  // The trail of problems actually opened, so Previous can walk it back after
  // Skip loops from the last problem to the first.
  const [history, setHistory] = useState([]);

  // Where the reviewer left off, and which pass through the queue this is.
  const [lastViewedId, setLastViewedId] = useState(() => readLastReviewProblem(user?.id));
  const [lap, setLap] = useState(() => readReviewLap(user?.id));

  useEffect(() => {
    savePrefs(prefs);
  }, [prefs]);

  useEffect(() => {
    setLastViewedId(readLastReviewProblem(user?.id));
    setLap(readReviewLap(user?.id));
  }, [user?.id]);

  useEffect(() => {
    if (!id) return;
    saveLastReviewProblem(user?.id, id);
    setLastViewedId(id);
  }, [id, user?.id]);

  useEffect(() => {
    saveReviewLap(user?.id, lap);
  }, [lap, user?.id]);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setQueueError('');
    try {
      const res = await api.get('/feedback/reviewable');
      if (!Array.isArray(res.data)) throw new Error('Invalid review queue');
      const rows = res.data.map(mapApiRow);
      setQueue(rows.length ? rows : isDemo ? DEMO_QUEUE : []);
    } catch {
      setQueue(isDemo ? DEMO_QUEUE : []);
      setQueueError("Couldn't load review problems. Please try again.");
    } finally {
      setLoading(false);
    }
  }, [isDemo]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const topics = useMemo(() => {
    const set = new Set(DEFAULT_TOPICS);
    queue.forEach((p) => topicsOf(p).forEach((topic) => set.add(topic)));
    return Array.from(set).sort();
  }, [queue]);

  const scoped = useMemo(() => {
    const filtered = filterReviewQueue(sortReviewQueue(queue), { prefs, ownRating });
    return shuffleReviewQueue(filtered, reviewLapSeed(user?.id, lap));
  }, [queue, prefs, ownRating, lap, user?.id]);

  const levelScoped = useMemo(() => {
    const bounds = levelBounds(prefs, ownRating);
    return bounds.min > ELO_MIN || bounds.max < ELO_MAX;
  }, [prefs, ownRating]);

  const rememberStep = useCallback(() => {
    if (!id) return;
    setHistory((current) => (current[current.length - 1] === id ? current : [...current, id]));
  }, [id]);

  /* The queue is a circle, but a step still has to advance: the next problem is
     the one after this one, wrapping to the front only at the end. */
  const nextInScope = useCallback(
    (current) => {
      if (!scoped.length) return null;
      const index = scoped.findIndex(
        (p) =>
          p.id === current?.id || p.displayId === current?.id || p.problemId === current?.id
      );
      return scoped[index < 0 ? 0 : (index + 1) % scoped.length];
    },
    [scoped]
  );

  const pickOne = useCallback(() => {
    const next = nextInScope({ id });
    if (!next?.id) return;
    if (next.id === id || next.displayId === id || next.problemId === id) return;
    rememberStep();
    navigate(`/review/${encodeURIComponent(next.id)}`);
  }, [nextInScope, id, rememberStep, navigate]);

  /* Coming back through the rail (no id in the URL) reopens the problem the
     reviewer left, not the oldest one still waiting. */
  const resumeProblem = useMemo(() => {
    if (!lastViewedId || !scoped.length) return null;
    return (
      scoped.find(
        (p) =>
          p.id === lastViewedId ||
          p.displayId === lastViewedId ||
          p.problemId === lastViewedId
      ) || null
    );
  }, [lastViewedId, scoped]);

  const activeId = id || (!loading ? (resumeProblem || scoped[0])?.id : null) || null;
  const queued = scoped.find((p) => p.id === activeId || p.displayId === activeId || p.problemId === activeId);

  // A reviewed problem leaves the queue; its record must still open so a
  // reviewer can amend or withdraw what they filed.
  useEffect(() => {
    if (!id || queued || loading) return undefined;
    let cancelled = false;
    setDirectError('');
    setDirect(null);
    api
      .get(`/problems/${encodeURIComponent(id)}`)
      .then(({ data }) => {
        if (cancelled) return;
        if (!data || Array.isArray(data)) throw new Error('Invalid problem');
        setDirect(mapApiRow(data));
      })
      .catch(() => {
        if (!cancelled) setDirectError('This problem is not available to review.');
      });
    return () => {
      cancelled = true;
    };
  }, [id, queued, loading]);

  const problem = queued || direct;

  // Publish the problem under review so the Scout dock can audit its wording
  // and LaTeX without receiving any answer or solution.
  useEffect(() => {
    if (!problem) {
      setScoutPageContext(null);
      return undefined;
    }
    const displayId = problem.displayId || problem.id || '';
    const internalId = problem.problemId || problem.id || '';
    setScoutPageContext({
      page: `/review/${encodeURIComponent(displayId || internalId)}`,
      problemId: internalId,
      problemDisplayId: displayId,
      reviewActive: true,
      latex: problem.latex || '',
      displayId,
      problem: {
        id: internalId,
        displayId,
        latex: problem.latex || '',
        topics: Array.isArray(problem.topics) ? problem.topics : [],
        stage: problem.stage || '',
        difficulty: problem.difficulty ?? null,
      },
    });
    return () => setScoutPageContext(null);
  }, [problem]);

  const currentIndex = problem
    ? scoped.findIndex(
        (p) => p.id === problem.id || p.displayId === problem.id || p.problemId === problem.id
      )
    : -1;
  const previousProblem = currentIndex > 0 ? scoped[currentIndex - 1] : null;

  const openPrevious = useCallback(() => {
    if (history.length) {
      const previous = history[history.length - 1];
      setHistory(history.slice(0, -1));
      navigate(`/review/${encodeURIComponent(previous)}`);
      return;
    }
    // A fresh deep link has no trail yet; step back through the scope instead.
    if (previousProblem?.id) navigate(`/review/${encodeURIComponent(previousProblem.id)}`);
  }, [history, previousProblem, navigate]);

  /* Saving filters starts a new problem in the new scope, instead of quietly
     swapping the queue under the problem the reviewer is reading. */
  const applyPrefs = useCallback(
    (next) => {
      setPrefs(next);
      setLap(0);
      const nextScope = filterReviewQueue(sortReviewQueue(queue), { prefs: next, ownRating });
      const currentId = problem?.problemId || problem?.id;
      const nextProblem =
        nextScope.find((p) => (p.problemId || p.id) !== currentId) || nextScope[0];
      if (nextProblem?.id) {
        rememberStep();
        navigate(`/review/${encodeURIComponent(nextProblem.id)}`);
      }
    },
    [queue, ownRating, problem, rememberStep, navigate]
  );

  useEffect(() => {
    if (!id && problem?.id) navigate(`/review/${encodeURIComponent(problem.id)}`, { replace: true });
  }, [id, problem?.id, navigate]);

  const handleSkip = useCallback(() => {
    if (!problem) return;
    const problemIndex = scoped.findIndex(
      (p) => p.id === problem.id || p.displayId === problem.id || p.problemId === problem.id
    );
    /* The last problem in a pass starts a new pass in a new order. Walking the
       same list from the top made skipped problems reappear in the same
       sequence, pass after pass. */
    if (scoped.length > 1 && problemIndex === scoped.length - 1) {
      const nextLap = lap + 1;
      const reordered = shuffleReviewQueue(
        filterReviewQueue(sortReviewQueue(queue), { prefs, ownRating }),
        reviewLapSeed(user?.id, nextLap)
      );
      const nextProblem =
        reordered.find(
          (p) =>
            p.id !== problem.id &&
            p.displayId !== problem.id &&
            p.problemId !== problem.id
        ) || reordered[0];
      if (nextProblem?.id) {
        setLap(nextLap);
        rememberStep();
        navigate(`/review/${encodeURIComponent(nextProblem.id)}`);
        return;
      }
    }
    const next = nextInScope(problem);
    const same =
      next &&
      (next.id === problem.id || next.displayId === problem.id || next.problemId === problem.id);
    if (next?.id && !same) {
      rememberStep();
      navigate(`/review/${encodeURIComponent(next.id)}`);
      return;
    }
    api
      .get(`/feedback/skip?exclude=${encodeURIComponent(problem.id)}`)
      .then((res) => {
        if (res?.data) {
          const row = mapApiRow(Array.isArray(res.data) ? res.data[0] : res.data);
          if (row?.id) {
            rememberStep();
            navigate(`/review/${encodeURIComponent(row.id)}`);
          }
        }
      })
      .catch(() => {});
  }, [problem, scoped, lap, queue, prefs, ownRating, user?.id, nextInScope, rememberStep, navigate]);

  const clearPrefs = () => setPrefs({ ...EMPTY_PREFS });

  if (!id && !problem && loading) {
    return (
      <div className="v2-review">
        <Header title="Review Problems" crumbs={<b>Review Problems</b>} />
        <SkeletonRegion label="Loading review problems…" className="v2-review-skeleton-desk">
          <section className="v2-review-skeleton-surface" aria-hidden="true">
            {/* The desk opens with its meta line and its four controls. */}
            <div className="v2-review-skeleton-head">
              <div className="v2-review-skeleton-meta">
                <span className="v2-review-skeleton-bar" style={{ width: 62, height: 11 }} />
                <span className="v2-review-skeleton-bar" style={{ width: 86, height: 11 }} />
                <span className="v2-review-skeleton-bar" style={{ width: 54, height: 11 }} />
              </div>
              <div className="v2-review-skeleton-actions">
                {[0, 1, 2, 3].map((chip) => (
                  <span key={chip} className="v2-review-skeleton-chip" />
                ))}
              </div>
            </div>

            <div className="v2-review-skeleton-cols">
              {/* Statement card, then the work and answer boxes. */}
              <div className="v2-review-skeleton-main">
                <div className="v2-review-skeleton-card">
                  <span className="v2-review-skeleton-bar" style={{ width: 92, height: 14 }} />
                  <span className="v2-review-skeleton-bar" style={{ width: '96%', height: 14 }} />
                  <span className="v2-review-skeleton-bar" style={{ width: '88%', height: 14 }} />
                  <span className="v2-review-skeleton-bar" style={{ width: '61%', height: 14 }} />
                </div>
                <div className="v2-review-skeleton-card">
                  <span className="v2-review-skeleton-bar" style={{ width: 118, height: 11 }} />
                  <span className="v2-review-skeleton-bar" style={{ width: '100%', height: 12 }} />
                  <span className="v2-review-skeleton-bar" style={{ width: '64%', height: 12 }} />
                  <span className="v2-review-skeleton-well" />
                </div>
              </div>

              {/* The rail: verdict and earlier reviews. */}
              <div className="v2-review-skeleton-rail">
                <span className="v2-review-skeleton-bar" style={{ width: 84, height: 11 }} />
                <div className="v2-review-skeleton-card">
                  <span className="v2-review-skeleton-bar" style={{ width: '70%', height: 11 }} />
                  <span className="v2-review-skeleton-bar" style={{ width: '92%', height: 11 }} />
                </div>
                <div className="v2-review-skeleton-card">
                  <span className="v2-review-skeleton-bar" style={{ width: '58%', height: 11 }} />
                  <span className="v2-review-skeleton-bar" style={{ width: '86%', height: 11 }} />
                </div>
              </div>
            </div>
          </section>
        </SkeletonRegion>
      </div>
    );
  }

  // The only empty state that mentions a scope is the one the reviewer chose.
  if (!problem && !loading && levelScoped) {
    return (
      <div className="v2-review">
        <Header title="Review Problems" crumbs={<b>Review Problems</b>} />
        <div className="v2-review-empty">
          <h2>Nothing matches these filters right now.</h2>
          <button type="button" className="btn secondary" onClick={clearPrefs}>
            Clear filters
          </button>
        </div>
      </div>
    );
  }

  if (!id && !problem && !loading && !queueError && !scoped.length) {
    return (
      <div className="v2-review">
        <Header title="Review Problems" crumbs={<b>Review Problems</b>} />
        <div className="v2-review-empty">
          <CheckCircle2 size={36} strokeWidth={1.4} className="icon" />
          <h2>Nothing is waiting for review.</h2>
          <button type="button" className="btn secondary" onClick={loadQueue}>
            Check again
          </button>
        </div>
      </div>
    );
  }

  if (!problem) {
    return (
      <div className="v2-review">
        <Header title="Review Problems" crumbs={<b>Review Problems</b>} />
        {loading ? (
          <p role="status" className="v2-review-loading">Loading review problems…</p>
        ) : (
          <div className="v2-review-empty">
            <h2>This problem is not available to review.</h2>
            <p role="alert">
              {queueError ||
                (directError
                  ? 'It may have left your queue, or it may no longer be available.'
                  : 'It may have left your queue, or you may not have access to it right now.')}
            </p>
            <button type="button" className="btn primary" onClick={() => (scoped.length ? pickOne() : loadQueue())}>
              {scoped.length ? 'Review next problem' : 'Check again'}
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="v2-review">
      <WorkView ownRating={ownRating}
        key={problem.problemId || problem.id}
        problem={problem}
        userId={user?.id}
        seeSolutions={seeSolutions}
        focusEdit={focusEdit}
        onSkip={handleSkip}
        onBrowse={() => setBrowseOpen(true)}
        onPrevious={openPrevious}
        canPrevious={history.length > 0 || Boolean(previousProblem)}
        prefs={prefs}
        topics={topics}
        onPrefsSave={applyPrefs}
      />

      {!focusEdit && browseOpen ? (
        <BrowseDialog
          rows={scoped}
          onClose={() => setBrowseOpen(false)}
          onPick={(row) => {
            setBrowseOpen(false);
            rememberStep();
            navigate(`/review/${encodeURIComponent(row.id)}`);
          }}
        />
      ) : null}
    </div>
  );
}
