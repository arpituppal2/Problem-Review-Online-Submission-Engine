import React, { useEffect, useRef, useState } from 'react';

/**
 * Menu. role="menu" with roving tabindex; ArrowUp/Down wrap, Home/End jump,
 * Escape closes through onSelect(null). Disabled items are skipped by focus.
 * Optional `icon`, `hint`, `separator` and `autoFocus` fields keep richer
 * popovers (problem actions) on the same keyboard contract as row menus.
 */
export function Menu({ items, onSelect, label = 'Menu', open = true, className = '', autoFocus = false }) {
  const refs = useRef([]);
  const firstEnabled = items.findIndex((item) => !item.disabled);
  const [index, setIndex] = useState(firstEnabled >= 0 ? firstEnabled : 0);

  useEffect(() => {
    if (!open || !autoFocus) return;
    const next = items.findIndex((item) => !item.disabled);
    if (next < 0) return;
    setIndex(next);
    refs.current[next]?.focus();
    // The menu is recreated per open; refreshing focus on item churn would
    // steal it back from the user, so this only follows the open flag.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, autoFocus]);

  if (!open) return null;

  const focusAt = (next) => {
    setIndex(next);
    refs.current[next]?.focus();
  };

  const move = (direction) => {
    if (!items.length) return;
    let next = index;
    for (let step = 0; step < items.length; step += 1) {
      next = (next + direction + items.length) % items.length;
      if (!items[next]?.disabled) {
        focusAt(next);
        return;
      }
    }
  };

  const focusEdge = (edge) => {
    if (!items.length) return;
    const start = edge === 'first' ? 0 : items.length - 1;
    const direction = edge === 'first' ? 1 : -1;
    for (let step = 0; step < items.length; step += 1) {
      const next = (start + direction * step + items.length) % items.length;
      if (!items[next]?.disabled) {
        focusAt(next);
        return;
      }
    }
  };

  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      move(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      move(-1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusEdge('first');
    } else if (event.key === 'End') {
      event.preventDefault();
      focusEdge('last');
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onSelect?.(null);
    }
  };

  return (
    <div role="menu" aria-label={label} className={`v2-menu${className ? ` ${className}` : ''}`} onKeyDown={onKeyDown}>
      {items.map((item, itemIndex) => (
        <React.Fragment key={item.id}>
          {item.separator ? <div className="v2-menu__sep" role="separator" /> : null}
          <button
            ref={(node) => {
              refs.current[itemIndex] = node;
            }}
            type="button"
            role="menuitem"
            className={`v2-menu__item${item.danger ? ' danger' : ''}`}
            tabIndex={itemIndex === index ? 0 : -1}
            disabled={item.disabled}
            aria-disabled={item.disabled || undefined}
            title={item.title || undefined}
            onClick={() => onSelect?.(item.id)}
          >
            {item.icon ? (
              <span className="v2-menu__icon" aria-hidden="true">
                {item.icon}
              </span>
            ) : null}
            <span className="v2-menu__label">{item.label}</span>
            {item.hint ? (
              <span className="v2-menu__hint" aria-hidden="true">
                {item.hint}
              </span>
            ) : null}
          </button>
        </React.Fragment>
      ))}
    </div>
  );
}
