// Live TikZ snippet preview — shared by the real route (texCompile.js) and
// the demo proxy (demo.js), so diagrams render in both modes.
//
// Wraps one tikzpicture/tikzcd snippet in a standalone document, compiles it
// through the same sandboxed tectonic path as full PDF export, and rasterizes
// page 1 with pdftoppm. Snippet cache (by content hash) means typing
// re-renders hit RAM, not the engine. Asymptote is NOT supported (no asy
// binary in the image) — callers reject it before reaching here.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile, readFile, rm, chmod } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import crypto from 'node:crypto';
import {
  validateTikzSnippet,
  TIKZ_SECURITY_PREAMBLE,
  buildSafeTectonicEnv,
  sanitizeCompilerStderr,
} from './latexSecurity.js';

const TECTONIC_BIN = process.env.TECTONIC_BIN || 'tectonic';
const TECTONIC_USER = process.env.TECTONIC_USER || '';
const TECTONIC_MINIMAL_ENV = process.env.TECTONIC_MINIMAL_ENV !== '0';
const PDFTOPPM_BIN = process.env.PDFTOPPM_BIN || 'pdftoppm';
// A cold TeX cache can be slow, so keep a real compile allowance (45s) plus
// the 20s rasterize step under the editor's 120s transport timeout. Scout
// replies use a shorter client watchdog with cancellation and a retry.
const COMPILE_TIMEOUT_MS = Number(process.env.TIKZ_PREVIEW_COMPILE_TIMEOUT_MS || 45_000);

export const SYSTEM_PATH = [
  process.env.PATH,
  '/opt/homebrew/bin',
  '/usr/local/bin',
  '/usr/bin',
  '/bin',
]
  .filter(Boolean)
  .join(':');

const RESOLVED_CACHE_DIR =
  process.env.TECTONIC_CACHE_DIR ||
  (existsSync('/var/cache/tectonic') ? '/var/cache/tectonic' : null);

export const TIKZ_PREVIEW_MAX_BYTES = 32 * 1024;
const TIKZ_PREVIEW_TIMEOUT_MS = 20_000;
const TIKZ_PREVIEW_CACHE_TTL_MS = 10 * 60 * 1000;
const TIKZ_PREVIEW_CACHE_MAX = 100;
const tikzPreviewCache = new Map(); // sha256 -> { image, expiresAt }

export const TIKZ_SNIPPET_RE = /\\begin\{(tikzpicture\*?|tikzcd\*?)\}[\s\S]*?\\end\{\1\}/;

const compileQueue = [];
let inflight = 0;
const MAX_CONCURRENT = Number(process.env.MAX_CONCURRENT || 2);
const MAX_QUEUE_DEPTH = 30;

function pumpCompileQueue() {
  while (inflight < MAX_CONCURRENT && compileQueue.length > 0) {
    const item = compileQueue.shift();
    inflight++;
    item.fn()
      .then(item.resolve, item.reject)
      .finally(() => {
        inflight--;
        pumpCompileQueue();
      });
  }
}

function runQueuedCompile(fn) {
  if (compileQueue.length >= MAX_QUEUE_DEPTH) {
    const err = new Error('Compile queue is full — try again shortly.');
    err.status = 429;
    return Promise.reject(err);
  }
  return new Promise((resolve, reject) => {
    compileQueue.push({ fn, resolve, reject });
    pumpCompileQueue();
  });
}

// The commutative-diagram environment lives in the separate `tikz-cd` package,
// not in `tikz`: without it the editor's "Commutative diagram" tab fails with
// "Environment tikzcd undefined" while plain pictures compile fine. Loaded only
// when the snippet actually uses it, so picture previews keep the smaller
// preamble (and skip the extra package fetch).
const TIKZ_CD_ENV_RE = /\\begin\{tikzcd\*?\}/;

// Exported for the preamble regression test: compiling for real needs a TeX
// engine, so CI pins the document it produces instead.
export const wrapTikzSnippet = (code) => `\\documentclass[tikz,border=3pt]{standalone}
\\usepackage{tikz,amsmath,amssymb}${TIKZ_CD_ENV_RE.test(code) ? '\n\\usepackage{tikz-cd}' : ''}
\\usetikzlibrary{arrows.meta,calc,positioning,shapes.geometric,decorations.pathmorphing}
${TIKZ_SECURITY_PREAMBLE}
\\begin{document}
${code}
\\end{document}
`;

function compileLatexSnippet(latex, userSnippet = '', preambleLineCount = 0) {
  return new Promise((resolve, reject) => {
    mkdtemp(join(tmpdir(), 'prose-tikz-'))
      .then(async (dir) => {
        const texPath = join(dir, 'document.tex');
        const pdfPath = join(dir, 'document.pdf');
        await writeFile(texPath, latex, 'utf8');
        if (TECTONIC_USER) {
          await chmod(dir, 0o777);
        }

        const rawEnv = TECTONIC_MINIMAL_ENV
          ? {
              PATH: SYSTEM_PATH,
              HOME: process.env.HOME || homedir() || dir,
              ...(RESOLVED_CACHE_DIR ? { TECTONIC_CACHE_DIR: RESOLVED_CACHE_DIR } : {}),
              TECTONIC_UNTRUSTED_MODE: '1',
              openin_any: 'p',
              openout_any: 'p',
              shell_escape: 'f',
              TMPDIR: dir,
            }
          : {
              ...process.env,
              PATH: SYSTEM_PATH,
              TECTONIC_UNTRUSTED_MODE: '1',
              openin_any: 'p',
              openout_any: 'p',
              shell_escape: 'f',
            };

        const env = buildSafeTectonicEnv(rawEnv);

        const command = TECTONIC_USER
          ? ['sudo', '-u', TECTONIC_USER, '-H', '-E', '--',
             TECTONIC_BIN, '-X', 'compile', '--untrusted', '--outdir', dir, texPath]
          : [TECTONIC_BIN, '-X', 'compile', '--untrusted', '--outdir', dir, texPath];

        const child = spawnDetached(command[0], command.slice(1), { cwd: dir, env });
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          killProcessGroup(child);
        }, COMPILE_TIMEOUT_MS);
        let stderr = '';
        child.stderr.on('data', (chunk) => {
          stderr += chunk.toString();
        });
        child.on('error', (err) => {
          clearTimeout(timer);
          const missing =
            err?.code === 'ENOENT' ||
            /ENOENT|not found|spawn .* ENOENT/i.test(String(err?.message || ''));
          if (missing) {
            const missingErr = new Error(
              'PDF compilation requires Tectonic. Install the tectonic binary on the server.'
            );
            missingErr.status = 503;
            missingErr.code = 'TECTONIC_MISSING';
            reject(missingErr);
            return;
          }
          reject(new Error(`tectonic failed to start: ${err.message}`));
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          if (timedOut) {
            const err = new Error(
              `TikZ compilation timed out after ${Math.round(COMPILE_TIMEOUT_MS / 1000)}s. This is usually a cold TeX package cache; retry — the next compile is often much faster.`
            );
            err.status = 504;
            err.code = 'TIKZ_TIMEOUT';
            reject(err);
          } else if (code !== 0) {
            const detail = sanitizeCompilerStderr(stderr, userSnippet, preambleLineCount);
            const err = new Error(detail || `tectonic exited with code ${code}`);
            err.status = 400;
            reject(err);
          } else {
            resolve({ pdfPath, dir });
          }
        });
      })
      .catch(reject);
  });
}

/* Kill the whole process group, not just the direct child: TeX engines spawn
   helpers (xdvipdfmx) and a shell script may leave a grandchild holding the
   stdio pipes open, which delays `close` long past the timeout. */
const killProcessGroup = (child) => {
  if (process.platform !== 'win32' && child.pid) {
    try {
      process.kill(-child.pid, 'SIGKILL');
      return;
    } catch {
      // Fall through to the single-process kill below.
    }
  }
  child.kill('SIGKILL');
};

const spawnDetached = (bin, args, options) =>
  spawn(bin, args, { ...options, detached: process.platform !== 'win32' });

const rasterizeFirstPage = (pdfPath, outPrefix) =>
  new Promise((resolve, reject) => {
    const child = spawnDetached(PDFTOPPM_BIN, ['-png', '-r', '150', '-singlefile', pdfPath, outPrefix], {
      env: { ...process.env, PATH: SYSTEM_PATH },
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killProcessGroup(child);
    }, TIKZ_PREVIEW_TIMEOUT_MS);
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      const missingErr = new Error(
        /ENOENT|not found/i.test(String(err?.message || ''))
          ? 'Diagram rasterization is unavailable on this server (pdftoppm missing).'
          : `rasterizer failed to start: ${err.message}`
      );
      missingErr.status = /missing/i.test(missingErr.message) ? 503 : 500;
      reject(missingErr);
    });
    child.on('close', (status) => {
      clearTimeout(timer);
      if (timedOut) {
        const err = new Error(
          `Diagram rasterization timed out after ${Math.round(TIKZ_PREVIEW_TIMEOUT_MS / 1000)}s.`
        );
        err.status = 504;
        err.code = 'TIKZ_TIMEOUT';
        reject(err);
      } else if (status !== 0) {
        const err = new Error(stderr.trim().slice(0, 500) || 'Diagram rasterization failed.');
        err.status = 400;
        reject(err);
      } else {
        resolve(`${outPrefix}.png`);
      }
    });
  });

export const previewTikzSnippet = async (code) => {
  if (typeof code !== 'string' || !code.trim()) {
    const err = new Error('Missing diagram snippet.');
    err.status = 400;
    throw err;
  }
  if (Buffer.byteLength(code, 'utf8') > TIKZ_PREVIEW_MAX_BYTES) {
    const err = new Error('Diagram snippet is too large.');
    err.status = 413;
    throw err;
  }
  // Enforce strict environment containment, strip the managed preamble and
  // forbid unsafe LaTeX I/O commands before anything reaches TeX.
  const normalized = validateTikzSnippet(code);

  const key = crypto.createHash('sha256').update(normalized).digest('hex');
  const hit = tikzPreviewCache.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    return { image: hit.image, cached: true };
  }

  return runQueuedCompile(async () => {
    // Re-check cache in case an earlier queued compilation finished while we waited
    const lateHit = tikzPreviewCache.get(key);
    if (lateHit && lateHit.expiresAt > Date.now()) {
      return { image: lateHit.image, cached: true };
    }

    let dir = null;
    try {
      const wrapped = wrapTikzSnippet(normalized);
      const beginDoc = wrapped.indexOf('\\begin{document}');
      const preambleLineCount = beginDoc !== -1 ? wrapped.slice(0, beginDoc).split('\n').length : 0;
      const { pdfPath, dir: sandbox } = await compileLatexSnippet(wrapped, normalized, preambleLineCount);
      dir = sandbox;
      const pngPath = await rasterizeFirstPage(pdfPath, join(dir, 'preview'));
      const png = await readFile(pngPath);
      const image = `data:image/png;base64,${png.toString('base64')}`;
      tikzPreviewCache.set(key, { image, expiresAt: Date.now() + TIKZ_PREVIEW_CACHE_TTL_MS });
      if (tikzPreviewCache.size > TIKZ_PREVIEW_CACHE_MAX) {
        tikzPreviewCache.delete(tikzPreviewCache.keys().next().value);
      }
      return { image, cached: false };
    } finally {
      if (dir) rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });
};

export default previewTikzSnippet;
