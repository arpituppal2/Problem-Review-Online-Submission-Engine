import React, { cloneElement, useId, useState } from 'react';

/**
 * Tooltip. Shows on hover and on focus (keyboard users get it too) and wires
 * aria-describedby on the trigger only while visible, so the description never
 * points at an element that is not rendered.
 */
export function Tooltip({ label, children }) {
  const id = useId();
  const [open, setOpen] = useState(false);

  const trigger = cloneElement(children, {
    'aria-describedby': open ? id : children.props['aria-describedby'],
  });

  return (
    <span
      className="v2-tooltip-wrap"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {trigger}
      {open ? (
        <span role="tooltip" id={id} className="v2-tooltip">
          {label}
        </span>
      ) : null}
    </span>
  );
}
