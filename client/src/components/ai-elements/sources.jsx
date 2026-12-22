import { ArrowUpRight, ChevronDown, Globe } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  isExternalSourceHref,
  safeSourceHref,
  sourceDisplayTitle,
  sourceHostname,
} from '@/lib/sourceLinks';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/shadcn/collapsible';

/**
 * AI Elements — Sources.
 *
 * The rows a reply was built from. A source with a path is a link to a page the
 * member can already open; the rows come from the server trace, never fetched
 * when the fold opens.
 */

export function Sources({ className, children, ...props }) {
  return (
    <Collapsible
      data-slot="sources"
      className={cn('w-full', className)}
      {...props}
    >
      {children}
    </Collapsible>
  );
}

export function SourcesTrigger({ count = 0, className, children, ...props }) {
  const fallback = count > 0
    ? `Used ${count} ${count === 1 ? 'source' : 'sources'}`
    : 'Sources';
  return (
    <CollapsibleTrigger
      data-slot="sources-trigger"
      className={cn(
        'group/sources inline-flex items-center gap-1.5 border-0 bg-transparent p-0 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        className
      )}
      {...props}
    >
      <Globe className="size-4 shrink-0" aria-hidden strokeWidth={1.75} />
      <span>{children || fallback}</span>
      <ChevronDown
        className="size-4 shrink-0 transition-transform duration-150 group-data-[state=open]/sources:rotate-180"
        aria-hidden
        strokeWidth={1.75}
      />
    </CollapsibleTrigger>
  );
}

export function SourcesContent({ className, children, ...props }) {
  return (
    <CollapsibleContent
      data-slot="sources-content"
      className={cn(
        'overflow-hidden data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0',
        className
      )}
      {...props}
    >
      <ul className="mt-1.5 mb-1 ml-2 flex list-none flex-col gap-2 py-0.5 pl-3.5 [border-left:1px_solid_var(--color-border)]">
        {children}
      </ul>
    </CollapsibleContent>
  );
}

export function Source({ href, label, title, className }) {
  const safe = safeSourceHref(href);
  const external = safe ? isExternalSourceHref(safe) : false;
  const rawLabel = String(label || '').trim();
  const domain = safe ? (external ? sourceHostname(safe) : rawLabel) : '';
  const titleText = sourceDisplayTitle({ title, label: rawLabel, href: safe });
  const showDomain = Boolean(domain && domain !== titleText);
  const linkClass = 'group/source inline-flex min-w-0 max-w-full items-center gap-1 text-sm text-muted-foreground no-underline transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:underline focus-visible:underline-offset-2 focus-visible:outline-none';
  const content = (
    <>
      <span className="truncate">{titleText}</span>
      {showDomain ? (
        <>
          <span className="shrink-0" aria-hidden> | </span>
          <span className="shrink-0">{domain}</span>
        </>
      ) : null}
      {safe ? (
        <ArrowUpRight
          className="size-3.5 shrink-0 text-muted-foreground/80 transition-colors group-hover/source:text-foreground"
          aria-hidden
        />
      ) : null}
      {safe && external ? <span className="sr-only"> (opens in a new tab)</span> : null}
    </>
  );
  return (
    <li data-slot="source" className={cn('min-w-0', className)}>
      {safe ? (
        <a
          href={safe}
          {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          className={linkClass}
        >
          {content}
        </a>
      ) : (
        <span className={linkClass}>{content}</span>
      )}
    </li>
  );
}

export default Sources;
