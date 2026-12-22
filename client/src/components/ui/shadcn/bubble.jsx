import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * shadcn/ui Bubble primitives, adapted from Base Rhea to PROSE's tokens.
 *
 * A bubble sizes to its content, up to 80% of the row, and aligns to the end
 * for the person's turns. The muted variant matches the quiet chat bubble in
 * the AI Elements Message pattern.
 */

const BubbleVariantContext = React.createContext('default');

export function Bubble({
  variant = 'default',
  align = 'start',
  className,
  children,
  ...props
}) {
  return (
    <div
      data-slot="bubble"
      data-variant={variant}
      data-align={align}
      className={cn(
        'flex w-fit max-w-[80%] min-w-0 flex-col gap-1',
        align === 'end' && 'self-end',
        variant === 'ghost' && 'max-w-full',
        className
      )}
      {...props}
    >
      <BubbleVariantContext.Provider value={variant}>{children}</BubbleVariantContext.Provider>
    </div>
  );
}

const bubbleSurface = {
  default: 'bg-primary text-primary-foreground',
  secondary: 'bg-secondary text-secondary-foreground',
  muted: 'bg-muted text-foreground',
  tinted: 'bg-accent text-foreground',
  outline: 'border-border bg-background text-foreground',
  ghost: 'rounded-none border-transparent bg-transparent p-0',
  destructive: 'bg-destructive/10 text-destructive',
};

export function BubbleContent({ className, ...props }) {
  const variant = React.useContext(BubbleVariantContext);
  const ghost = variant === 'ghost';
  return (
    <div
      data-slot="bubble-content"
      className={cn(
        'w-fit max-w-full min-w-0 overflow-hidden break-words text-sm leading-relaxed',
        ghost ? '' : 'rounded-3xl border border-transparent px-3 py-2.5',
        bubbleSurface[variant] || bubbleSurface.default,
        className
      )}
      {...props}
    />
  );
}

export default Bubble;
