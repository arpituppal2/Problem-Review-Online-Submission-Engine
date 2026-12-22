import * as React from 'react';
import { cn } from '@/lib/utils';

/** shadcn/ui Textarea: a transparent field inside a wrapper that owns the box. */
export const Textarea = React.forwardRef(function Textarea({ className, ...props }, ref) {
  return (
    <textarea
      ref={ref}
      data-slot="textarea"
      className={cn(
        'flex w-full resize-none border-0 bg-transparent text-sm leading-relaxed text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-0 focus-visible:shadow-none disabled:cursor-not-allowed disabled:opacity-50',
        className
      )}
      {...props}
    />
  );
});

export default Textarea;
