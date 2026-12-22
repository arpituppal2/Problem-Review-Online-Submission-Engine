import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * shadcn/ui Message primitives, adapted from Base Rhea to PROSE's tokens.
 *
 * Message owns the row alignment. Content holds the bubble or markdown and an
 * optional footer with actions. The footer aligns with the message side.
 */

const MessageAlignContext = React.createContext('start');

export function Message({
  className,
  align = 'start',
  children,
  ...props
}) {
  return (
    <div
      data-slot="message"
      data-align={align}
      className={cn(
        'group/message relative flex w-full min-w-0 gap-2 text-sm',
        align === 'end' && 'justify-end',
        className
      )}
      {...props}
    >
      <MessageAlignContext.Provider value={align}>{children}</MessageAlignContext.Provider>
    </div>
  );
}

export function MessageContent({ className, ...props }) {
  return (
    <div
      data-slot="message-content"
      className={cn('flex w-full min-w-0 flex-col gap-2.5 break-words', className)}
      {...props}
    />
  );
}

export function MessageFooter({ className, ...props }) {
  const align = React.useContext(MessageAlignContext);
  return (
    <div
      data-slot="message-footer"
      className={cn(
        'flex max-w-full min-w-0 items-center gap-1 text-xs font-medium text-muted-foreground',
        align === 'end' && 'justify-end',
        className
      )}
      {...props}
    />
  );
}

export default Message;
