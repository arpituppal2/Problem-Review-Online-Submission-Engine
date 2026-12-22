// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const { fetchTikzPreview } = vi.hoisted(() => ({ fetchTikzPreview: vi.fn() }));

vi.mock('../components/KatexRenderer.jsx', () => ({
  fetchTikzPreview,
  tikzFailureCopy: (result = {}) => ({
    title: result.kind === 'timeout' ? 'TikZ preview timed out' : 'TikZ diagram — preview failed',
    explanation: 'This is a preview failure.',
  }),
}));

import { TooltipProvider } from '../components/ui/shadcn/tooltip.jsx';
import ScoutTranscript from '../v2/scout/ScoutTranscript.jsx';
import { extractTikzSnippets, splitScoutReply } from '../v2/scout/scoutReplyParts.js';

afterEach(() => {
  cleanup();
  fetchTikzPreview.mockReset();
});

const FENCED_DOC = [
  "Here's a trefoil:",
  '```latex',
  '\\documentclass[tikz,border=10pt]{standalone}',
  '\\begin{document}',
  '\\begin{tikzpicture}',
  '\\draw (0,0) .. controls (1,2) and (2,-2) .. (3,0);',
  '\\end{tikzpicture}',
  '\\end{document}',
  '```',
  '**That draws the knot.**',
].join('\n');

function transcriptChat(content, trace = {}) {
  return {
    thread: {
      id: 't-1',
      summaryThroughTurn: 0,
      messages: [{ id: 'm-2', role: 'assistant', content, trace, actions: {} }],
    },
    timeline: [],
  };
}

describe('splitScoutReply', () => {
  it('replaces a fenced standalone document with its TikZ snippet', () => {
    const parts = splitScoutReply(FENCED_DOC);
    expect(parts.map((part) => part.type)).toEqual(['text', 'tikz', 'text']);
    expect(parts[1].value).toContain('\\begin{tikzpicture}');
    expect(parts[1].value).toContain('\\end{tikzpicture}');
    expect(parts[1].value).not.toContain('\\documentclass');
    expect(parts[1].value).not.toContain('\\begin{document}');
    expect(parts[0].value).not.toContain('```');
    expect(parts[2].value).toContain('**That draws the knot.**');
  });

  it('keeps ordinary fenced code blocks intact for Markdown', () => {
    const reply = 'Run this:\n```python\nprint(1)\n```\nThen continue.';
    const parts = splitScoutReply(reply);
    expect(parts).toEqual([{ type: 'text', value: reply }]);
  });

  it('wraps a bare standalone drawing without a tikzpicture environment', () => {
    const doc = '\\documentclass[tikz]{standalone}\n\\begin{document}\n\\draw (0,0) -- (1,1);\n\\end{document}';
    const snippets = extractTikzSnippets(doc);
    expect(snippets).toHaveLength(1);
    expect(snippets[0]).toContain('\\begin{tikzpicture}');
    expect(snippets[0]).toContain('\\draw (0,0) -- (1,1);');
  });
});

describe('Scout reply TikZ Markdown', () => {
  it('renders the diagram and the Markdown around a fenced LaTeX reply', async () => {
    fetchTikzPreview.mockResolvedValue({ ok: true, image: 'data:image/png;base64,abc' });
    const { container } = render(<TooltipProvider><ScoutTranscript chat={transcriptChat(FENCED_DOC)} reported={new Set()} /></TooltipProvider>);
    const img = await screen.findByRole('img', { name: "Diagram from Scout's reply" });
    expect(img.getAttribute('src')).toBe('data:image/png;base64,abc');
    expect(fetchTikzPreview).toHaveBeenCalledWith(
      expect.stringContaining('\\begin{tikzpicture}'),
      expect.objectContaining({ force: false, signal: expect.anything() })
    );
    const html = container.querySelector('.scout-prose.msg').innerHTML;
    expect(html).not.toContain('```');
    expect(html).not.toContain('\\documentclass');
    expect(html).not.toContain('\\begin{document}');
    expect(html).toContain('<strong>That draws the knot.</strong>');
  });

  it('renders inline citations in Markdown parts around a TikZ figure', async () => {
    fetchTikzPreview.mockResolvedValue({ ok: true, image: 'data:image/png;base64,abc' });
    const content = [
      "Here's a trefoil [1]:",
      '```latex',
      '\\begin{tikzpicture}',
      '\\draw (0,0) -- (1,1);',
      '\\end{tikzpicture}',
      '```',
      '**That draws the knot.**',
    ].join('\n');
    render(
      <TooltipProvider>
        <ScoutTranscript
          chat={transcriptChat(content, {
            sources: [{ label: 'nextjs.org', title: 'Image docs', snippet: 'Docs', path: 'https://nextjs.org/docs' }],
          })}
          reported={new Set()}
        />
      </TooltipProvider>
    );
    expect(await screen.findByRole('img', { name: "Diagram from Scout's reply" })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Source 1: nextjs.org' })).toBeTruthy();
    expect(screen.queryByText('[1]')).toBeNull();
  });

  it('shows the error and the raw source instead of a stuck loading box', async () => {
    fetchTikzPreview.mockResolvedValue({
      ok: false,
      kind: 'compile',
      error: '! Undefined control sequence.',
    });
    render(<TooltipProvider><ScoutTranscript chat={transcriptChat(FENCED_DOC)} reported={new Set()} /></TooltipProvider>);
    expect(await screen.findByText('TikZ diagram — preview failed')).toBeTruthy();
    expect(screen.getByText('! Undefined control sequence.')).toBeTruthy();
    expect(screen.getByText('View TikZ source')).toBeTruthy();
    expect(screen.queryByText('Rendering diagram…')).toBeNull();
    const source = document.querySelector('.scout-tikz-source code');
    expect(source.textContent).toContain('\\begin{tikzpicture}');
    expect(source.textContent).toContain('\\documentclass');
  });

  it('times out a stalled preview, aborts it, and retries from Try again', async () => {
    vi.useFakeTimers();
    try {
      fetchTikzPreview
        .mockImplementationOnce(() => new Promise(() => {}))
        .mockResolvedValueOnce({ ok: true, image: 'data:image/png;base64,retry' });
      render(<TooltipProvider><ScoutTranscript chat={transcriptChat(FENCED_DOC)} reported={new Set()} /></TooltipProvider>);
      expect(screen.getByText('Rendering diagram…')).toBeTruthy();
      const firstSignal = fetchTikzPreview.mock.calls[0][1].signal;
      expect(firstSignal.aborted).toBe(false);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(25_000);
      });
      expect(firstSignal.aborted).toBe(true);
      expect(screen.getByText('TikZ preview timed out')).toBeTruthy();
      expect(screen.queryByText('Rendering diagram…')).toBeNull();
      expect(screen.getByText('View TikZ source')).toBeTruthy();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByRole('img', { name: "Diagram from Scout's reply" }).getAttribute('src')).toBe('data:image/png;base64,retry');
      expect(fetchTikzPreview).toHaveBeenLastCalledWith(
        expect.stringContaining('\\begin{tikzpicture}'),
        expect.objectContaining({ force: true, signal: expect.anything() })
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
