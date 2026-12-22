// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CircleAlert, Loader2 } from 'lucide-react';
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from '../components/ui/shadcn/trace.jsx';

afterEach(cleanup);

describe('Trace primitives', () => {
  it('renders a plain line as text with status and hidden icons', () => {
    render(
      <Trace>
        <TraceLine status="error" data-testid="line">
          <TraceIcon><CircleAlert /></TraceIcon>
          <TraceTitle>Failed to load</TraceTitle>
          <TraceDescription>2 of 4</TraceDescription>
        </TraceLine>
      </Trace>
    );

    expect(document.querySelector('[data-slot="trace"]')).toBeTruthy();
    const line = screen.getByTestId('line');
    expect(line.getAttribute('data-slot')).toBe('trace-line');
    expect(line.getAttribute('data-status')).toBe('error');
    const icon = line.querySelector('[data-slot="trace-icon"]');
    expect(icon.getAttribute('aria-hidden')).toBe('true');
    expect(line.querySelector('[data-slot="trace-title"]').textContent).toBe('Failed to load');
    expect(line.querySelector('[data-slot="trace-description"]').textContent).toBe('2 of 4');
  });

  it('turns a line into a trigger with a chevron and nested rail', () => {
    render(
      <Trace>
        <TraceCollapsible defaultOpen={false}>
          <TraceCollapsibleTrigger>
            <TraceLine status="running">
              <TraceIcon><Loader2 /></TraceIcon>
              <TraceTitle>Updating the page metadata</TraceTitle>
            </TraceLine>
          </TraceCollapsibleTrigger>
          <TraceCollapsibleContent>
            <Trace>
              <TraceLine><TraceTitle>Edited app/layout.tsx</TraceTitle></TraceLine>
            </Trace>
          </TraceCollapsibleContent>
        </TraceCollapsible>
      </Trace>
    );

    const trigger = screen.getByRole('button', { name: 'Updating the page metadata' });
    expect(trigger.getAttribute('data-slot')).toBe('trace-collapsible-trigger');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.querySelector('.trace-chevron')).toBeTruthy();
    expect(screen.queryByText('Edited app/layout.tsx')).toBeNull();

    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Edited app/layout.tsx')).toBeTruthy();
    const inner = document.querySelector('[data-slot="trace-collapsible-content-inner"]');
    expect(inner.className).toContain('trace-content-inner');

    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Edited app/layout.tsx')).toBeNull();
  });

  it('defines shimmer styling that stays readable under reduced motion', () => {
    const css = readFileSync('src/components/ui/shadcn/trace.css', 'utf8');
    expect(css).toContain('@keyframes trace-shimmer');
    expect(css).toContain(".trace-line[data-status='running'] .trace-title");
    expect(css).toContain('border-left');
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?background-image: none;[\s\S]*?animation: none;/);
    expect(css).toContain('.trace-trigger[aria-expanded=\'true\'] .trace-chevron');
  });
});
