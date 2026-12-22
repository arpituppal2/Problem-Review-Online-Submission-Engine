// A non-zero exit is not proof of failure. Under TECTONIC_USER the engine runs
// as `tex` behind a root-owned `sudo`, so the ceiling's group kill is refused
// and only the wrapper dies; `close` then reports code === null even though the
// engine finished and wrote its PDF. That is exactly what a cold-cache compile
// on a deployed instance did: 50s of work, a valid document, and a 500 with a warning line
// for an error message. The artifact has to win.
import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const savedEnv = {
  TECTONIC_BIN: process.env.TECTONIC_BIN,
  COMPILE_TIMEOUT_MS: process.env.COMPILE_TIMEOUT_MS,
  TECTONIC_USER: process.env.TECTONIC_USER,
  TMPDIR: process.env.TMPDIR,
};

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prose-tex-artifact-'));
const sandboxRoot = path.join(root, 'tmp');
fs.mkdirSync(sandboxRoot);
const bin = path.join(root, 'tectonic');
// Writes the PDF the way the real engine does, then dies by signal so the
// parent sees `close` with code === null rather than a plain exit code.
fs.writeFileSync(
  bin,
  "#!/bin/sh\nprintf '%%PDF-1.4 fake-but-complete' > document.pdf\nkill -9 $$\n"
);
fs.chmodSync(bin, 0o755);

process.env.TECTONIC_BIN = bin;
process.env.COMPILE_TIMEOUT_MS = '5000';
process.env.TECTONIC_USER = '';
process.env.TMPDIR = sandboxRoot;

const { compileLatex } = await import('../routes/texCompile.js');

afterAll(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(root, { recursive: true, force: true });
});

describe('compile artifacts survive a lost exit status', () => {
  it('keeps the PDF an engine wrote before it was killed', async () => {
    const result = await compileLatex(
      '\\documentclass{article}\\begin{document}recovered\\end{document}'
    );

    expect(result.pdfPath).toMatch(/document\.pdf$/);
    expect(fs.existsSync(result.pdfPath)).toBe(true);
    expect(fs.readFileSync(result.pdfPath, 'utf8')).toContain('%PDF-');
  });
});
