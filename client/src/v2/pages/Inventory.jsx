import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart2,
  Check,
  ChevronDown,
  Filter,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import api from '../../utils/api.js';
import { useAuth } from '../../utils/AuthContext.jsx';
import { useOptionalDemo } from '../../utils/DemoContext.jsx';
import KatexRenderer from '../../components/KatexRenderer.jsx';
import { previewStatement, stripStatementMedia } from '../../lib/latexPreview.js';
import ProblemPeek from '../components/ProblemPeek.jsx';
import Header from '../shell/Header.jsx';
import { formatRating } from '../domain/rating.js';
import { stageDotKind, toDbStage, toUiStage } from '../domain/stages.js';
import TagPill from '../components/TagPill.jsx';
import StagePill from '../components/StagePill.jsx';
import { Skeleton, SkeletonRegion, useDelayedLoading } from '../ui/Skeleton.jsx';
import './Inventory.css';

const GROUPS = ['Needs a fix', 'Draft', 'In review', 'Resolved', 'Ready', 'Published'];
const TAGS = ['Algebra', 'Combinatorics', 'Geometry', 'Number Theory', 'Proof', 'Puzzle'];
const TAG_SUGGESTION_LIMIT = 6;
const RATING_BAND_LABELS = {
  '0-1300': 'Introductory',
  '1300-1500': 'Intermediate',
  '1500-1700': 'Advanced',
  '1700-1900': 'Olympiad',
  '1900-3000': 'Distinguished',
};

// How wide a placeholder block sits inside each column, so the skeleton reads
// as the same table it is standing in for rather than a generic list row.
const SKELETON_CELL_WIDTH = {
  stage: '62%',
  author: '74%',
  code: '58%',
  stmt: '88%',
  rating: '46%',
  tags: '54%',
  date: '50%',
};

/* Placeholder rows for the inventory table: the same grid as the header and
   one block per visible column, rendered inside the list card under the
   header. A screen keeps its column labels while its rows arrive. */
function InventorySkeletonRows({ count = 10, gridTemplate, columns }) {
  return (
    <SkeletonRegion label="Loading inventory…">
      {Array.from({ length: count }).map((_, index) => (
        <span
          key={index}
          className="v2-invx-row v2-invx-row--skeleton"
          style={{ gridTemplateColumns: gridTemplate }}
          aria-hidden="true"
        >
          {columns.map((column) => (
            <Skeleton
              key={column.key}
              height={11}
              width={SKELETON_CELL_WIDTH[column.key] || '70%'}
            />
          ))}
        </span>
      ))}
    </SkeletonRegion>
  );
}

/* The board has no rows to stand in for, so its placeholders wear the card
   shape instead. */
function BoardSkeletonCard() {
  return (
    <span className="v2-invx-card v2-invx-card--skeleton" aria-hidden="true">
      <Skeleton height={11} width={54} />
      <Skeleton height={12} width="92%" />
      <Skeleton height={12} width="58%" />
    </span>
  );
}
const COLUMN_MENU_LABELS = {
  stage: 'Stage',
  code: 'Code',
  stmt: 'Problem',
  tags: 'Tags',
  rating: 'Elo',
  author: 'Author',
  date: 'Date',
};

const COLUMN_DEFS = [
  { key: 'stage', label: 'Stage', width: 88, min: 64 },
  { key: 'author', label: 'Author', width: 110, min: 88 },
  { key: 'code', label: 'Code', width: 80, min: 68 },
  { key: 'stmt', label: 'Problem', width: 420, min: 200 },
  { key: 'rating', label: 'Elo', width: 96, min: 80 },
  { key: 'tags', label: 'Tags', width: 126, min: 84 },
  { key: 'date', label: 'Date', width: 78, min: 64 },
];
const LEGACY_COLUMN_ORDER = ['stage', 'code', 'stmt', 'tags', 'rating', 'author', 'date'];
export const DEFAULT_COLUMN_ORDER = COLUMN_DEFS.map((column) => column.key);
const DEFAULT_COLUMN_WIDTHS = Object.fromEntries(COLUMN_DEFS.map((column) => [column.key, column.width]));
export const DEFAULT_VISIBLE_COLS = Object.fromEntries(COLUMN_DEFS.map((column) => [column.key, true]));
const LEGACY_VISIBLE_COLS = {
  stage: true,
  code: true,
  stmt: true,
  tags: true,
  rating: true,
  author: false,
  date: false,
};

/* Header and rows inset their grid by 16px on each side. */
export const TABLE_SIDE_PADDING = 32;

/* The Problem track can shrink to this readable sliver before the other
   columns share the squeeze. */
export const STATEMENT_MIN_TRACK = 64;

/* Which columns fit is decided against the table width with the rail open.
   Folding the rail then widens the remaining tracks instead of bringing a
   dropped column back and sliding the whole table sideways. */
export function railBaselineTableWidth({
  viewportWidth,
  sideWidth,
  framePad = 0,
  marginX = 0,
  borderX = 0,
  overlay = false,
  currentWidth = 0,
} = {}) {
  const current = Math.max(0, Math.round(Number(currentWidth) || 0));
  if (overlay) return current;
  const width =
    Number(viewportWidth) -
    Number(sideWidth) -
    Number(framePad) -
    Number(marginX) -
    Number(borderX);
  if (!Number.isFinite(width) || width <= 0) return current;
  return Math.round(width);
}

export function clampColumnWidth(width, min) {
  return Math.max(min, Math.min(900, Math.round(Number(width) || min)));
}

// Right-anchored columns resize from their left edge, so the boundary moves
// with the pointer while the fluid Problem column takes or gives the width.
// Left-anchored columns keep the familiar right-edge drag.
export function resizeColumnToPointer(startWidth, startX, clientX, edge = 'end', min = 0) {
  const delta = edge === 'start' ? startX - clientX : clientX - startX;
  return clampColumnWidth(Number(startWidth) + delta, min);
}

export function columnResizeEdge(defs, index) {
  const fluidIndex = defs.findIndex((column) => column.key === 'stmt');
  return fluidIndex >= 0 && index > fluidIndex ? 'start' : 'end';
}

export function reorderColumns(order, from, to) {
  if (!order.includes(from) || !order.includes(to)) return order;
  const next = order.filter((key) => key !== from);
  next.splice(next.indexOf(to), 0, from);
  return next;
}

export function authorName(author) {
  if (!author) return 'Author';
  const full = author.name || [author.firstName, author.lastName].filter(Boolean).join(' ').trim();
  return full || author.initials || 'Author';
}

// A header click starts a column sort, flips it, then clears it. Clearing
// restores the inventory's chosen ordering (Newest by default) instead of
// leaving the table trapped on the last column clicked.
export function nextColumnSort(field, currentField, currentOrder) {
  if (field !== currentField) return { field, order: 'asc' };
  if (currentOrder === 'asc') return { field, order: 'desc' };
  return { field: 'newest', order: 'desc' };
}

function widestIndex(widths) {
  let index = 0;
  for (let i = 1; i < widths.length; i += 1) {
    if (widths[i] > widths[index]) index = i;
  }
  return index;
}

// The Problem track is the fluid one. If it is hidden, the widest remaining
// column takes its place so the rail fold still changes one track, not all.
function flexibleTrackIndex(defs, widths) {
  const statement = defs.findIndex((column) => column.key === 'stmt');
  return statement >= 0 ? statement : widestIndex(widths);
}

// Fit the visible columns into the available space by contracting the widest
// column first, down to its floor, then the next widest only when the first
// cannot give enough. Problem can shrink to a readable sliver before the other
// columns share the squeeze, so the rail fold changes one track whenever
// possible instead of rescaling every track in the row.
export function fitColumnWidths(defs, widths, available, gap = 12) {
  if (!Array.isArray(defs) || !defs.length) return [];
  const preferred = defs.map((column) =>
    clampColumnWidth(widths?.[column.key] ?? column.width, column.min ?? 0)
  );
  const trackSpace = Number(available) - gap * (defs.length - 1);
  if (!Number.isFinite(trackSpace) || trackSpace <= 0) return preferred;

  const total = preferred.reduce((sum, width) => sum + width, 0);
  if (total <= trackSpace) {
    // Hand the leftover to the fluid column instead of returning a left-packed
    // row. Growing the middle track keeps Stage/Author/Code at the left edge
    // and Elo/Tags/Date anchored to the right, so folding the rail widens the
    // statement rather than sliding every column sideways.
    const fitted = [...preferred];
    fitted[flexibleTrackIndex(defs, preferred)] += trackSpace - total;
    return fitted;
  }

  const floors = defs.map((column, index) => {
    const floor = Math.min(Number(column.min) || 0, preferred[index]);
    return column.key === 'stmt' ? Math.min(floor, STATEMENT_MIN_TRACK) : floor;
  });
  const fitted = [...preferred];
  const order = preferred
    .map((width, index) => ({ width, index, key: defs[index].key || '' }))
    .sort(
      (a, b) =>
        b.width - a.width ||
        Number(b.key === 'stmt') - Number(a.key === 'stmt') ||
        a.index - b.index
    );
  let over = total - trackSpace;
  for (const { index } of order) {
    if (over <= 0) break;
    const cut = Math.min(over, fitted[index] - floors[index]);
    if (cut > 0) {
      fitted[index] -= cut;
      over -= cut;
    }
  }

  return fitted;
}

// Keep every non-fluid track at the width it has with the rail open, and let
// one fluid track absorb the rail's width change. The baseline is fitted once,
// so a saved wide column cannot switch layouts and make several tracks jump
// when the rail folds.
export function buildColumnTemplate(defs, widths, available, baselineAvailable = available, gap = 12) {
  if (!Array.isArray(defs) || !defs.length) return '';
  const actual = Number(available);
  const baseline = Number(baselineAvailable);
  const hasActual = Number.isFinite(actual) && actual > 0;
  const hasBaseline = Number.isFinite(baseline) && baseline > 0;
  if (!hasActual && !hasBaseline) {
    return defs
      .map((column) => `${clampColumnWidth(widths?.[column.key] ?? column.width, column.min ?? 0)}px`)
      .join(' ');
  }
  const fitted =
    hasBaseline && (!hasActual || actual >= baseline)
      ? fitColumnWidths(defs, widths, baseline, gap)
      : fitColumnWidths(defs, widths, hasActual ? actual : baseline, gap);
  const fluid = flexibleTrackIndex(defs, fitted);
  return defs
    .map((column, index) =>
      index === fluid ? `minmax(${fitted[index]}px, 1fr)` : `${fitted[index]}px`
    )
    .join(' ');
}

// Secondary columns leave first as the list narrows, so the remaining tracks
// stay readable instead of collapsing into each other. The full preference is
// untouched: widening the window or the rail brings them back.
const RESPONSIVE_DROP_ORDER = ['date', 'tags', 'author', 'rating', 'code'];

export function fitColumnDefs(defs, available, gap = 12) {
  if (!Array.isArray(defs) || !defs.length) return [];
  const width = Number(available);
  if (!Number.isFinite(width) || width <= 0) return defs;

  const minimum = (columns) =>
    columns.reduce(
      (sum, column) => sum + Math.min(Number(column.min) || 0, column.width),
      0
    ) + gap * Math.max(0, columns.length - 1);

  let kept = [...defs];
  for (const key of RESPONSIVE_DROP_ORDER) {
    if (minimum(kept) <= width) break;
    kept = kept.filter((column) => column.key !== key);
  }
  return kept;
}

// Show whole tag chips until the next chip and the +n counter no longer fit.
// The first tag is kept even in a column narrower than its chip, where CSS
// truncates it; hiding it entirely would make the column read as empty.
export function fitTagCount(widths, available, moreWidth, gap = 4) {
  const items = Array.isArray(widths) ? widths : [];
  if (!items.length) return 0;
  const room = Number(available);
  if (!Number.isFinite(room) || room <= 0) return items.length;

  let count = 0;
  let used = 0;
  for (let index = 0; index < items.length; index += 1) {
    const next = used + (count ? gap : 0) + items[index];
    if (next > room) break;
    used = next;
    count += 1;
  }
  if (count >= items.length) return items.length;

  const reserve = Math.max(0, Number(moreWidth) || 0);
  while (count > 0 && used + gap + reserve > room) {
    count -= 1;
    used -= items[count] + (count > 0 ? gap : 0);
  }
  return Math.max(1, count);
}

function InventoryTags({ tags = [] }) {
  const list = Array.isArray(tags) ? tags : [];
  const tagsKey = list.join('\u241f');
  const wrapRef = useRef(null);
  const measureRef = useRef(null);
  const [visibleCount, setVisibleCount] = useState(list.length);

  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    const measure = measureRef.current;
    if (!wrap || !measure) return undefined;

    const update = () => {
      const available = wrap.clientWidth;
      if (!available) {
        /* No laid-out width: a hidden cell, a headless render, or a container
           that has not been painted yet. Claiming every chip fits there would
           silently drop the overflow count, so fall back to one chip plus the
           count — the same shape a narrow column gets. */
        const fallback = Math.min(1, list.length);
        setVisibleCount((current) => (current === fallback ? current : fallback));
        return;
      }
      const chips = [...measure.querySelectorAll('[data-tag-measure]')];
      const more = measure.querySelector('[data-tag-more]');
      const count = fitTagCount(
        chips.map((chip) => chip.getBoundingClientRect().width),
        available,
        more?.getBoundingClientRect().width || 0
      );
      setVisibleCount((current) => (current === count ? current : count));
    };

    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [tagsKey]);

  const visible = list.slice(0, Math.min(visibleCount, list.length));
  const hidden = list.length - visible.length;

  const chip = (tag, index, measure = false) => (
    <TagPill
      key={`${measure ? 'measure' : 'tag'}-${index}-${tag}`}
      tag={tag}
      className="v2-invx-topic-badge"
      {...(measure ? { 'data-tag-measure': true } : {})}
    />
  );

  return (
    <span
      ref={wrapRef}
      className="v2-invx-topic"
      title={list.length ? list.join(', ') : 'No tags'}
    >
      <span ref={measureRef} className="v2-invx-topic-measure" aria-hidden="true">
        {list.map((tag, index) => chip(tag, index, true))}
        {list.length ? (
          <span className="v2-invx-topic-more" data-tag-more>
            +{list.length}
          </span>
        ) : null}
      </span>
      {list.length ? (
        <>
          {visible.map((tag, index) => chip(tag, index))}
          {hidden ? (
            <span className="v2-invx-topic-more" title={list.slice(visible.length).join(', ')}>
              +{hidden}
            </span>
          ) : null}
        </>
      ) : (
        <span className="v2-invx-topic-none">—</span>
      )}
    </span>
  );
}

function formatDay(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function mapRow(p) {
  /* A row is a label, and the click-to-preview sheet renders whatever the row
     carries. KatexRenderer swaps a drawing block for a rendered image through
     /preview/tikz, so a raw statement put a full figure in the list and in the
     sheet. Stripping here keeps both as text, the way every other dense
     surface already does. */
  const latex = stripStatementMedia(p.latex || p.title || '');
  return {
    id: p.displayId || p.id,
    // `id` stays the display locator the sheet navigates with; comments and
    // review reads still key on the internal record id.
    problemId: p.id,
    displayId: p.displayId || p.id,
    latex,
    previewLatex: previewStatement(latex),
    tags: Array.isArray(p.tags) ? p.tags : Array.isArray(p.topics) ? p.topics : p.topic ? [p.topic] : [],
    stage: toUiStage(p._displayStatus || p.stage || p.status || 'Draft'),
    difficulty: p.difficulty ?? p.quality,
    rating: p.rating ?? p.eloRating ?? 1500,
    authorId: p.authorId || p.author?.id,
    author: p.author || { firstName: 'Author', initials: '??' },
    createdAt: p.createdAt || p.updatedAt,
    updatedAt: p.updatedAt || p.createdAt,
    ...(p._reviewedByMe !== undefined ? { _reviewedByMe: Boolean(p._reviewedByMe) } : {}),
  };
}

const INVENTORY_PAGE_SIZE = 200;
const INVENTORY_MAX_PAGES = 50;

const problemData = (response) =>
  Array.isArray(response?.data) ? response.data : response?.data?.problems || [];

function readCachedProblemList(extraParams = {}) {
  const collected = [];
  let sawResponse = false;
  for (let page = 1; page <= INVENTORY_MAX_PAGES; page += 1) {
    const response = api.peek?.('/problems', {
      params: { ...extraParams, limit: INVENTORY_PAGE_SIZE, page },
    });
    if (!response) break;
    sawResponse = true;
    const data = problemData(response);
    collected.push(...data);
    if (data.length < INVENTORY_PAGE_SIZE) break;
  }
  return sawResponse ? collected : null;
}

function readCachedInventory() {
  const data = readCachedProblemList();
  const archivedData = readCachedProblemList({ stage: 'Archived' });
  if (!data || !archivedData) return null;
  const rows = data.map(mapRow);
  const archived = archivedData.map(mapRow);
  return { rows, historyRows: [...rows, ...archived] };
}

/* The server caps GET /problems at 200 rows and returns a plain array with no
   total. Walk pages until a short page (or a repeated page) so the inventory
   shows the whole bank instead of silently hiding everything after row 200. */
async function fetchAllProblems(extraParams = {}) {
  const collected = [];
  const seen = new Set();
  for (let page = 1; page <= INVENTORY_MAX_PAGES; page += 1) {
    const response = await api.get('/problems', {
      params: { ...extraParams, limit: INVENTORY_PAGE_SIZE, page },
      refresh: true,
    });
    const data = problemData(response);
    let added = 0;
    for (const row of data) {
      const key = String(row?.id ?? row?.displayId ?? `${page}-${added}`);
      if (seen.has(key)) continue;
      seen.add(key);
      collected.push(row);
      added += 1;
    }
    if (data.length < INVENTORY_PAGE_SIZE || added === 0) break;
  }
  return collected;
}

const HISTORY_SERIES = [
  { key: 'Published', color: 'var(--chart-published)' },
  { key: 'Draft', color: 'var(--chart-draft)' },
  { key: 'In review', color: 'var(--chart-review)' },
  { key: 'Needs a fix', color: 'var(--chart-fix)' },
  { key: 'Resolved', color: 'var(--chart-fixed)' },
  { key: 'Ready', color: 'var(--chart-ready)' },
  { key: 'Archived', color: 'var(--chart-archived)' },
];

function buildHistoryData(rows) {
  const byDay = new Map();
  for (const row of rows) {
    if (!row.createdAt) continue;
    const date = new Date(row.createdAt);
    if (Number.isNaN(date.getTime())) continue;
    const stage = toUiStage(row.stage);
    if (!HISTORY_SERIES.some((series) => series.key === stage)) continue;
    const dayKey = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
    if (!byDay.has(dayKey)) {
      byDay.set(dayKey, {
        time: date.getTime(),
        date: date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        fullDate: date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
        counts: Object.fromEntries(HISTORY_SERIES.map((series) => [series.key, 0])),
      });
    }
    byDay.get(dayKey).counts[stage] += 1;
  }

  const totals = Object.fromEntries(HISTORY_SERIES.map((series) => [series.key, 0]));
  return [...byDay.values()]
    .sort((a, b) => a.time - b.time)
    .map((day) => {
      HISTORY_SERIES.forEach((series) => {
        totals[series.key] += day.counts[series.key];
      });
      return { date: day.date, fullDate: day.fullDate, ...totals };
    });
}

/* Keep the hover card off the plot: above the chart when the page has room,
   below it near the top of the viewport. The chart stays readable either way. */
export function placeChartTooltip({
  pointerX,
  chartTop,
  chartBottom,
  viewportWidth,
  tooltipWidth = 224,
  tooltipHeight = 190,
  margin = 8,
}) {
  const half = tooltipWidth / 2;
  const minLeft = margin + half;
  const maxLeft = Math.max(minLeft, viewportWidth - margin - half);
  const above = chartTop - margin - tooltipHeight >= margin;
  return {
    left: Math.min(maxLeft, Math.max(minLeft, pointerX)),
    top: above ? chartTop - margin : chartBottom + margin,
    placement: above ? 'above' : 'below',
  };
}

function HistoryChart({ data }) {
  const [activeIndex, setActiveIndex] = useState(null);
  const [tooltip, setTooltip] = useState(null);
  const keys = HISTORY_SERIES.map((series) => series.key);
  const totals = data.map((point) => keys.reduce((sum, key) => sum + (Number(point[key]) || 0), 0));
  const max = Math.max(1, ...totals);
  const x = (index) => (data.length === 1 ? 50 : (index / (data.length - 1)) * 100);
  const y = (value) => 100 - (value / max) * 100;
  const grid = [0.25, 0.5, 0.75, 1];
  const xLabels = [0, Math.floor((data.length - 1) / 2), data.length - 1].filter(
    (index, position, all) => all.indexOf(index) === position
  );
  const stack = data.map((point) => {
    let sum = 0;
    return keys.map((key) => {
      sum += Number(point[key]) || 0;
      return sum;
    });
  });
  const activePoint = activeIndex == null ? null : data[activeIndex];

  const handlePointerMove = (event) => {
    if (!data.length) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const chartRect = event.currentTarget.closest('.v2-invx-history-chart')?.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    setActiveIndex(Math.round(ratio * (data.length - 1)));
    if (chartRect) {
      setTooltip(
        placeChartTooltip({
          pointerX: event.clientX,
          chartTop: chartRect.top,
          chartBottom: chartRect.bottom,
          viewportWidth: window.innerWidth,
        })
      );
    }
  };

  useEffect(() => {
    if (activeIndex == null) return undefined;
    const clear = () => {
      setActiveIndex(null);
      setTooltip(null);
    };
    // Fixed placement is anchored to the viewport, so a scroll would leave the
    // card behind. Dismiss it instead of letting it drift.
    window.addEventListener('scroll', clear, true);
    return () => window.removeEventListener('scroll', clear, true);
  }, [activeIndex]);

  return (
    <div
      className="v2-invx-history-chart"
      role="img"
      aria-label={`Cumulative problem history from ${data[0].date} to ${data[data.length - 1].date}, ${totals[totals.length - 1]} problems.`}
    >
      <div className="v2-invx-history-chart__y" aria-hidden="true">
        {grid.map((fraction) => (
          <span key={fraction} style={{ top: `${y(max * fraction)}%` }}>
            {Math.round(max * fraction)}
          </span>
        ))}
      </div>
      <div
        className="v2-invx-history-chart__plot"
        onPointerMove={handlePointerMove}
        onPointerLeave={() => {
          setActiveIndex(null);
          setTooltip(null);
        }}
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
          {grid.map((fraction) => (
            <line
              key={fraction}
              x1="0"
              x2="100"
              y1={y(max * fraction)}
              y2={y(max * fraction)}
              stroke="var(--line)"
              strokeDasharray="2 2"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {HISTORY_SERIES.map((series, seriesIndex) => {
            if (!data.some((point) => Number(point[series.key]) > 0)) return null;
            const topPath = data
              .map((point, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(2)},${y(stack[index][seriesIndex]).toFixed(2)}`)
              .join(' ');
            const bottomPath = [...data]
              .reverse()
              .map((point, reverseIndex) => {
                const index = data.length - 1 - reverseIndex;
                const bottom = seriesIndex === 0 ? 0 : stack[index][seriesIndex - 1];
                return `L${x(index).toFixed(2)},${y(bottom).toFixed(2)}`;
              })
              .join(' ');
            return (
              <path
                key={series.key}
                d={`${topPath} ${bottomPath} Z`}
                fill={series.color}
                fillOpacity="0.42"
                stroke={series.color}
                strokeWidth="1.4"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        </svg>
        {activePoint && tooltip ? (
          <>
            <span
              className="v2-invx-history-chart__guide"
              style={{ left: `${x(activeIndex)}%` }}
              aria-hidden="true"
            />
            <div
              className="v2-invx-history-chart__tip"
              role="tooltip"
              style={{
                left: tooltip.left,
                top: tooltip.top,
                transform: `translate(-50%, ${tooltip.placement === 'above' ? '-100%' : '0'})`,
              }}
            >
              <div className="v2-invx-history-chart__tip-date">
                {activePoint.fullDate || activePoint.date}
              </div>
              <div className="v2-invx-history-chart__tip-grid">
                {HISTORY_SERIES.map((series) => (
                  <div className="v2-invx-history-chart__tip-stat" key={series.key}>
                    <span
                      className="v2-invx-history-chart__tip-dot"
                      style={{ background: series.color }}
                      aria-hidden="true"
                    />
                    <span className="v2-invx-history-chart__tip-label">{series.key}</span>
                    <b>{Number(activePoint[series.key]) || 0}</b>
                  </div>
                ))}
              </div>
              <div className="v2-invx-history-chart__tip-total">
                <span>Total</span>
                <b>{totals[activeIndex]}</b>
              </div>
            </div>
          </>
        ) : null}
      </div>
      <div className="v2-invx-history-chart__x" aria-hidden="true">
        {xLabels.map((index) => (
          <span key={index} style={{ left: `${x(index)}%` }}>
            {data[index].date}
          </span>
        ))}
      </div>
    </div>
  );
}

/* Elo is the bank's shape as much as topic or difficulty is: the bands are
   200 points wide so the histogram reads like the rating scale, and every
   band is listed in ascending order rather than by count. */
const ELO_BANDS = [
  { label: 'Under 1200', min: 0, max: 1199 },
  { label: '1200–1399', min: 1200, max: 1399 },
  { label: '1400–1599', min: 1400, max: 1599 },
  { label: '1600–1799', min: 1600, max: 1799 },
  { label: '1800–1999', min: 1800, max: 1999 },
  { label: '2000–2199', min: 2000, max: 2199 },
  { label: '2200–2399', min: 2200, max: 2399 },
  { label: '2400 and up', min: 2400, max: Infinity },
];

function difficultyLabel(value) {
  const numeric = parseInt(value, 10);
  if (!Number.isFinite(numeric) || numeric < 1) return 'Unrated';
  return `${Math.min(10, numeric)}/10`;
}

function BankStats({ rows, onClose }) {
  const dialogRef = useRef(null);
  const stats = useMemo(() => {
    const topics = new Map();
    const difficulties = new Map();
    const stages = new Map();
    const elos = new Map(ELO_BANDS.map((band) => [band.label, 0]));

    rows.forEach((row) => {
      (row.tags || []).forEach((tag) => {
        if (tag) topics.set(tag, (topics.get(tag) || 0) + 1);
      });
      const difficulty = difficultyLabel(row.difficulty);
      difficulties.set(difficulty, (difficulties.get(difficulty) || 0) + 1);
      stages.set(row.stage, (stages.get(row.stage) || 0) + 1);
      const rating = Number(row.rating);
      const band = ELO_BANDS.find(({ min, max }) => rating >= min && rating <= max);
      if (band) elos.set(band.label, elos.get(band.label) + 1);
    });

    const byCount = (a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]));
    const byDifficulty = (a, b) => {
      if (a[0] === 'Unrated') return 1;
      if (b[0] === 'Unrated') return -1;
      return parseInt(a[0], 10) - parseInt(b[0], 10);
    };

    return {
      total: rows.length,
      topics: [...topics.entries()].sort(byCount),
      difficulties: [...difficulties.entries()].sort(byDifficulty),
      stages: [...stages.entries()].sort(byCount),
      elos: [...elos.entries()].filter(([, count]) => count > 0),
    };
  }, [rows]);

  const maxCount = Math.max(
    1,
    ...stats.topics.map(([, count]) => count),
    ...stats.difficulties.map(([, count]) => count),
    ...stats.stages.map(([, count]) => count),
    ...stats.elos.map(([, count]) => count)
  );

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.focus();
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const renderBars = (entries) =>
    entries.map(([label, count]) => (
      <div className="v2-invx-bankstats__row" key={label}>
        <span className="v2-invx-bankstats__label">{label}</span>
        <span className="v2-invx-bankstats__track" aria-hidden="true">
          <span
            className="v2-invx-bankstats__fill"
            style={{ width: `${Math.max(3, Math.round((count / maxCount) * 100))}%` }}
          />
        </span>
        <span className="v2-invx-bankstats__count">{count}</span>
      </div>
    ));

  return createPortal(
    <div className="v2-invx-bankstats-overlay" role="presentation" onClick={onClose}>
      <section
        ref={dialogRef}
        className="v2-invx-bankstats"
        role="dialog"
        aria-modal="true"
        aria-labelledby="v2-bank-stats-title"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="v2-invx-bankstats__head">
          <div>
            <h2 id="v2-bank-stats-title" className="v2-invx-bankstats__title">Bank stats</h2>
            <p className="v2-invx-bankstats__subtitle">
              {stats.total} problem{stats.total === 1 ? '' : 's'} in this workspace
            </p>
          </div>
          <button
            type="button"
            className="v2-invx-bankstats__close"
            aria-label="Close bank stats"
            onClick={onClose}
          >
            <X size={16} strokeWidth={1.8} />
          </button>
        </header>
        <div className="v2-invx-bankstats__body">
          <section>
            <h3 className="v2-invx-bankstats__group">By topic</h3>
            {stats.topics.length ? renderBars(stats.topics) : <p className="v2-invx-bankstats__empty">No tags yet.</p>}
          </section>
          <section>
            <h3 className="v2-invx-bankstats__group">By difficulty</h3>
            {renderBars(stats.difficulties)}
          </section>
          <section>
            <h3 className="v2-invx-bankstats__group">By Elo</h3>
            {stats.elos.length ? renderBars(stats.elos) : <p className="v2-invx-bankstats__empty">No ratings yet.</p>}
          </section>
          <section>
            <h3 className="v2-invx-bankstats__group">By stage</h3>
            {stats.stages.length ? renderBars(stats.stages) : <p className="v2-invx-bankstats__empty">No stages yet.</p>}
          </section>
        </div>
      </section>
    </div>,
    document.body
  );
}

// Sort field and direction are a desk preference like the column layout, so
// they are read back with the same care: an unknown field or direction from an
// older build falls back to the default rather than leaving the table unsorted.
const SORT_FIELDS = ['newest', 'code', 'stmt', 'tags', 'rating', 'stage', 'author', 'date'];

const readInventorySort = () => {
  try {
    const saved = JSON.parse(localStorage.getItem('prose:inventory_sort') || 'null');
    return {
      field: SORT_FIELDS.includes(saved?.field) ? saved.field : 'newest',
      order: saved?.order === 'asc' || saved?.order === 'desc' ? saved.order : 'desc',
    };
  } catch {
    return { field: 'newest', order: 'desc' };
  }
};

// The History graph is opt-in. Missing storage means a new desk starts with
// it closed; only an explicit "on" stored by this switch reopens it.
const GROWTH_KEY = 'prose:inventory_growth';
const readGrowthOpen = () => {
  try {
    return localStorage.getItem(GROWTH_KEY) === '1';
  } catch {
    return false;
  }
};
const writeGrowthOpen = (open) => {
  try {
    localStorage.setItem(GROWTH_KEY, open ? '1' : '0');
  } catch {
    /* preference is best-effort */
  }
};

export default function Inventory() {
  const navigate = useNavigate();
  const { user } = useAuth() || {};
  const [params, setParams] = useSearchParams();
  const urlQ = params.get('q') || '';
  const [searchQuery, setSearchQuery] = useState(urlQ);
  const searchDebounceRef = useRef(null);

  useEffect(() => {
    setSearchQuery(urlQ);
  }, [urlQ]);

  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    };
  }, []);

  const handleSearchChange = (value) => {
    setSearchQuery(value);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(() => {
      setFilter({ q: value.trim() || null });
    }, 300);
  };

  const handleSearchClear = () => {
    setSearchQuery('');
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    setFilter({ q: null });
  };

  const stage = params.get('stage') || '';
  const tagParam = params.get('tags') ?? params.get('topic') ?? '';
  const selectedTags = tagParam.split(',').map((tag) => tag.trim()).filter(Boolean);
  const tagsKey = selectedTags.join(',');
  const tagMode = params.get('tagMode') === 'all' ? 'all' : 'any';
  const range = params.get('range') || '';
  const mine = params.get('mine') === '1';
  const sort = params.get('sort') || 'newest';
  const ratingBand = params.get('rating') || '';

  // Column visibility is a desk preference. The first version hid Author and
  // Date; migrate that untouched pair to the current defaults so existing
  // desks see the full table, while keeping genuinely customized choices.
  const [visibleCols, setVisibleCols] = useState(() => {
    const defaults = { ...DEFAULT_VISIBLE_COLS };
    try {
      const parsed = JSON.parse(localStorage.getItem('prose:inventory_columns') || 'null');
      if (parsed && typeof parsed === 'object') {
        const saved = {};
        COLUMN_DEFS.forEach(({ key }) => {
          if (typeof parsed[key] === 'boolean') saved[key] = parsed[key];
        });
        if (typeof parsed.tags !== 'boolean' && typeof parsed.topic === 'boolean') {
          saved.tags = parsed.topic;
        }
        const matchesLegacy = COLUMN_DEFS.every(({ key }) => saved[key] === LEGACY_VISIBLE_COLS[key]);
        if (!matchesLegacy) return { ...defaults, ...saved };
      }
    } catch {
      /* ignore */
    }
    return defaults;
  });

  // Column widths and order are a desk preference, not shared data: keep them
  // in localStorage so a rearranged table survives reloads without a server round trip.
  const [columnLayout, setColumnLayout] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('prose:inventory_table') || 'null');
      if (saved && Array.isArray(saved.order)) {
        const matchesLegacy =
          saved.order.length === LEGACY_COLUMN_ORDER.length &&
          saved.order.every((key, index) => key === LEGACY_COLUMN_ORDER[index]);
        const source = matchesLegacy ? DEFAULT_COLUMN_ORDER : saved.order;
        const order = [...new Set(source.filter((key) => DEFAULT_COLUMN_ORDER.includes(key)))];
        DEFAULT_COLUMN_ORDER.forEach((key) => {
          if (!order.includes(key)) order.push(key);
        });
        const widths = { ...DEFAULT_COLUMN_WIDTHS };
        COLUMN_DEFS.forEach((column) => {
          if (saved.widths?.[column.key] != null) {
            widths[column.key] = clampColumnWidth(saved.widths[column.key], column.min);
          }
        });
        return { order, widths };
      }
    } catch {
      /* ignore */
    }
    return { order: DEFAULT_COLUMN_ORDER, widths: DEFAULT_COLUMN_WIDTHS };
  });
  const [dragColumn, setDragColumn] = useState(null);

  const [openMenu, setOpenMenu] = useState(null);
  const [tagQuery, setTagQuery] = useState('');
  const [groupByStage, setGroupByStage] = useState(() => {
    try {
      return localStorage.getItem('prose:inventory_group_stage') === '1';
    } catch {
      return false;
    }
  });
  const [collapsedStages, setCollapsedStages] = useState(() => new Set());
  // The History graph switch is a view preference too: it starts closed and
  // the desk opens the way it was left after that.
  const [growthOpen, setGrowthOpen] = useState(readGrowthOpen);
  const [layout, setLayout] = useState(() => {
    try {
      return localStorage.getItem('prose:inventory_layout') === 'board' ? 'board' : 'list';
    } catch {
      return 'list';
    }
  });
  const [savedViews, setSavedViews] = useState([]);
  const [statsOpen, setStatsOpen] = useState(false);
  const [peek, setPeek] = useState(null);

  /* The inventory is a browsing surface: every left-click on a row, code or
     statement opens the preview sheet. Only modified clicks (new tab/window)
     may follow the underlying link. */
  const openRowPreview = (event, row) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    setPeek(row);
  };

  // Sort direction & active column state, restored from the last visit.
  const [sortField, setSortField] = useState(() => readInventorySort().field);
  const [sortOrder, setSortOrder] = useState(() => readInventorySort().order); // 'asc' | 'desc'

  const demoCtx = useOptionalDemo() || {};
  const isDemo = Boolean(demoCtx?.isDemo);
  const initialSnapshot = useMemo(() => readCachedInventory(), []);
  const [rows, setRows] = useState(initialSnapshot?.rows || []);
  const [historyRows, setHistoryRows] = useState(initialSnapshot?.historyRows || []);
  const [loading, setLoading] = useState(!initialSnapshot);
  const showSkeleton = useDelayedLoading(loading);
  const [error, setError] = useState('');

  const actionsRef = useRef(null);
  const listRef = useRef(null);
  const tagInputRef = useRef(null);
  const [listWidth, setListWidth] = useState(0);
  const [baselineWidth, setBaselineWidth] = useState(0);

  useEffect(() => {
    const node = listRef.current;
    if (!node) return undefined;
    const measure = () => {
      const width = node.clientWidth;
      setListWidth(width);
      if (!width) {
        setBaselineWidth(0);
        return;
      }
      const appNode = node.closest('.v2-app');
      const overlay =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(max-width: 600px)').matches;
      if (!appNode || overlay || typeof window === 'undefined') {
        setBaselineWidth(width);
        return;
      }
      const appStyle = getComputedStyle(appNode);
      const sideWidth = parseFloat(appStyle.getPropertyValue('--side')) || 0;
      if (!sideWidth) {
        setBaselineWidth(width);
        return;
      }
      const framePad = parseFloat(appStyle.getPropertyValue('--shell-frame-pad')) || 0;
      const nodeStyle = getComputedStyle(node);
      const marginX =
        (parseFloat(nodeStyle.marginLeft) || 0) + (parseFloat(nodeStyle.marginRight) || 0);
      const borderX = Math.max(0, node.offsetWidth - node.clientWidth);
      setBaselineWidth(
        railBaselineTableWidth({
          viewportWidth: window.innerWidth,
          sideWidth,
          framePad,
          marginX,
          borderX,
          overlay,
          currentWidth: width,
        })
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [layout]);

  useEffect(() => {
    try {
      localStorage.setItem('prose:inventory_columns', JSON.stringify(visibleCols));
      localStorage.setItem('prose:inventory_table', JSON.stringify(columnLayout));
      writeGrowthOpen(growthOpen);
      localStorage.setItem('prose:inventory_sort', JSON.stringify({ field: sortField, order: sortOrder }));
    } catch {
      /* ignore */
    }
  }, [visibleCols, columnLayout, growthOpen, sortField, sortOrder]);

  const startColumnResize = (event, column, edge = 'end') => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const cell = event.currentTarget.closest('.v2-invx-head-cell');
    const startWidth = Math.round(
      cell?.getBoundingClientRect().width || columnLayout.widths[column.key] || column.width
    );
    const onMove = (moveEvent) => {
      const width = resizeColumnToPointer(startWidth, startX, moveEvent.clientX, edge, column.min);
      setColumnLayout((current) => ({ ...current, widths: { ...current.widths, [column.key]: width } }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const dropColumn = (event, targetKey) => {
    event.preventDefault();
    const from = event.dataTransfer?.getData('text/plain') || dragColumn;
    setDragColumn(null);
    if (!from || from === targetKey) return;
    setColumnLayout((current) => ({ ...current, order: reorderColumns(current.order, from, targetKey) }));
  };

  const toggleCol = (colKey) => {
    setVisibleCols((prev) => ({
      ...prev,
      [colKey]: !prev[colKey],
    }));
  };

  const moveColumn = (colKey, direction) => {
    setColumnLayout((current) => {
      const index = current.order.indexOf(colKey);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.order.length) return current;
      const order = [...current.order];
      [order[index], order[target]] = [order[target], order[index]];
      return { ...current, order };
    });
  };

  const setFilter = (patch) => {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([key, value]) => {
      if (value == null || value === '') next.delete(key);
      else next.set(key, String(value));
    });
    setParams(next, { replace: true });
  };

  const load = useCallback(async () => {
    const cached = readCachedInventory();
    if (cached) {
      setRows(cached.rows);
      setHistoryRows(cached.historyRows);
      setLoading(false);
      setError('');
    } else {
      setLoading(true);
      setError('');
    }
    try {
      const [data, archivedData] = await Promise.all([
        fetchAllProblems(),
        fetchAllProblems({ stage: 'Archived' }).catch(() => []),
      ]);
      setRows(data.map(mapRow));
      setHistoryRows([...data, ...archivedData].map(mapRow));
    } catch (err) {
      setError(err.response?.data?.error?.message || "Couldn't load the inventory. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Handle column header clicks for instant sorting: ascending → descending →
  // default ordering. The third click clears the column override.
  const handleSortColumn = (field) => {
    const next = nextColumnSort(field, sortField, sortOrder);
    setSortField(next.field);
    setSortOrder(next.order);
  };

  // A single controller keeps Filter and Display from stacking on top of each
  // other; Escape and any click outside the action cluster close the active menu.
  useEffect(() => {
    if (!openMenu) return undefined;
    const onMouseDown = (e) => {
      if (actionsRef.current && !actionsRef.current.contains(e.target)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenu]);

  useEffect(() => {
    if (openMenu !== 'filter') setTagQuery('');
  }, [openMenu]);

  /* ── Layout switch, saved views and the Kanban board ─────────────────── */

  const switchLayout = (next) => {
    setLayout(next);
    setOpenMenu(null);
    try {
      localStorage.setItem('prose:inventory_layout', next);
    } catch {
      /* preference is best-effort */
    }
  };

  const toggleMenu = (name) => setOpenMenu((current) => (current === name ? null : name));

  const toggleGrowthOpen = () => {
    setGrowthOpen((value) => {
      const next = !value;
      // Save at the click, not on the next effect, so leaving immediately
      // after closing the graph still carries the choice to the next visit.
      writeGrowthOpen(next);
      return next;
    });
  };

  useEffect(() => {
    if (isDemo) return undefined;
    let cancelled = false;
    api
      .get('/views', { params: { surface: 'problems' } })
      .then(({ data }) => {
        if (!cancelled) setSavedViews(Array.isArray(data?.views) ? data.views : Array.isArray(data) ? data : []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isDemo]);

  const applyView = (view) => {
    const filters = view?.filters || {};
    const next = {};
    for (const key of ['q', 'stage', 'range', 'sort', 'rating']) {
      if (filters[key]) next[key] = String(filters[key]);
    }
    const viewTags = filters.tags ?? filters.topic;
    if (viewTags) next.tags = Array.isArray(viewTags) ? viewTags.join(',') : String(viewTags);
    if (filters.tagMode === 'all') next.tagMode = 'all';
    if (filters.mine) next.mine = '1';
    if (filters.layout === 'board' || filters.layout === 'list') switchLayout(filters.layout);
    setParams(next, { replace: true });
  };

  const toggleTagSelection = (tag) => {
    const next = selectedTags.includes(tag)
      ? selectedTags.filter((item) => item !== tag)
      : [...selectedTags, tag];
    setFilter({ tags: next.join(',') || null, tagMode: next.length > 1 ? tagMode : null });
  };

  const addTag = (tag) => {
    if (!selectedTags.includes(tag)) toggleTagSelection(tag);
    setTagQuery('');
    tagInputRef.current?.focus();
  };

  const setTagMode = (mode) => setFilter({ tagMode: mode === 'all' ? 'all' : null });

  const KANBAN_COLUMNS = ['Draft', 'In review', 'Needs a fix', 'Resolved', 'Ready', 'Published'];

  const moveProblemToStage = async (row, column) => {
    const nextStage = toDbStage(column);
    if (!nextStage || toUiStage(row.stage) === column) return;
    const previous = row.stage;
    const previousUpdatedAt = row.updatedAt;
    setRows((current) =>
      current.map((item) => (item.id === row.id ? { ...item, stage: column } : item))
    );
    try {
      const response = await api.put(`/problems/${encodeURIComponent(row.id)}`, {
        stage: nextStage,
        baseUpdatedAt: row.updatedAt,
      });
      const updated = response?.data?.problem || response?.data;
      if (updated?.updatedAt) {
        setRows((current) =>
          current.map((item) =>
            item.id === row.id ? { ...item, updatedAt: updated.updatedAt } : item
          )
        );
      }
    } catch {
      setRows((current) =>
        current.map((item) =>
          item.id === row.id ? { ...item, stage: previous, updatedAt: previousUpdatedAt } : item
        )
      );
    }
  };

  const filtered = useMemo(() => {
    let list = rows.filter((row) => {
      if (stage && toUiStage(row.stage) !== stage) return false;
      if (selectedTags.length) {
        const rowTags = row.tags || [];
        const matches =
          tagMode === 'all'
            ? selectedTags.every((tag) => rowTags.includes(tag))
            : selectedTags.some((tag) => rowTags.includes(tag));
        if (!matches) return false;
      }
      if (mine && row.authorId !== user?.id) return false;
      if (searchQuery) {
        const queryLower = searchQuery.toLowerCase();
        const hay = `${row.displayId} ${row.latex} ${(row.tags || []).join(' ')}`.toLowerCase();
        if (!hay.includes(queryLower)) return false;
      }
      const rating = Number(row.rating);
      if (range === 'low' && rating > 1500) return false;
      if (range === 'high' && rating <= 1500) return false;
      if (ratingBand) {
        const [low, high] = ratingBand.split('-').map(Number);
        if (Number.isFinite(low) && Number.isFinite(high) && (rating < low || rating > high)) return false;
      }
      return true;
    });

    list = [...list].sort((a, b) => {
      const dir = sortOrder === 'asc' ? 1 : -1;
      if (sortField === 'code') {
        return dir * (a.displayId || '').localeCompare(b.displayId || '');
      }
      if (sortField === 'stmt') {
        return dir * (a.latex || '').localeCompare(b.latex || '');
      }
      if (sortField === 'tags') {
        const tA = (a.tags || []).join(' ');
        const tB = (b.tags || []).join(' ');
        return dir * tA.localeCompare(tB);
      }
      if (sortField === 'rating') {
        return dir * (Number(a.rating) - Number(b.rating));
      }
      if (sortField === 'stage') {
        return dir * (a.stage || '').localeCompare(b.stage || '');
      }
      if (sortField === 'author') {
        return dir * authorName(a.author).localeCompare(authorName(b.author));
      }
      if (sortField === 'date') {
        return dir * (new Date(a.createdAt) - new Date(b.createdAt));
      }

      // Default URL sort fallback
      if (sort === 'oldest') return new Date(a.createdAt) - new Date(b.createdAt);
      if (sort === 'rating') return Number(b.rating) - Number(a.rating);
      return new Date(b.createdAt) - new Date(a.createdAt);
    });

    return list;
  }, [rows, stage, tagsKey, tagMode, searchQuery, range, ratingBand, sort, sortField, sortOrder, mine, user?.id]);

  const groups = useMemo(
    () =>
      GROUPS.map((name) => ({ name, rows: filtered.filter((row) => toUiStage(row.stage) === name) })).filter(
        (group) => group.rows.length
      ),
    [filtered]
  );

  const visibleGroups = useMemo(
    () => (groupByStage ? groups : [{ name: null, rows: filtered }]),
    [groupByStage, groups, filtered]
  );

  const boardColumns = useMemo(
    () =>
      KANBAN_COLUMNS.map((name) => ({
        name,
        rows: filtered.filter((row) => toUiStage(row.stage) === name),
      })),
    [filtered]
  );

  const toggleGroupByStage = () => {
    setGroupByStage((value) => {
      try {
        localStorage.setItem('prose:inventory_group_stage', value ? '0' : '1');
      } catch {
        /* preference is best-effort */
      }
      return !value;
    });
  };

  const toggleStageCollapse = (name) => {
    setCollapsedStages((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const historyData = useMemo(() => buildHistoryData(historyRows), [historyRows]);

  const visibleColumnDefs = useMemo(
    () =>
      columnLayout.order
        .map((key) => COLUMN_DEFS.find((column) => column.key === key))
        .filter((column) => column && visibleCols[column.key]),
    [columnLayout.order, visibleCols]
  );

  // Drop secondary tracks only when the open-rail panel cannot hold their
  // minimums. Preferences stay intact, and folding the rail keeps this same
  // column set so only the fluid columns widen instead of a column returning.
  const displayColumnDefs = useMemo(
    () =>
      fitColumnDefs(
        visibleColumnDefs,
        baselineWidth > 0 ? Math.max(0, baselineWidth - TABLE_SIDE_PADDING) : 0
      ),
    [visibleColumnDefs, baselineWidth]
  );

  // Fit the tracks against the open-rail baseline once, then let the browser's
  // fluid track absorb the rail width changes. The columns left of it keep
  // their baseline widths while Elo/Tags/Date stay anchored on the right, so
  // folding the rail never rescales several tracks or slides the row.
  const gridTemplate = useMemo(() => {
    const budget = listWidth > 0 ? Math.max(0, listWidth - TABLE_SIDE_PADDING) : 0;
    const baselineBudget =
      baselineWidth > 0 ? Math.max(0, baselineWidth - TABLE_SIDE_PADDING) : budget;
    return buildColumnTemplate(displayColumnDefs, columnLayout.widths, budget, baselineBudget);
  }, [displayColumnDefs, columnLayout.widths, listWidth, baselineWidth]);

  const readyCount = rows.filter((row) => toUiStage(row.stage) === 'Ready').length;
  const fixCount = rows.filter((row) => toUiStage(row.stage) === 'Needs a fix').length;

  // The bank is the source of truth: a workspace can have dozens of tags, not
  // just the six starter tags this page shipped with. Keep the starter list as
  // a fallback while rows load, and include tags already selected in the URL so
  // a shared filter never loses one of its chips.
  const tagOptions = useMemo(() => {
    const all = new Set([...TAGS, ...selectedTags]);
    rows.forEach((row) => (row.tags || []).forEach((tag) => all.add(tag)));
    return [...all].filter(Boolean).sort((a, b) => a.localeCompare(b));
  }, [rows, tagsKey]);

  const tagSuggestions = useMemo(() => {
    const needle = tagQuery.trim().toLowerCase();
    return tagOptions.filter((tag) => {
      if (selectedTags.includes(tag)) return false;
      return !needle || tag.toLowerCase().includes(needle);
    });
  }, [tagOptions, tagQuery, tagsKey]);
  const visibleTagSuggestions = tagSuggestions.slice(0, TAG_SUGGESTION_LIMIT);
  const hiddenTagCount = tagSuggestions.length - visibleTagSuggestions.length;
  const activeScope = mine
    ? 'mine'
    : stage === 'Ready'
      ? 'ready'
      : stage === 'Needs a fix'
        ? 'needsFix'
        : stage
          ? null
          : 'all';
  const hasExtraFilters = Boolean(
    (activeScope && activeScope !== 'all') ||
      (stage && stage !== 'Ready' && stage !== 'Needs a fix') ||
      selectedTags.length ||
      range ||
      ratingBand
  );
  const displayAdjusted = layout === 'board' || groupByStage || growthOpen;

  const selectScope = (scope) => {
    if (scope === 'all') setFilter({ stage: null, mine: null });
    else if (scope === 'ready') setFilter({ stage: 'Ready', mine: null });
    else if (scope === 'needsFix') setFilter({ stage: 'Needs a fix', mine: null });
    else setFilter({ stage: null, mine: mine ? null : '1' });
  };

  const resetFilters = () => {
    setTagQuery('');
    setFilter({ stage: null, mine: null, tags: null, tagMode: null, range: null, rating: null });
  };

  const setOrdering = (value) => {
    setSortField('newest');
    setSortOrder('desc');
    setFilter({ sort: value });
  };

  const renderSortArrow = (field) => {
    if (sortField !== field) {
      return <ArrowUpDown size={11} strokeWidth={1.5} style={{ opacity: 0.35 }} />;
    }
    return sortOrder === 'asc' ? <ArrowUp size={12} strokeWidth={2.2} /> : <ArrowDown size={12} strokeWidth={2.2} />;
  };

  return (
    <div className="v2-invx">
      <div className="v2-inv-main">
        <Header
          title="Problem inventory"
          crumbs={<b>Inventory</b>}
          right={
            <button
              type="button"
              className="v2-invx-new"
              onClick={() => navigate('/write')}
              title="Write a new problem"
            >
              <Plus size={13} strokeWidth={2} aria-hidden="true" />
              New problem
            </button>
          }
        />

        <div className="v2-invx-viewbar">
          <div className="v2-invx-actions" ref={actionsRef}>
            <label className="v2-invx-search">
              <Search size={15} strokeWidth={1.6} />
              <input
                value={searchQuery}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder="Search problems"
                aria-label="Search inventory"
              />
              {searchQuery ? (
                <button type="button" className="v2-invx-clear" onClick={handleSearchClear} aria-label="Clear search">
                  <X size={12} />
                </button>
              ) : null}
            </label>

            <button
              type="button"
              className={`v2-invx-iconbtn${statsOpen ? ' on' : ''}`}
              aria-label="Bank stats"
              aria-haspopup="dialog"
              aria-expanded={statsOpen}
              onClick={() => setStatsOpen(true)}
              title="Bank stats by topic, difficulty, and stage"
            >
              <BarChart2 size={15} strokeWidth={1.8} />
            </button>

            <button
              type="button"
              className={`v2-invx-iconbtn${openMenu === 'filter' ? ' on' : ''}`}
              aria-label="Filter problems"
              aria-haspopup="dialog"
              aria-expanded={openMenu === 'filter'}
              onClick={() => toggleMenu('filter')}
              title="Filter problems"
            >
              <Filter size={15} strokeWidth={1.8} />
              {hasExtraFilters ? <span className="v2-invx-iconbtn__dot" aria-hidden /> : null}
            </button>

            <button
              type="button"
              className={`v2-invx-iconbtn${openMenu === 'display' ? ' on' : ''}`}
              aria-label="Display options"
              aria-haspopup="dialog"
              aria-expanded={openMenu === 'display'}
              onClick={() => toggleMenu('display')}
              title="Display options and columns"
            >
              <SlidersHorizontal size={15} strokeWidth={1.8} />
              {displayAdjusted ? <span className="v2-invx-iconbtn__dot" aria-hidden /> : null}
            </button>

            {openMenu === 'filter' ? (
              <div className="v2-invx-menu v2-invx-filtermenu" role="dialog" aria-label="Filter problems">
                <div className="v2-invx-menu__head">
                  <b>Filter</b>
                  <button type="button" className="v2-invx-menu__reset" onClick={resetFilters}>
                    Reset
                  </button>
                </div>

                <label className="v2-invx-field">
                  <span className="v2-invx-field__label">View</span>
                  <span className="v2-invx-select">
                    <select
                      value={activeScope || 'custom'}
                      aria-label="Filter by view"
                      onChange={(e) => {
                        if (e.target.value !== 'custom') selectScope(e.target.value);
                      }}
                    >
                      <option value="all">All problems ({rows.length})</option>
                      <option value="ready">Ready ({readyCount})</option>
                      <option value="needsFix">Needs a fix ({fixCount})</option>
                      <option value="mine">Mine</option>
                      {!activeScope ? (
                        <option value="custom" disabled>
                          {stage ? `Stage: ${stage}` : 'Custom filters'}
                        </option>
                      ) : null}
                    </select>
                    <ChevronDown size={13} strokeWidth={1.6} aria-hidden />
                  </span>
                </label>

                <label className="v2-invx-field">
                  <span className="v2-invx-field__label">Stage</span>
                  <span className="v2-invx-select">
                    <select
                      value={stage}
                      aria-label="Filter by stage"
                      onChange={(e) => setFilter({ stage: e.target.value || null, mine: null })}
                    >
                      <option value="">Any stage</option>
                      {GROUPS.map((name) => <option key={name} value={name}>{name}</option>)}
                    </select>
                    <ChevronDown size={13} strokeWidth={1.6} aria-hidden />
                  </span>
                </label>

                <label className="v2-invx-field">
                  <span className="v2-invx-field__label">Elo</span>
                  <span className="v2-invx-select">
                    <select
                      value={range}
                      aria-label="Filter by Elo"
                      onChange={(e) => setFilter({ range: e.target.value || null })}
                    >
                      <option value="">Any Elo</option>
                      <option value="low">Introductory</option>
                      <option value="high">Advanced</option>
                    </select>
                    <ChevronDown size={13} strokeWidth={1.6} aria-hidden />
                  </span>
                </label>

                <div className="v2-invx-field">
                  <div className="v2-invx-field__head">
                    <span className="v2-invx-field__label">Tags</span>
                    {selectedTags.length > 1 ? (
                      <div className="v2-invx-tagmode" role="group" aria-label="Tag match mode">
                        <button type="button" aria-pressed={tagMode === 'any'} onClick={() => setTagMode('any')}>Any tags</button>
                        <button type="button" aria-pressed={tagMode === 'all'} onClick={() => setTagMode('all')}>All tags</button>
                      </div>
                    ) : null}
                  </div>
                  {selectedTags.length ? (
                    <div className="v2-invx-tagselected" aria-label="Selected tags">
                      {selectedTags.map((tag) => (
                        <TagPill key={tag} tag={tag} className="v2-invx-tagchip">
                          {tag}
                          <button
                            type="button"
                            aria-label={`Remove tag ${tag}`}
                            onClick={() => toggleTagSelection(tag)}
                          >
                            <X size={11} strokeWidth={2.1} aria-hidden />
                          </button>
                        </TagPill>
                      ))}
                    </div>
                  ) : null}

                  <div className="v2-invx-tagsearch">
                    <Search size={13} strokeWidth={1.6} aria-hidden />
                    <input
                      ref={tagInputRef}
                      value={tagQuery}
                      onChange={(e) => setTagQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && visibleTagSuggestions.length) {
                          e.preventDefault();
                          addTag(visibleTagSuggestions[0]);
                        } else if (e.key === 'Backspace' && !tagQuery && selectedTags.length) {
                          e.preventDefault();
                          toggleTagSelection(selectedTags[selectedTags.length - 1]);
                        }
                      }}
                      placeholder="Search tags"
                      aria-label="Search tags"
                      role="combobox"
                      aria-autocomplete="list"
                      aria-expanded={visibleTagSuggestions.length > 0}
                      aria-controls={visibleTagSuggestions.length ? 'v2-invx-tag-options' : undefined}
                    />
                    {tagQuery ? (
                      <button
                        type="button"
                        className="v2-invx-tagsearch__clear"
                        aria-label="Clear tag search"
                        onClick={() => {
                          setTagQuery('');
                          tagInputRef.current?.focus();
                        }}
                      >
                        <X size={11} strokeWidth={2} aria-hidden />
                      </button>
                    ) : null}
                  </div>

                  {visibleTagSuggestions.length ? (
                    <div
                      id="v2-invx-tag-options"
                      className="v2-invx-tagresults"
                      role="listbox"
                      aria-label="Tag suggestions"
                    >
                      {visibleTagSuggestions.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          className="v2-invx-tagresult"
                          role="option"
                          aria-selected="false"
                          onClick={() => addTag(tag)}
                        >
                          <span>{tag}</span>
                          <Plus size={11} strokeWidth={1.8} aria-hidden />
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="v2-invx-tagempty">
                      {tagQuery.trim()
                        ? `No tags match “${tagQuery.trim()}”.`
                        : selectedTags.length
                          ? 'All matching tags are selected.'
                          : 'No tags yet.'}
                    </p>
                  )}

                  {hiddenTagCount > 0 ? (
                    <p className="v2-invx-tagmore">+{hiddenTagCount} more — keep typing to narrow.</p>
                  ) : null}
                </div>
              </div>
            ) : null}

            {openMenu === 'display' ? (
              <div className="v2-invx-menu v2-invx-display-popover" role="dialog" aria-label="Display options">
                <div className="v2-invx-menu__head">
                  <b>Display</b>
                </div>

                <div className="v2-invx-segment" role="group" aria-label="Layout">
                  <button
                    type="button"
                    className={layout === 'list' ? 'is-active' : ''}
                    aria-pressed={layout === 'list'}
                    onClick={() => switchLayout('list')}
                  >
                    List
                  </button>
                  <button
                    type="button"
                    className={layout === 'board' ? 'is-active' : ''}
                    aria-pressed={layout === 'board'}
                    onClick={() => switchLayout('board')}
                  >
                    Board
                  </button>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={groupByStage}
                  className="v2-invx-switchrow"
                  onClick={toggleGroupByStage}
                >
                  <span>Group by stage</span>
                  <span className={`v2-invx-switch${groupByStage ? ' on' : ''}`} aria-hidden><span /></span>
                </button>

                <div className="v2-invx-settingrow">
                  <span>Ordering</span>
                  <span className="v2-invx-select v2-invx-select--compact">
                    <select
                      value={sort}
                      aria-label="Order problems"
                      onChange={(e) => setOrdering(e.target.value)}
                    >
                      <option value="newest">Newest</option>
                      <option value="oldest">Oldest</option>
                      <option value="rating">Rating</option>
                    </select>
                    <ChevronDown size={13} strokeWidth={1.6} aria-hidden />
                  </span>
                </div>

                <div className="v2-invx-menu__section">
                  <span className="v2-invx-menu__label">Show</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={growthOpen}
                    className="v2-invx-switchrow"
                    onClick={toggleGrowthOpen}
                  >
                    <span>Growth graph</span>
                    <span className={`v2-invx-switch${growthOpen ? ' on' : ''}`} aria-hidden><span /></span>
                  </button>
                </div>

                <div className="v2-invx-menu__section">
                  <span className="v2-invx-menu__label">Columns</span>
                  <div className="v2-invx-columns">
                    {columnLayout.order.map((key) => {
                      const column = COLUMN_DEFS.find((entry) => entry.key === key);
                      if (!column) return null;
                      const index = columnLayout.order.indexOf(key);
                      const label = COLUMN_MENU_LABELS[key] || column.label;
                      return (
                        <div key={key} className="v2-invx-column-row">
                          <button
                            type="button"
                            className={`v2-invx-column-toggle${visibleCols[key] ? ' on' : ''}`}
                            aria-pressed={visibleCols[key]}
                            title={`${visibleCols[key] ? 'Hide' : 'Show'} ${label}`}
                            onClick={() => toggleCol(key)}
                          >
                            <span className="v2-invx-column-check" aria-hidden>
                              {visibleCols[key] ? <Check size={10} strokeWidth={2.4} /> : null}
                            </span>
                            <span>{label}</span>
                          </button>
                          <span className="v2-invx-column-moves">
                            <button
                              type="button"
                              className="v2-invx-column-move"
                              aria-label={`Move ${label} up`}
                              title={`Move ${label} up`}
                              disabled={index === 0}
                              onClick={() => moveColumn(key, -1)}
                            >
                              <ArrowUp size={11} strokeWidth={2} aria-hidden />
                            </button>
                            <button
                              type="button"
                              className="v2-invx-column-move"
                              aria-label={`Move ${label} down`}
                              title={`Move ${label} down`}
                              disabled={index === columnLayout.order.length - 1}
                              onClick={() => moveColumn(key, 1)}
                            >
                              <ArrowDown size={11} strokeWidth={2} aria-hidden />
                            </button>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {savedViews.length ? (
                  <div className="v2-invx-menu__section">
                    <span className="v2-invx-menu__label">Saved views</span>
                    <div className="v2-invx-saved">
                      {savedViews.map((view) => (
                        <button
                          key={view.id}
                          type="button"
                          className="v2-invx-saved__chip"
                          title={`Apply ${view.name}`}
                          onClick={() => {
                            applyView(view);
                            setOpenMenu(null);
                          }}
                        >
                          {view.name}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {hasExtraFilters ? (
            <div className="v2-invx-activefilters" aria-label="Active filters">
              {activeScope && activeScope !== 'all' ? (
                <button
                  type="button"
                  className="v2-invx-filterchip"
                  aria-label={`Remove view filter: ${activeScope === 'mine' ? 'Mine' : activeScope === 'ready' ? 'Ready' : 'Needs a fix'}`}
                  onClick={() => selectScope('all')}
                >
                  {activeScope === 'mine' ? 'Mine' : activeScope === 'ready' ? 'Ready' : 'Needs a fix'}{' '}
                  <X size={11} aria-hidden />
                </button>
              ) : null}
              {stage && stage !== 'Ready' && stage !== 'Needs a fix' ? (
                <button
                  type="button"
                  className="v2-invx-filterchip"
                  aria-label={`Remove stage filter: ${stage}`}
                  onClick={() => setFilter({ stage: null })}
                >
                  {stage} <X size={11} aria-hidden />
                </button>
              ) : null}
              {selectedTags.length ? (
                <button
                  type="button"
                  className="v2-invx-filterchip"
                  aria-label={`Remove tag filter: ${selectedTags.join(', ')}`}
                  onClick={() => setFilter({ tags: null, tagMode: null })}
                >
                  {selectedTags.join(', ')} <X size={11} aria-hidden />
                </button>
              ) : null}
              {range ? (
                <button
                  type="button"
                  className="v2-invx-filterchip"
                  aria-label={`Remove Elo filter: ${range === 'low' ? 'Introductory' : 'Advanced'}`}
                  onClick={() => setFilter({ range: null })}
                >
                  {range === 'low' ? 'Introductory' : 'Advanced'} <X size={11} aria-hidden />
                </button>
              ) : null}
              {ratingBand ? (
                <button
                  type="button"
                  className="v2-invx-filterchip"
                  aria-label={`Remove rating filter: ${RATING_BAND_LABELS[ratingBand] || 'Rating band'}`}
                  onClick={() => setFilter({ rating: null })}
                >
                  {RATING_BAND_LABELS[ratingBand] || 'Rating band'} <X size={11} aria-hidden />
                </button>
              ) : null}
              <button type="button" className="v2-invx-clearall" onClick={resetFilters}>
                Clear
              </button>
            </div>
          ) : null}
        </div>

        {growthOpen && historyData.length ? (
          <section className="v2-invx-history" aria-labelledby="v2-invx-history-title">
            <header className="v2-invx-history__head">
              <div>
                <h2 id="v2-invx-history-title" className="v2-invx-history__title">History</h2>
              </div>
              <div className="v2-invx-history__legend" aria-label="Status legend">
                {HISTORY_SERIES.map((series) => (
                  <span key={series.key} className="v2-invx-history__legend-item">
                    <span className="v2-invx-history__dot" style={{ background: series.color }} aria-hidden="true" />
                    {series.key}
                  </span>
                ))}
              </div>
            </header>
            <div className="v2-invx-history__body">
              <HistoryChart data={historyData} />
            </div>
          </section>
        ) : null}

        {error ? (
          <div className="v2-invx-note" role="alert">
            {error} <button type="button" className="ghost" onClick={load}>Retry</button>
          </div>
        ) : null}
        {!loading && !rows.length && !searchQuery && !stage && !selectedTags.length && !range && !mine && !ratingBand ? (
          <div className="v2-invx-empty" style={{ padding: '48px 24px', textAlign: 'center' }}>
            <p style={{ margin: '0 0 16px', color: 'var(--t2)', fontSize: 'var(--fs-body)' }}>No problems yet.</p>
            <button type="button" className="btn primary" onClick={() => navigate('/write')}>
              Write a problem
            </button>
          </div>
        ) : !loading && !groups.length ? (
          <div className="v2-invx-note">
            No problems match those filters.{' '}
            <button type="button" className="ghost" onClick={() => setParams({}, { replace: true })}>
              Clear filters
            </button>
          </div>
        ) : null}

        {/* Board view (Kanban) — the same filtered set, grouped into the six
            working stages, Published included. Dragging a card writes the
            stage through PUT /problems/:id and rolls back if the server
            rejects it. */}
        {layout === 'board' ? (
          <div className="v2-invx-board" role="list" aria-label="Problem board">
            {boardColumns.map((column) => (
              <section
                key={column.name}
                className="v2-invx-board__col"
                aria-label={`${column.name}, ${column.rows.length} problems`}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  const id = event.dataTransfer.getData('text/plain');
                  const row = filtered.find((item) => String(item.id) === id);
                  if (row) moveProblemToStage(row, column.name);
                }}
              >
                <header className="v2-invx-board__head">
                  <span className={`v2-invx-dot ${stageDotKind(column.name)}`} aria-hidden />
                  <b>{column.name}</b>
                  <span className="v2-invx-board__count">{column.rows.length}</span>
                </header>
                <div className="v2-invx-board__cards">
                  {column.rows.map((row) => (
                    <div
                      key={row.id}
                      role="listitem"
                      tabIndex={0}
                      className="v2-invx-card"
                      draggable
                      onDragStart={(event) => event.dataTransfer.setData('text/plain', String(row.id))}
                      onClick={() => setPeek(row)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') setPeek(row);
                      }}
                    >
                      <span className="v2-invx-card__top">
                        <Link
                          to={`/problem/${encodeURIComponent(row.displayId || row.id)}`}
                          className="v2-invx-code"
                          data-no-peek="true"
                          onClick={(event) => openRowPreview(event, row)}
                          title="Preview problem"
                        >
                          {row.displayId}
                        </Link>
                        <span className="v2-invx-card__rating">{formatRating(row.rating)}</span>
                      </span>
                      <Link
                        to={`/problem/${encodeURIComponent(row.displayId || row.id)}`}
                        className="v2-invx-card__stmt v2-invx-stmt-link"
                        data-no-peek="true"
                        onClick={(event) => openRowPreview(event, row)}
                        title="Preview problem"
                      >
                        <KatexRenderer latex={row.previewLatex} preview />
                      </Link>
                      {(row.tags || []).length ? (
                        <span className="v2-invx-card__topic">
                          {row.tags[0]}{row.tags.length > 1 ? ` +${row.tags.length - 1}` : ''}
                        </span>
                      ) : null}
                    </div>
                  ))}
                  {column.rows.length === 0 ? (
                    showSkeleton ? (
                      <>
                        <BoardSkeletonCard />
                        <BoardSkeletonCard />
                      </>
                    ) : (
                      <p className="v2-invx-board__empty">Drop a card here</p>
                    )
                  ) : null}
                </div>
              </section>
            ))}
          </div>
        ) : null}

        {/* Problem Table List */}
        <div className="v2-invx-list" hidden={layout === 'board'} ref={listRef}>
          {/* Universal Sticky Interactive Column Header with Sort Controls */}
          <div className="v2-invx-header" style={{ gridTemplateColumns: gridTemplate }} role="row">
            {displayColumnDefs.map((column, columnIndex) => {
              const edge = columnResizeEdge(displayColumnDefs, columnIndex);
              return (
              <div
                key={column.key}
                className={`v2-invx-head-cell${dragColumn === column.key ? ' is-dragging' : ''}`}
                draggable
                onDragStart={(event) => {
                  setDragColumn(column.key);
                  event.dataTransfer?.setData('text/plain', column.key);
                  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
                }}
                onDragEnd={() => setDragColumn(null)}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => dropColumn(event, column.key)}
              >
                <button
                  type="button"
                  className={`v2-invx-col-btn${sortField === column.key ? ' is-active' : ''}`}
                  onClick={() => handleSortColumn(column.key)}
                  title={`Sort by ${column.label} · drag to move`}
                >
                  <span>{column.label}</span>
                  {renderSortArrow(column.key)}
                </button>
                {column.key !== 'stmt' ? (
                  <span
                    className={`v2-invx-grip${edge === 'start' ? ' v2-invx-grip--start' : ''}`}
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={`Resize ${column.label} column`}
                    onPointerDown={(event) => startColumnResize(event, column, edge)}
                  />
                ) : null}
              </div>
              );
            })}
          </div>

          {showSkeleton && !rows.length ? (
            <InventorySkeletonRows
              count={10}
              gridTemplate={gridTemplate}
              columns={displayColumnDefs}
            />
          ) : null}

          {/* Grouped Problem Rows with High Contrast Ink, Vibrant Badges & Micro-Interactions */}
          {visibleGroups.map((group) => (
            <section key={group.name || 'all'} className="v2-invx-group">
              {group.name ? (
                <h3
                  style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '14px 8px 4px', cursor: 'pointer' }}
                  onClick={() => toggleStageCollapse(group.name)}
                >
                  <span className={`v2-invx-dot ${stageDotKind(group.name)}`} aria-hidden />
                  <b style={{ color: 'var(--t1)', fontSize: 13, fontWeight: 600 }}>{group.name}</b>
                  <span style={{ fontSize: 11, fontWeight: 500, padding: '1px 6px', borderRadius: 4, background: 'var(--hover)', color: 'var(--t3)' }}>
                    {group.rows.length}
                  </span>
                  <ChevronDown
                    size={13}
                    strokeWidth={1.8}
                    style={{
                      marginLeft: 2,
                      color: 'var(--t3)',
                      transform: collapsedStages.has(group.name) ? 'rotate(-90deg)' : 'none',
                      transition: 'transform var(--motion-duration-160) var(--motion-ease-curve-cubic-bezier-0-0-0-2-1)',
                    }}
                  />
                </h3>
              ) : null}

              {(group.name && collapsedStages.has(group.name) ? [] : group.rows).map((row) => {
                return (
                  <div
                    key={row.id}
                    role="row"
                    tabIndex={0}
                    className="v2-invx-row"
                    style={{ gridTemplateColumns: gridTemplate }}
                    onClick={() => setPeek(row)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') setPeek(row);
                    }}
                  >
                    {displayColumnDefs.map((column) => {
                      if (column.key === 'stage') {
                        return (
                          <span key="stage" className="v2-invx-stage-badge">
                            <StagePill stage={row.stage} />
                          </span>
                        );
                      }
                      if (column.key === 'code') {
                        return (
                          <Link
                            key="code"
                            to={`/problem/${encodeURIComponent(row.displayId || row.id)}`}
                            className="v2-invx-code"
                            data-no-peek="true"
                            onClick={(event) => openRowPreview(event, row)}
                            title="Preview problem"
                          >
                            {row.displayId}
                          </Link>
                        );
                      }
                      if (column.key === 'stmt') {
                        return (
                          <Link
                            key="stmt"
                            to={`/problem/${encodeURIComponent(row.displayId || row.id)}`}
                            className="v2-invx-stmt v2-invx-stmt-link"
                            data-no-peek="true"
                            onClick={(event) => openRowPreview(event, row)}
                            title="Preview problem"
                          >
                            <KatexRenderer latex={row.previewLatex} preview />
                          </Link>
                        );
                      }
                      if (column.key === 'tags') {
                        return <InventoryTags key="tags" tags={row.tags || []} />;
                      }
                      if (column.key === 'rating') {
                        return (
                          <span key="rating" className="v2-invx-rating-cell">
                            {formatRating(row.rating)}
                          </span>
                        );
                      }
                      if (column.key === 'author') {
                        const name = authorName(row.author);
                        return (
                          <span key="author" className="v2-invx-author-text" title={name}>
                            {name}
                          </span>
                        );
                      }
                      return (
                        <span key="date" className="v2-invx-date-text">
                          {formatDay(row.createdAt)}
                        </span>
                      );
                    })}
                  </div>
                );
              })}
            </section>
          ))}
        </div>
      </div>
      {statsOpen ? <BankStats rows={rows} onClose={() => setStatsOpen(false)} /> : null}
      <ProblemPeek problem={peek} onClose={() => setPeek(null)} />
    </div>
  );
}
