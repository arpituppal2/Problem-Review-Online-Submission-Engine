import * as React from 'react';
import { Check, Copy } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useCopyFeedback } from '@/lib/useCopyFeedback';
import { Button } from '@/components/ui/shadcn/button';

/**
 * shadcn/ui Code Block primitives, adapted from Base Rhea to PROSE's tokens.
 *
 * A code block is a rounded muted surface with a header (language and copy
 * action), scrollable code, optional line numbers and a quiet copy button.
 */

export function CodeBlock({ className, ...props }) {
  return (
    <div
      data-slot="code-block"
      className={cn(
        'group/code-block relative flex w-full min-w-0 flex-col overflow-hidden rounded-2xl bg-muted text-foreground',
        className
      )}
      {...props}
    />
  );
}

export function CodeBlockHeader({ className, ...props }) {
  return (
    <div
      data-slot="code-block-header"
      className={cn('flex min-w-0 shrink-0 items-center gap-2 px-4 pt-3 text-xs text-muted-foreground', className)}
      {...props}
    />
  );
}

export function CodeBlockTitle({ className, ...props }) {
  return (
    <div
      data-slot="code-block-title"
      className={cn('min-w-0 truncate font-sans text-[12.5px] font-medium text-foreground', className)}
      {...props}
    />
  );
}

export function CodeBlockActions({ className, ...props }) {
  return (
    <div
      data-slot="code-block-actions"
      className={cn('ml-auto flex shrink-0 items-center gap-1', className)}
      {...props}
    />
  );
}

export function CodeBlockCopyButton({
  value,
  className,
  onClick,
  ...props
}) {
  const { copied, markCopied, clearTimer } = useCopyFeedback();

  const handleClick = async (event) => {
    onClick?.(event);
    clearTimer();
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : null;
    if (!clipboard || typeof clipboard.writeText !== 'function') return;
    try {
      await clipboard.writeText(String(value || ''));
      markCopied(true);
    } catch {
      // Keep the copy label when the browser refuses the write.
    }
  };

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        data-slot="code-block-copy-button"
        data-copied={copied || undefined}
        aria-label={copied ? 'Code copied' : 'Copy code'}
        className={cn('size-7 text-muted-foreground hover:bg-hover hover:text-foreground', className)}
        onClick={handleClick}
        {...props}
      >
        {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      </Button>
      <span aria-live="polite" className="sr-only">{copied ? 'Code copied' : ''}</span>
    </>
  );
}

export function CodeBlockLine({ number, className, children, ...props }) {
  const empty = children === undefined || children === null || children === '';
  return (
    <span data-slot="code-block-line" className={cn('contents', className)} {...props}>
      {number != null ? (
        <span
          data-slot="code-block-line-number"
          aria-hidden
          className="select-none text-right text-muted-foreground"
        >
          {number}
        </span>
      ) : null}
      <span data-slot="code-block-line-content" className="min-w-0 whitespace-pre">
        {empty ? '\u200b' : children}
      </span>
    </span>
  );
}

export function CodeBlockContent({
  className,
  children,
  lineNumbers = false,
  ...props
}) {
  const numbered = Boolean(lineNumbers);
  return (
    <pre
      data-slot="code-block-content"
      data-numbered={numbered || undefined}
      dir="ltr"
      tabIndex={0}
      className={cn(
        'm-0 min-h-0 min-w-0 overflow-auto bg-transparent px-4 pb-4 pt-2 text-start font-mono text-[12.5px] leading-relaxed outline-none',
        className
      )}
      {...props}
    >
      <code
        data-slot="code-block-code"
        className={cn(
          'grid min-w-max content-start',
          numbered && 'grid-cols-[auto_1fr] gap-x-3'
        )}
      >
        {children}
      </code>
    </pre>
  );
}

export default CodeBlock;
