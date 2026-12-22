import React from 'react';
import { CircleHelp } from 'lucide-react';
import { Tooltip } from '../ui/Tooltip.jsx';
import './ReviewRatingFields.css';

export const RATING_ROWS = [
  {
    key: 'creativity',
    label: 'Creativity',
    help: 'How original the idea is, from routine (1) to insightful (10).',
  },
  {
    key: 'quality',
    label: 'Polish',
    help: 'How finished the writing is, from rough (1) to publishable (10).',
  },
  {
    key: 'difficulty',
    label: 'Perceived difficulty',
    help: 'How hard the problem feels to solve, from easy (1) to hard (10).',
  },
];

export const RATING_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

// An untouched slider is "Unsure", not a zero: it travels as no score at all.
export function reviewScoresFrom(raw) {
  if (!raw || typeof raw !== 'object') return {};
  return RATING_ROWS.reduce((scores, row) => {
    const value = Number(raw[row.key]);
    if (Number.isFinite(value) && value >= 1 && value <= 10) scores[row.key] = value;
    return scores;
  }, {});
}

export function RatingRow({ row, value, onChange }) {
  const current = Number(value) || 0;
  return (
    <div className="v2-rating-row">
      <div className="v2-rating-row__copy">
        <span className="v2-rating-row__label">
          <span className="label">{row.label}</span>
          <span className="v2-rating-row__help">
            <Tooltip label={row.help}>
              <button
                type="button"
                className="v2-rating-row__help-btn"
                aria-label={`About ${row.label}`}
              >
                <CircleHelp size={13} strokeWidth={1.8} aria-hidden="true" />
              </button>
            </Tooltip>
          </span>
        </span>
      </div>
      <label className="v2-rating-row__slider">
        <span className="v2-range" style={{ '--v2-range-fill': current / 10 }}>
          <input
            type="range"
            min="0"
            max="10"
            step="1"
            value={current}
            aria-label={row.label}
            aria-valuetext={current ? `${current} of 10` : 'Unsure'}
            onChange={(event) => onChange(Number(event.target.value) || null)}
          />
        </span>
        <b>{current ? `${current} / 10` : 'Unsure'}</b>
      </label>
    </div>
  );
}

export function ReviewScorePills({ values, className = '' }) {
  const scores = reviewScoresFrom(values);
  const shown = RATING_ROWS.filter((row) => scores[row.key] !== undefined);
  if (!shown.length) return null;
  return (
    <div className={`v2-review-scores${className ? ` ${className}` : ''}`} aria-label="Review scores">
      {shown.map((row) => (
        <span key={row.key} className="v2-review-score">
          {row.label} <b>{scores[row.key]}/10</b>
        </span>
      ))}
    </div>
  );
}

export default function ReviewRatingFields({
  values,
  onChange,
  label = 'Scores (optional)',
  className = '',
}) {
  return (
    <div className={`v2-rating-fields${className ? ` ${className}` : ''}`}>
      <div className="v2-rating-fields__head">
        <span className="k">{label}</span>
        <span>Leave a slider on Unsure to omit that score.</span>
      </div>
      {RATING_ROWS.map((row) => (
        <RatingRow
          key={row.key}
          row={row}
          value={values?.[row.key]}
          onChange={(value) => onChange(row.key, value)}
        />
      ))}
    </div>
  );
}
