import { useCallback, useEffect, useRef } from 'react';

export const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Modal behavior shared by Dialog, the shortcuts sheet, and search.
 *
 * While open it moves focus to the first control (or the supplied control),
 * locks body scroll, traps Tab at the document level, closes on Escape, and
 * restores the exact prior overflow and the opener on close. A window-level
 * trap is deliberate: focus can leave a panel through browser shortcuts or a
 * programmatic move, and Tab must bring it back instead of walking the page.
 */
export function useModal({ open, onClose, panelRef, initialFocusRef }) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const requestClose = useCallback(() => onCloseRef.current?.(), []);

  useEffect(() => {
    if (!open) return undefined;
    const panel = panelRef.current;
    if (!panel) return undefined;

    const opener = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    const focusables = () => [...panel.querySelectorAll(FOCUSABLE)];

    document.body.style.overflow = 'hidden';
    (initialFocusRef?.current || focusables()[0] || panel)?.focus();

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        requestClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (!panel.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      if (opener && typeof opener.focus === 'function') opener.focus();
    };
  }, [open, panelRef, initialFocusRef, requestClose]);

  return requestClose;
}
