/* Reordering a flex list is a DOM swap: React moves the nodes and the browser
   paints the new slots at once, so a drag reads as discrete teleports. Capture
   every item's box before the state change, then play the difference after the
   commit. The rows slide past each other instead of stepping.

   WAAPI only, no dependency. Reduced motion keeps the instant swap. */

const KEY_ATTRIBUTE = 'data-section-id';
const DURATION = 180;
const EASING = 'cubic-bezier(0.2, 0, 0, 1)';

export function captureRects(container, selector) {
  const rects = new Map();
  if (!container?.querySelectorAll) return rects;
  container.querySelectorAll(selector).forEach((node) => {
    const key = node.getAttribute(KEY_ATTRIBUTE);
    if (key != null) rects.set(key, node.getBoundingClientRect());
  });
  return rects;
}

export function playRects(container, selector, previous) {
  if (!container?.querySelectorAll || !previous?.size) return 0;
  if (typeof window === 'undefined') return 0;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return 0;

  let played = 0;
  container.querySelectorAll(selector).forEach((node) => {
    const before = previous.get(node.getAttribute(KEY_ATTRIBUTE));
    if (!before || typeof node.animate !== 'function') return;

    // A rapid drag can start a new swap mid-slide. Cancel the old pass before
    // measuring so the new one starts from where the row looks right now.
    node.getAnimations?.().forEach((animation) => animation.cancel());
    const after = node.getBoundingClientRect();
    const dx = before.left - after.left;
    const dy = before.top - after.top;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;

    node.animate(
      [
        { transform: `translate(${dx}px, ${dy}px)` },
        { transform: 'translate(0, 0)' },
      ],
      { duration: DURATION, easing: EASING },
    );
    played += 1;
  });
  return played;
}
