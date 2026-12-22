import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const PICTURE = '\\begin{tikzpicture}\\n  \\\\draw (0,0) -- (1,1);\\n\\\\end{tikzpicture}';

describe('TikZ preview compile timeout', () => {
  const originalBin = process.env.TECTONIC_BIN;
  const originalTimeout = process.env.TIKZ_PREVIEW_COMPILE_TIMEOUT_MS;
  let stubDir = null;

  afterEach(async () => {
    if (originalBin === undefined) delete process.env.TECTONIC_BIN;
    else process.env.TECTONIC_BIN = originalBin;
    if (originalTimeout === undefined) delete process.env.TIKZ_PREVIEW_COMPILE_TIMEOUT_MS;
    else process.env.TIKZ_PREVIEW_COMPILE_TIMEOUT_MS = originalTimeout;
    vi.resetModules();
    if (stubDir) {
      await rm(stubDir, { recursive: true, force: true });
      stubDir = null;
    }
  });

  it('returns TIKZ_TIMEOUT instead of waiting on a stalled compiler', async () => {
    stubDir = await mkdtemp(join(tmpdir(), 'prose-tikz-stub-'));
    const stub = join(stubDir, 'tectonic');
    await writeFile(stub, '#!/bin/sh\nsleep 5\n', 'utf8');
    await chmod(stub, 0o755);
    process.env.TECTONIC_BIN = stub;
    process.env.TIKZ_PREVIEW_COMPILE_TIMEOUT_MS = '250';
    vi.resetModules();

    const { previewTikzSnippet } = await import('../lib/tikzPreview.js');
    const started = Date.now();
    await expect(previewTikzSnippet(PICTURE)).rejects.toMatchObject({
      status: 504,
      code: 'TIKZ_TIMEOUT',
    });
    expect(Date.now() - started).toBeLessThan(3000);
  }, 10000);
});
