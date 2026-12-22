import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { isInternalProblemLink } from '@/lib/problemPreviewLinks.js';
import { safeSourceHref, sourceHostname } from '@/lib/sourceLinks';
import { Button } from '@/components/ui/shadcn/button';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/shadcn/hover-card';

/**
 * AI Elements — Inline Citation.
 *
 * A source in the sentence that opens on hover or keyboard focus. The trigger
 * is a secondary Button inside a Hover Card, as in the Base UI AI Elements
 * documentation. External source links open in a new tab and say so for screen
 * readers; internal workspace links stay in the same tab so workspace link
 * handlers (such as problem previews) can handle the click.
 */

export function InlineCitation({ className, ...props }) {
  return (
    <span
      data-slot="inline-citation"
      className={cn('group/inline-citation inline items-baseline', className)}
      {...props}
    />
  );
}

export function InlineCitationText({ className, ...props }) {
  return (
    <span
      data-slot="inline-citation-text"
      className={cn('transition-colors group-hover/inline-citation:bg-accent', className)}
      {...props}
    />
  );
}

const CitationCardContext = createContext(null);

export function InlineCitationCard({
  open: openProp,
  onOpenChange,
  openDelay = 10,
  closeDelay = 100,
  children,
  ...props
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const [timings, setTimings] = useState({ openDelay, closeDelay });
  const contentId = useId();
  const triggerRef = useRef(null);
  const focusInsideRef = useRef(false);
  const open = openProp ?? uncontrolledOpen;
  const setOpen = useCallback((next) => {
    if (!next && focusInsideRef.current) return;
    if (openProp === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  }, [openProp, onOpenChange]);
  const updateTimings = useCallback((nextOpenDelay, nextCloseDelay) => {
    setTimings((previous) => (
      previous.openDelay === nextOpenDelay && previous.closeDelay === nextCloseDelay
        ? previous
        : { openDelay: nextOpenDelay, closeDelay: nextCloseDelay }
    ));
  }, []);
  const contextValue = useMemo(() => ({
    open,
    setOpen,
    contentId,
    triggerRef,
    focusInsideRef,
    updateTimings,
  }), [open, setOpen, contentId, updateTimings]);
  return (
    <CitationCardContext.Provider value={contextValue}>
      <HoverCard
        open={open}
        onOpenChange={setOpen}
        openDelay={timings.openDelay}
        closeDelay={timings.closeDelay}
        {...props}
      >
        {children}
      </HoverCard>
    </CitationCardContext.Provider>
  );
}

export function InlineCitationCardTrigger({
  sources = [],
  label,
  className,
  children,
  delay,
  closeDelay,
  onBlur,
  onKeyDown,
  ...props
}) {
  const context = useContext(CitationCardContext);
  const updateTimings = context?.updateTimings;
  useEffect(() => {
    updateTimings?.(delay ?? 10, closeDelay ?? 100);
  }, [updateTimings, delay, closeDelay]);

  const focusSource = () => {
    if (!context || typeof document === 'undefined') return;
    context.setOpen(true);
    window.setTimeout(() => {
      const content = document.getElementById(context.contentId);
      const target = content?.querySelector('a[href], button');
      target?.focus();
    }, 0);
  };

  const handleBlur = (event) => {
    const next = event.relatedTarget;
    const content = context && typeof document !== 'undefined'
      ? document.getElementById(context.contentId)
      : null;
    if (context && next && content && content.contains(next)) {
      context.focusInsideRef.current = true;
    }
    onBlur?.(event);
  };

  const handleKeyDown = (event) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
      event.preventDefault();
      focusSource();
    }
  };

  const urls = (Array.isArray(sources) ? sources : [sources])
    .map((source) => String(source || '').trim())
    .filter(Boolean);
  const host = sourceHostname(urls[0]);
  const name = label || host || 'Source';
  const suffix = urls.length > 1 ? ` +${urls.length - 1}` : '';
  return (
    <HoverCardTrigger asChild onBlur={handleBlur}>
      <Button
        ref={context?.triggerRef}
        type="button"
        variant="secondary"
        size="xs"
        data-slot="inline-citation-trigger"
        className={cn(
          'h-5 max-w-[16rem] gap-1 truncate rounded-full border-0 bg-secondary px-2.5 text-xs font-medium leading-none text-foreground hover:bg-[color-mix(in_srgb,var(--t1)_8%,var(--hover))]',
          className
        )}
        aria-expanded={context ? context.open : undefined}
        aria-controls={context?.contentId}
        onKeyDown={handleKeyDown}
        {...props}
      >
        {children ?? `${name}${suffix}`}
      </Button>
    </HoverCardTrigger>
  );
}

export function InlineCitationCardBody({
  className,
  onBlur,
  onFocus,
  onEscapeKeyDown,
  ...props
}) {
  const context = useContext(CitationCardContext);
  const handleFocus = (event) => {
    if (context) context.focusInsideRef.current = true;
    onFocus?.(event);
  };
  const handleBlur = (event) => {
    const next = event.relatedTarget;
    if (next && event.currentTarget.contains(next)) {
      onBlur?.(event);
      return;
    }
    if (context) context.focusInsideRef.current = false;
    context?.setOpen(false);
    onBlur?.(event);
  };
  const handleEscapeKeyDown = (event) => {
    if (context) context.focusInsideRef.current = false;
    onEscapeKeyDown?.(event);
  };
  return (
    <HoverCardContent
      id={context?.contentId}
      data-slot="inline-citation-card"
      className={cn('flex w-64 flex-col gap-1 rounded-3xl border-0 p-4 shadow-lg ring-1 ring-border', className)}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onEscapeKeyDown={handleEscapeKeyDown}
      {...props}
    />
  );
}

export function InlineCitationSource({
  title,
  url,
  description,
  label,
  className,
  ...props
}) {
  const href = safeSourceHref(url);
  const name = label || sourceHostname(href) || href || 'Source';
  const problemPreview = isInternalProblemLink(href);
  const internal = problemPreview || href.startsWith('/');
  return (
    <div
      data-slot="inline-citation-source"
      className={cn('flex min-w-0 flex-col gap-1', className)}
      {...props}
    >
      {title ? (
        <div className="line-clamp-2 text-sm font-medium text-foreground">
          {title}
        </div>
      ) : null}
      {description ? (
        <p className="line-clamp-3 text-sm leading-relaxed text-muted-foreground">{description}</p>
      ) : null}
      {href ? (
        <a
          href={href}
          {...(internal ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
          className="inline-flex w-fit max-w-full items-center text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:text-foreground focus-visible:underline focus-visible:outline-none"
        >
          <span className="truncate">{name}</span>
          {problemPreview ? (
            <span className="sr-only"> (opens problem preview)</span>
          ) : !internal ? (
            <span className="sr-only"> (opens in a new tab)</span>
          ) : null}
        </a>
      ) : (
        <span className="truncate text-xs text-muted-foreground">{name}</span>
      )}
    </div>
  );
}

export function InlineCitationQuote({ className, ...props }) {
  return (
    <blockquote
      data-slot="inline-citation-quote"
      className={cn('border-muted border-l-2 pl-3 text-sm italic text-muted-foreground', className)}
      {...props}
    />
  );
}

const CarouselContext = createContext(null);

export function InlineCitationCarousel({
  className,
  children,
  setApi,
  opts: _,
  onTouchStart,
  onTouchEnd,
  ...props
}) {
  const [index, setIndex] = useState(0);
  const [count, setCount] = useState(0);
  const touchX = useRef(null);
  const goTo = useCallback((next) => {
    setIndex(Math.min(Math.max(Number(next) || 0, 0), Math.max(count - 1, 0)));
  }, [count]);
  const value = useMemo(() => ({
    index,
    count,
    setCount,
    goTo,
    next: () => setIndex((current) => Math.min(current + 1, Math.max(count - 1, 0))),
    prev: () => setIndex((current) => Math.max(current - 1, 0)),
  }), [index, count, goTo]);
  const api = useMemo(() => ({
    selectedScrollSnap: () => value.index,
    scrollTo: (next) => value.goTo(next),
    canScrollPrev: () => value.index > 0,
    canScrollNext: () => value.index < Math.max(value.count - 1, 0),
    on: () => {},
    off: () => {},
  }), [value]);
  useEffect(() => {
    setApi?.(api);
  }, [api, setApi]);
  const handleTouchStart = (event) => {
    touchX.current = event.touches?.[0]?.clientX ?? null;
    onTouchStart?.(event);
  };
  const handleTouchEnd = (event) => {
    const start = touchX.current;
    touchX.current = null;
    const end = event.changedTouches?.[0]?.clientX;
    if (start != null && end != null && Math.abs(end - start) > 32) {
      if (end < start) value.next();
      else value.prev();
    }
    onTouchEnd?.(event);
  };
  return (
    <CarouselContext.Provider value={value}>
      <div
        data-slot="inline-citation-carousel"
        role="region"
        aria-roledescription="carousel"
        className={cn('relative', className)}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        {...props}
      >
        {children}
      </div>
    </CarouselContext.Provider>
  );
}

export function InlineCitationCarouselContent({ className, children, ...props }) {
  const context = useContext(CarouselContext);
  const setCount = context?.setCount;
  const items = Children.toArray(children);
  const count = items.length;
  useEffect(() => {
    setCount?.(count);
  }, [setCount, count]);
  useEffect(() => {
    if (context && context.index > Math.max(count - 1, 0)) {
      context.goTo(Math.max(count - 1, 0));
    }
  }, [context, count]);
  const activeIndex = context?.index || 0;
  const offset = activeIndex * 100;
  const renderedItems = items.map((item, itemIndex) => (isValidElement(item)
    ? cloneElement(item, {
      'aria-hidden': itemIndex === activeIndex ? undefined : true,
      'data-active': itemIndex === activeIndex ? 'true' : 'false',
    })
    : item));
  return (
    <div
      data-slot="inline-citation-carousel-content"
      className={cn('overflow-hidden', className)}
      {...props}
    >
      <div
        className="flex transition-transform duration-200"
        style={{ transform: `translateX(-${offset}%)` }}
      >
        {renderedItems}
      </div>
    </div>
  );
}

export function InlineCitationCarouselItem({ className, ...props }) {
  return (
    <div
      data-slot="inline-citation-carousel-item"
      role="group"
      aria-roledescription="slide"
      className={cn('min-w-0 shrink-0 grow-0 basis-full', className)}
      {...props}
    />
  );
}

export function InlineCitationCarouselHeader({ className, ...props }) {
  return (
    <div
      data-slot="inline-citation-carousel-header"
      className={cn('flex items-center justify-between gap-2', className)}
      {...props}
    />
  );
}

export function InlineCitationCarouselIndex({ className, children, ...props }) {
  const context = useContext(CarouselContext);
  const total = Math.max(context?.count || 0, 1);
  const current = Math.min((context?.index || 0) + 1, total);
  return (
    <div
      data-slot="inline-citation-carousel-index"
      aria-live="polite"
      className={cn('ml-auto text-xs tabular-nums text-muted-foreground', className)}
      {...props}
    >
      {children ?? `${current}/${total}`}
    </div>
  );
}

export function InlineCitationCarouselPrev({ className, ...props }) {
  const context = useContext(CarouselContext);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label="Previous source"
      disabled={!context || context.index <= 0}
      onClick={() => context?.prev?.()}
      className={className}
      {...props}
    >
      <ArrowLeft className="size-3.5" aria-hidden />
    </Button>
  );
}

export function InlineCitationCarouselNext({ className, ...props }) {
  const context = useContext(CarouselContext);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label="Next source"
      disabled={!context || context.index >= Math.max(context.count - 1, 0)}
      onClick={() => context?.next?.()}
      className={className}
      {...props}
    >
      <ArrowRight className="size-3.5" aria-hidden />
    </Button>
  );
}
