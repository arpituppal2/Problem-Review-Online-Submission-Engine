import * as React from 'react';
import { cn } from '@/lib/utils';
import {
  Message as MessageRoot,
  MessageContent as MessageBody,
  MessageFooter,
} from '@/components/ui/shadcn/message';
import { Bubble, BubbleContent } from '@/components/ui/shadcn/bubble';
import { Button } from '@/components/ui/shadcn/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/shadcn/tooltip';

/**
 * AI Elements — Message.
 *
 * One turn: the person's message is a muted Bubble aligned to the end with its
 * actions in a footer underneath; the reply is plain markdown with its actions
 * underneath. MessageContent wraps the person's content in the Bubble, and a
 * MessageActions or MessageFooter child stays underneath it.
 */

const MessageFromContext = React.createContext('assistant');

export function Message({ from = 'assistant', align, className, children, ...props }) {
  const side = align || (from === 'user' ? 'end' : 'start');
  return (
    <MessageFromContext.Provider value={from}>
      <MessageRoot
        align={side}
        data-from={from}
        className={cn('ai-message flex-col', className)}
        {...props}
      >
        {children}
      </MessageRoot>
    </MessageFromContext.Provider>
  );
}

export function MessageContent({ from, className, bubbleClassName, children, ...props }) {
  const contextFrom = React.useContext(MessageFromContext);
  const role = from || contextFrom || 'assistant';
  if (role === 'user') {
    const items = React.Children.toArray(children);
    const actions = [];
    const content = [];
    for (const child of items) {
      if (React.isValidElement(child) && (child.type === MessageActions || child.type === MessageFooter)) {
        actions.push(child);
      } else {
        content.push(child);
      }
    }
    return (
      <MessageBody data-from="user" className={cn('gap-2', className)} {...props}>
        <Bubble align="end" variant="muted">
          <BubbleContent className={cn('ai-message-user-content', bubbleClassName)}>{content}</BubbleContent>
        </Bubble>
        {actions}
      </MessageBody>
    );
  }
  return (
    <MessageBody data-from="assistant" className={cn('gap-2', className)} {...props}>
      {children}
    </MessageBody>
  );
}

export function MessageActions({ className, children, ...props }) {
  const from = React.useContext(MessageFromContext);
  return (
    <MessageFooter
      className={cn(from === 'user' ? 'justify-end px-3' : 'px-0', className)}
      {...props}
    >
      {children}
    </MessageFooter>
  );
}

/** One quiet action under a message; its label is the aria-label and tooltip. */
export function MessageAction({
  label,
  tooltip,
  showText = false,
  className,
  children,
  ...props
}) {
  const name = label || tooltip || '';
  const button = (
    <Button
      type="button"
      variant="ghost"
      size={showText ? 'sm' : 'icon-sm'}
      aria-label={name}
      className={cn(
        showText ? 'px-2 text-xs' : 'text-muted-foreground',
        className
      )}
      {...props}
    >
      {children}
      {showText && label ? <span>{label}</span> : null}
    </Button>
  );
  if (!tooltip) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="bottom">{tooltip}</TooltipContent>
    </Tooltip>
  );
}

export default Message;
