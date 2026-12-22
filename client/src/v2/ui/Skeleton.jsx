import React, { useEffect, useState } from 'react';
import '../styles/skeleton.css';

/*
  Skeletons — static `--hover` blocks, never a shimmer (PROSE-V2-PLAN §6).

  A screen paints a skeleton only after its fetch has run for 300ms, so a fast
  response never flashes placeholder chrome. `useDelayedLoading` owns that
  gate; the shapes below mirror the real rows, cards and desks so the swap to
  data does not shift the layout.

  Everything here is `aria-hidden`; `SkeletonRegion` carries one `role="status"`
  so assistive tech hears "Loading…" once instead of a wall of empty boxes.
*/

export function useDelayedLoading(loading, delay = 300) {
  const [elapsed, setElapsed] = useState(false);

  useEffect(() => {
    if (!loading) {
      setElapsed(false);
      return undefined;
    }
    const timer = window.setTimeout(() => setElapsed(true), delay);
    return () => window.clearTimeout(timer);
  }, [loading, delay]);

  return Boolean(loading && elapsed);
}

const VISUALLY_HIDDEN = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
};

export function SkeletonRegion({ label = 'Loading…', className = '', children }) {
  return (
    <div
      className={`v2-skel-region ${className}`.trim()}
      role="status"
      aria-busy="true"
      aria-live="polite"
    >
      <span style={VISUALLY_HIDDEN}>{label}</span>
      {children}
    </div>
  );
}

export function Skeleton({ width, height = 12, radius = 4, className = '', style }) {
  return (
    <span
      aria-hidden="true"
      className={`v2-skel ${className}`.trim()}
      style={{ width, height, borderRadius: radius, ...style }}
    />
  );
}

export function SkeletonText({ lines = 3, className = '' }) {
  return (
    <span className={`v2-skel-text ${className}`.trim()} aria-hidden="true">
      {Array.from({ length: lines }).map((_, index) => (
        <span
          key={index}
          className="v2-skel"
          style={{ height: 12, width: lines > 1 && index === lines - 1 ? '62%' : '100%' }}
        />
      ))}
    </span>
  );
}

/** Problem / inbox rows: code, two statement lines, a right-hand chip. */
export function SkeletonList({ count = 8, label = 'Loading…' }) {
  return (
    <SkeletonRegion label={label}>
      <span className="v2-skel-list" aria-hidden="true">
        {Array.from({ length: count }).map((_, index) => (
          <span key={index} className="v2-skel-row">
            <span className="v2-skel" style={{ width: 56, height: 12 }} />
            <span className="v2-skel-row__main">
              <span className="v2-skel" style={{ height: 13, width: index % 3 === 0 ? '72%' : '88%' }} />
              <span className="v2-skel" style={{ height: 10, width: '34%' }} />
            </span>
            <span className="v2-skel" style={{ width: 72, height: 16 }} />
          </span>
        ))}
      </span>
    </SkeletonRegion>
  );
}

/** Draft / hub cards: label, title and two body lines. */
export function SkeletonCards({ count = 6, label = 'Loading…' }) {
  return (
    <SkeletonRegion label={label}>
      <span className="v2-skel-card-grid" aria-hidden="true">
        {Array.from({ length: count }).map((_, index) => (
          <span key={index} className="v2-skel-card">
            <span className="v2-skel" style={{ height: 10, width: '38%' }} />
            <span className="v2-skel" style={{ height: 15, width: '86%' }} />
            <span className="v2-skel" style={{ height: 12, width: '100%' }} />
            <span className="v2-skel" style={{ height: 12, width: '64%' }} />
          </span>
        ))}
      </span>
    </SkeletonRegion>
  );
}

/** Table surfaces: exams, owner data and settings tables. */
export function SkeletonTable({ rows = 7, columns = 6, label = 'Loading…' }) {
  return (
    <SkeletonRegion label={label}>
      <span className="v2-skel-table" aria-hidden="true">
        {Array.from({ length: rows }).map((_, rowIndex) => (
          <span
            key={rowIndex}
            className="v2-skel-table__row"
            style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
          >
            {Array.from({ length: columns }).map((_, columnIndex) => (
              <span
                key={columnIndex}
                className="v2-skel"
                style={{ height: 12, width: columnIndex === 0 ? '70%' : '85%' }}
              />
            ))}
          </span>
        ))}
      </span>
    </SkeletonRegion>
  );
}

/** Detail desks: crumb meta, title, rule, then prose. */
export function SkeletonDesk({ lines = 6, label = 'Loading…' }) {
  return (
    <SkeletonRegion label={label} className="v2-skel-desk">
      <span className="v2-skel" style={{ height: 12, width: 168 }} />
      <span className="v2-skel" style={{ height: 26, width: '58%' }} />
      <span className="v2-skel-desk__rule" aria-hidden="true" />
      <SkeletonText lines={lines} />
      <span className="v2-skel" style={{ height: 12, width: '42%' }} />
    </SkeletonRegion>
  );
}
