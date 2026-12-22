// @vitest-environment jsdom
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { post } = vi.hoisted(() => ({ post: vi.fn() }));

vi.mock('../utils/api.js', () => ({
  default: { post },
}));

import KatexRenderer, { fetchTikzPreview, tikzFailureCopy } from '../components/KatexRenderer.jsx';

describe('KatexRenderer TikZ transport', () => {
  beforeEach(() => {
    post.mockReset();
  });

  it('converts a missing transport result into a handled failure', async () => {
    post.mockReturnValue(undefined);

    await expect(
      fetchTikzPreview('\\begin{tikzpicture}\\draw (0,0) -- (1,1);\\end{tikzpicture}')
    ).resolves.toMatchObject({ ok: false });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith(
      '/preview/tikz',
      expect.objectContaining({ code: expect.any(String) }),
      { timeout: 120000 }
    );
  });

  it('classifies a transport timeout and explains it is not a TikZ error', async () => {
    post.mockRejectedValueOnce({ code: 'ECONNABORTED', message: 'timeout of 120000ms exceeded' });

    const result = await fetchTikzPreview('\\begin{tikzpicture}\\draw (0,1) -- (1,0);\\end{tikzpicture}');

    expect(result).toMatchObject({ ok: false, kind: 'timeout', timeoutMs: 120000 });
    expect(tikzFailureCopy(result).title).toBe('TikZ preview timed out');
    expect(tikzFailureCopy(result).explanation).toContain('not a TikZ syntax error');
  });

  it('retries a busy compile queue without waiting on its own inflight request', async () => {
    vi.useFakeTimers();
    try {
      post
        .mockRejectedValueOnce({ response: { status: 429, data: { error: { code: 'QUEUE_FULL', message: 'Busy' } } } })
        .mockResolvedValueOnce({ data: { image: 'data:image/png;base64,retry' } });
      const pending = fetchTikzPreview('\\begin{tikzpicture}\\draw (0,0) -- (2,0);\\end{tikzpicture}');
      await vi.advanceTimersByTimeAsync(1500);
      await expect(pending).resolves.toMatchObject({ ok: true, image: 'data:image/png;base64,retry' });
      expect(post).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('settles as a handled failure when the transport throws synchronously', async () => {
    post.mockImplementationOnce(() => { throw new Error('transport exploded'); });

    await expect(
      fetchTikzPreview('\\begin{tikzpicture}\\draw (0,0) -- (0,2);\\end{tikzpicture}')
    ).resolves.toMatchObject({ ok: false, error: 'transport exploded' });
  });

  it('shows the compiler error and the raw TikZ source', async () => {
    post.mockRejectedValueOnce({
      response: {
        status: 400,
        data: { error: { code: 'TIKZ_COMPILE_FAILED', message: '! Undefined control sequence.' } },
      },
    });

    render(
      <KatexRenderer latex={'\\begin{tikzpicture}\\draw (0,2) -- (2,0);\\end{tikzpicture}'} />
    );

    await waitFor(() => expect(screen.getByText('TikZ compile error')).toBeTruthy(), {
      timeout: 3000,
    });
    expect(screen.getByText('View TikZ source')).toBeTruthy();
    expect(screen.getByText(/Undefined control sequence/)).toBeTruthy();
    expect(screen.getByText(/\\begin\{tikzpicture\}/)).toBeTruthy();
  });
});
