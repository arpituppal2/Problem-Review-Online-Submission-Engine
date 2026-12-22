import * as React from 'react';
import { ArrowUp, Square } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/shadcn/button';
import { Textarea } from '@/components/ui/shadcn/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/shadcn/tooltip';

/**
 * AI Elements — Prompt Input.
 *
 * The box that owns the composer: the textarea, an attachments row and a
 * toolbar with the file control, the skills picker and the send button. The
 * box is the border; the field inside has none of its own.
 */
export const PromptInput = React.forwardRef(function PromptInput(
  { className, onSubmit, children, ...props },
  ref
) {
  return (
    <form
      ref={ref}
      data-slot="prompt-input"
      className={cn(
        'flex w-full flex-col rounded-xl border border-border bg-raised shadow-sm transition-shadow  ',
        className
      )}
      onSubmit={onSubmit}
      {...props}
    >
      {children}
    </form>
  );
});

export const PromptInputBody = ({ className, ...props }) => (
  <div data-slot="prompt-input-body" className={cn('min-h-0 flex-1', className)} {...props} />
);

export const PromptInputTextarea = React.forwardRef(function PromptInputTextarea(
  { className, ...props },
  ref
) {
  return (
    <Textarea
      ref={ref}
      data-slot="prompt-input-textarea"
      rows={1}
      className={cn(
        'max-h-40 min-h-[44px] resize-none px-3 pt-2.5 text-[13px] leading-snug text-foreground placeholder:text-muted-foreground',
        className
      )}
      {...props}
    />
  );
});

export const PromptInputFooter = ({ className, ...props }) => (
  <div
    data-slot="prompt-input-footer"
    className={cn('flex items-center justify-between gap-2 px-1.5 pb-1.5', className)}
    {...props}
  />
);

export const PromptInputTools = ({ className, ...props }) => (
  <div
    data-slot="prompt-input-tools"
    className={cn('flex min-w-0 items-center gap-0.5', className)}
    {...props}
  />
);

export const PromptInputButton = React.forwardRef(function PromptInputButton(
  { tooltip, label, className, children, variant = 'ghost', size = 'icon-sm', ...props },
  ref
) {
  const button = (
    <Button
      ref={ref}
      type="button"
      variant={variant}
      size={size}
      aria-label={label}
      className={cn('text-muted-foreground hover:text-foreground', className)}
      {...props}
    >
      {children}
    </Button>
  );
  if (!tooltip) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="top">{tooltip}</TooltipContent>
    </Tooltip>
  );
});

export const PromptInputSubmit = React.forwardRef(function PromptInputSubmit(
  { status = 'ready', disabled, className, children, ...props },
  ref
) {
  const busy = status === 'submitted' || status === 'streaming';
  return (
    <Button
      ref={ref}
      type="submit"
      size="icon"
      aria-label={busy ? 'Stop' : 'Send'}
      disabled={disabled}
      className={cn(
        'rounded-lg transition-opacity',
        disabled && !busy ? 'opacity-40' : '',
        className
      )}
      {...props}
    >
      {children || (busy ? <Square className="size-3.5" aria-hidden /> : <ArrowUp className="size-4" aria-hidden />)}
    </Button>
  );
});

export default PromptInput;
