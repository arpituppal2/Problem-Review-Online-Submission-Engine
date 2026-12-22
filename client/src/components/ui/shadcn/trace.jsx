import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './collapsible';
import './trace.css';

/**
 * shadcn/ui Trace primitives, adapted from Base Rhea to PROSE's Radix
 * Collapsible and theme tokens.
 *
 * Trace is the building block for reasoning, tool calls and tasks. Wrap a
 * TraceLine in a TraceCollapsibleTrigger to make the whole row a button with
 * a rotating chevron; nested content sits behind a quiet left rail.
 */

export function Trace({ className, ...props }) {
  return (
    <div
      data-slot="trace"
      className={cn('flex w-full min-w-0 flex-col gap-2', className)}
      {...props}
    />
  );
}

export function TraceLine({ className, status, ...props }) {
  return (
    <span
      data-slot="trace-line"
      data-status={status}
      className={cn('trace-line', className)}
      {...props}
    />
  );
}

export function TraceIcon({ className, ...props }) {
  return (
    <span
      data-slot="trace-icon"
      aria-hidden="true"
      className={cn('trace-icon', className)}
      {...props}
    />
  );
}

export function TraceTitle({ className, ...props }) {
  return (
    <span
      data-slot="trace-title"
      className={cn('trace-title', className)}
      {...props}
    />
  );
}

export function TraceDescription({ className, ...props }) {
  return (
    <span
      data-slot="trace-description"
      className={cn('trace-description', className)}
      {...props}
    />
  );
}

export function TraceCollapsible({ className, ...props }) {
  return (
    <Collapsible
      data-slot="trace-collapsible"
      className={cn('flex w-full min-w-0 flex-col', className)}
      {...props}
    />
  );
}

export function TraceCollapsibleTrigger({ className, children, ...props }) {
  return (
    <CollapsibleTrigger
      data-slot="trace-collapsible-trigger"
      className={cn('trace-trigger', className)}
      {...props}
    >
      {children}
      <TraceIcon className="trace-chevron">
        <ChevronRight />
      </TraceIcon>
    </CollapsibleTrigger>
  );
}

export function TraceCollapsibleContent({ className, children, ...props }) {
  // Radix unmounts closed panels; Trace rows in PROSE keep their state above
  // the panel.
  return (
    <CollapsibleContent
      data-slot="trace-collapsible-content"
      className="min-w-0 overflow-hidden"
      {...props}
    >
      <div
        data-slot="trace-collapsible-content-inner"
        className={cn('trace-content-inner', className)}
      >
        {children}
      </div>
    </CollapsibleContent>
  );
}

export default Trace;
