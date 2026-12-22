import React, { useId, useRef } from 'react';
import { X } from 'lucide-react';
import { useModal } from './useModal.js';

/**
 * Dialog. Escape closes, Tab is trapped inside, the first control receives
 * focus on open, and focus returns to the opener on close. Scrim clicks close
 * only when they start on the scrim itself.
 */
export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
  className = '',
  closeButton = false,
  closeLabel = 'Close dialog',
  initialFocus = 'first',
}) {
  const panelRef = useRef(null);
  const titleId = useId();
  const requestClose = useModal({
    open,
    onClose,
    panelRef,
    initialFocusRef: initialFocus === 'panel' ? panelRef : undefined,
  });

  if (!open) return null;

  return (
    <div
      className="v2-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`v2-dialog${className ? ` ${className}` : ''}`}
      >
        <h2 className="v2-dialog__title" id={titleId}>
          {title}
        </h2>
        {closeButton ? (
          <button
            type="button"
            className="v2-dialog__close"
            onClick={requestClose}
            aria-label={closeLabel}
            title={closeLabel}
          >
            <X size={16} strokeWidth={1.7} aria-hidden="true" />
          </button>
        ) : null}
        <div className="v2-dialog__body">{children}</div>
        {footer ? <div className="v2-dialog__footer">{footer}</div> : null}
      </div>
    </div>
  );
}
