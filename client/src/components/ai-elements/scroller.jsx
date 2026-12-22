import * as React from 'react';
import { ArrowDown } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * AI Elements — Message Scroller.
 *
 * The transcript scrolls itself to the newest turn while the reader is at the
 * bottom, and stops following once they scroll up to read. A button brings
 * them back. It never pulls the viewport away from text they are reading.
 */
export function MessageScroller({
  className,
  children,
  followKey = 0,
  label = 'Scroll to latest',
  ariaBusy,
  ...props
}) {
  const ref = React.useRef(null);
  const following = React.useRef(true);
  const first = React.useRef(true);
  const [detached, setDetached] = React.useState(false);

  const scrollToLatest = React.useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    following.current = true;
    setDetached(false);
  }, []);

  const onScroll = React.useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = gap <= 48;
    following.current = near;
    setDetached(!near);
  }, []);

  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // The first render of a thread always opens at the newest turn; after
    // that a new turn follows only when the reader was already at the bottom.
    if (first.current || following.current) {
      el.scrollTop = el.scrollHeight;
      setDetached(false);
    }
    first.current = false;
    const frame = requestAnimationFrame(() => {
      if (following.current && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [followKey]);

  React.useEffect(() => {
    const el = ref.current;
    const content = el?.firstElementChild;
    if (!el || !content || typeof ResizeObserver === 'undefined') return undefined;
    // Math, images and streaming replies change the height after the turn is
    // committed; while the reader is at the bottom, stay there.
    const observer = new ResizeObserver(() => {
      if (following.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  return (
    <div data-slot="message-scroller" className={cn('relative min-h-0 flex-1', className)}>
      <div
        ref={ref}
        data-slot="message-scroller-viewport"
        role="log"
        aria-live="polite"
        aria-busy={ariaBusy ?? (props['aria-busy'] || undefined)}
        onScroll={onScroll}
        className="absolute inset-0 overflow-y-auto overscroll-contain"
        {...props}
      >
        {children}
      </div>
      {detached ? (
        <button
          type="button"
          aria-label={label}
          title={label}
          onClick={scrollToLatest}
          className="absolute bottom-2 left-1/2 z-10 grid size-8 -translate-x-1/2 place-items-center rounded-full border border-border bg-popover text-muted-foreground shadow-md transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:outline-none"
        >
          <ArrowDown className="size-4" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

export default MessageScroller;
