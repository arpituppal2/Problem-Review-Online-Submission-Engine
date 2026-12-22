import { forwardRef } from 'react';

const VARIANTS = new Set(['primary', 'secondary', 'quiet', 'danger']);
const SIZES = new Set(['sm', 'md']);

/**
 * Button. One primary per view is a review rule, not an API rule — variants
 * exist so surfaces stop re-inventing button markup. `busy` disables the
 * control and announces work via aria-busy; keyboard operation is native.
 */
export const Button = forwardRef(function Button(
  { variant = 'quiet', size = 'md', busy = false, disabled = false, className = '', type = 'button', children, ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      className={`v2-btn v2-btn--${VARIANTS.has(variant) ? variant : 'quiet'} v2-btn--${SIZES.has(size) ? size : 'md'}${className ? ` ${className}` : ''}`}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {children}
    </button>
  );
});
