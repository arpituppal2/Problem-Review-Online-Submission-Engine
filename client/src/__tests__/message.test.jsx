// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Message, MessageAction, MessageActions, MessageContent } from '../components/ai-elements/message.jsx';
import { MessageFooter } from '../components/ui/shadcn/message.jsx';
import { TooltipProvider } from '../components/ui/shadcn/tooltip.jsx';
import ScoutCodeBlock, { highlightCodeLine } from '../v2/scout/ScoutCodeBlock.jsx';
import { formatDiscussionMarkdown } from '../lib/discussionMarkdown.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('AI Elements Message', () => {
  it('puts the person message in an end-aligned muted bubble with actions underneath', () => {
    const { container } = render(
      <TooltipProvider>
        <Message from="user">
          <MessageContent>
            <p>How do I add a settings dialog?</p>
            <MessageActions>
              <MessageAction label="Copy message" tooltip="Copy message">copy</MessageAction>
              <MessageAction label="Edit message" tooltip="Edit message">edit</MessageAction>
            </MessageActions>
          </MessageContent>
        </Message>
      </TooltipProvider>
    );
    const root = container.querySelector('[data-slot="message"]');
    expect(root.getAttribute('data-from')).toBe('user');
    expect(root.getAttribute('data-align')).toBe('end');
    const body = root.querySelector('[data-slot="message-content"]');
    const bubble = body.querySelector('[data-slot="bubble"]');
    expect(bubble.getAttribute('data-align')).toBe('end');
    expect(bubble.getAttribute('data-variant')).toBe('muted');
    expect(bubble.querySelector('[data-slot="bubble-content"]').textContent).toContain('How do I add a settings dialog?');
    const footer = body.querySelector('[data-slot="message-footer"]');
    expect(footer).toBeTruthy();
    expect(bubble.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(footer.className).toContain('justify-end');
    expect(screen.getByRole('button', { name: 'Copy message' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit message' })).toBeTruthy();
  });

  it('renders the assistant reply as plain content with its footer inside the content', () => {
    const { container } = render(
      <TooltipProvider>
        <Message>
          <MessageContent>
            <p>Install Dialog.</p>
            <MessageActions>
              <MessageAction label="Copy reply" tooltip="Copy Markdown">copy</MessageAction>
            </MessageActions>
          </MessageContent>
        </Message>
      </TooltipProvider>
    );
    const root = container.querySelector('[data-slot="message"]');
    expect(root.getAttribute('data-from')).toBe('assistant');
    expect(root.getAttribute('data-align')).toBe('start');
    const body = root.querySelector('[data-slot="message-content"]');
    expect(body.querySelector('[data-slot="bubble"]')).toBeNull();
    const footer = body.querySelector('[data-slot="message-footer"]');
    expect(footer.className).toContain('px-0');
    expect(footer.contains(screen.getByRole('button', { name: 'Copy reply' }))).toBe(true);
  });

  it('keeps a sibling MessageActions footer underneath the person bubble', () => {
    const { container } = render(
      <TooltipProvider>
        <Message from="user">
          <MessageContent>
            <p>Old caller shape</p>
          </MessageContent>
          <MessageActions>
            <MessageAction label="Edit message" tooltip="Edit message">edit</MessageAction>
          </MessageActions>
        </Message>
      </TooltipProvider>
    );
    const bubble = container.querySelector('[data-slot="bubble"]');
    const footer = container.querySelector('[data-slot="message-footer"]');
    expect(bubble.textContent).toContain('Old caller shape');
    expect(footer).toBeTruthy();
    expect(bubble.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(footer.className).toContain('justify-end');
    expect(container.querySelector('[data-slot="message"]').className).toContain('flex-col');
  });

  it('pulls a direct MessageFooter out of the person bubble', () => {
    const { container } = render(
      <Message from="user">
        <MessageContent>
          <p>Direct footer shape</p>
          <MessageFooter><span>Sent</span></MessageFooter>
        </MessageContent>
      </Message>
    );
    const bubble = container.querySelector('[data-slot="bubble"]');
    const footer = container.querySelector('[data-slot="message-footer"]');
    expect(bubble.textContent).not.toContain('Sent');
    expect(footer.textContent).toContain('Sent');
    expect(bubble.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('ScoutCodeBlock', () => {
  it('shows the language, line numbers and a working copy button', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const code = [
      'npx shadcn@latest add dialog',
      'echo "done"',
    ].join('\n');
    const { container } = render(<ScoutCodeBlock code={code} lang="bash" />);
    expect(container.querySelector('[data-slot="code-block"]')).toBeTruthy();
    expect(container.querySelector('[data-slot="code-block-title"]').textContent).toBe('bash');
    const numbers = [...container.querySelectorAll('[data-slot="code-block-line-number"]')];
    expect(numbers.map((item) => item.textContent)).toEqual(['1', '2']);
    expect(container.querySelector('.scout-code__command').textContent).toBe('npx');
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(code));
    expect(await screen.findByRole('button', { name: 'Code copied' })).toBeTruthy();
  });

  it('does not claim success when the clipboard fails or is missing', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(() => Promise.reject(new Error('denied'))) },
    });
    const { rerender } = render(<ScoutCodeBlock code="echo hi" lang="bash" />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Code copied' })).toBeNull();
    expect(screen.queryByText('Code copied')).toBeNull();

    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    rerender(<ScoutCodeBlock code="echo hi" lang="bash" />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(screen.queryByRole('button', { name: 'Code copied' })).toBeNull();
  });

  it('highlights Python comments and JavaScript keywords', () => {
    const python = highlightCodeLine('x = 1  # note', 'python');
    expect(python.some((token) => token?.props?.className === 'scout-code__comment' && token.props.children.includes('# note'))).toBe(true);
    const js = highlightCodeLine('const x = 1', 'js');
    expect(js.some((token) => token?.props?.className === 'scout-code__keyword' && token.props.children === 'const')).toBe(true);
  });

  it('adds the fence language when Scout asks the Markdown renderer for it', () => {
    const html = formatDiscussionMarkdown('```bash\nnpm run build\n```', { includeCodeLanguage: true });
    expect(html).toContain('data-lang="bash"');
    expect(formatDiscussionMarkdown('```bash\nnpm run build\n```')).not.toContain('data-lang');
  });
});
