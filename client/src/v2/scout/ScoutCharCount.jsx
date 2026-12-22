import { scoutMessageLimitState } from './scoutMessageLimit.js';

/**
 * Remaining-character counter. It appears only when the draft is within 200
 * characters of the limit, then counts into negative numbers past 4,000.
 */
export default function ScoutCharCount({ length = 0, className = '' }) {
  const state = scoutMessageLimitState(length);
  if (!state.visible) return null;
  const count = Math.abs(state.remaining);
  const unit = count === 1 ? 'character' : 'characters';
  return (
    <span
      data-scout="char-count"
      className={`scout-char-count${state.over ? ' is-over' : ''}${className ? ` ${className}` : ''}`}
      aria-label={state.over
        ? `${count} ${unit} over the 4,000 character limit`
        : `${state.remaining} ${unit} left`}
      title={state.over ? 'Over the 4,000 character limit' : 'Characters left'}
    >
      {state.remaining} {unit} {state.over ? 'over limit' : 'left'}
    </span>
  );
}
