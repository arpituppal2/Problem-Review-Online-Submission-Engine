// TeX compile routes — folded from the standalone `tex-compile-service/` so the
// exam builder's "Compile to PDF" button works against the PROSE API server
// itself (no second Railway service needed).
//
// Contract (matches client/src/pages/ExamDetail.jsx `handleCompilePdf`):
//   POST /api/compile   authenticated body: { latex: string }  ->  200 { url: "https://<host>/api/pdf/<id>" }
//   GET  /api/pdf/:id   ->  application/pdf (inline)
//
// Security: compiles with Tectonic in `--untrusted` mode (shell-escape and other
// known-insecure engine features disabled) plus TECTONIC_UNTRUSTED_MODE for defense
// in depth. Input is size-limited, compile is time-limited, and concurrency is capped
// so one document can't starve the API process. When tectonic is absent (e.g. local
// dev without the binary) the endpoint returns 503 with code TECTONIC_MISSING so the
// client can show a friendly banner while keeping the .tex download fallback.
//
// Filesystem exposure, measured rather than assumed (2026-09-22, production
// image): `--untrusted` does NOT restrict file reads — \IfFileExists sees
// world-readable files — so the engine runs as a separate unprivileged `tex`
// user (Dockerfile) with an allowlisted environment. Measured results under
// that design: /proc/<api-pid>/environ (DATABASE_URL) REFUSED by the kernel;
// /app source and secrets REFUSED; /proc/self/environ readable but holds only
// the allowlisted vars. Residual risk: world-readable system files and
// existence-probing of tex-readable paths — the Unix default, accepted.

import { Router } from 'express';
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile, readFile, rm, chmod } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { authenticate, requireWorkspaceAccess } from '../middleware/auth.js';
import { compileRateLimiter } from '../middleware/rateLimit.js';
import { previewTikzSnippet, SYSTEM_PATH } from '../lib/tikzPreview.js';
import {
  validateExamLatex,
  validateBundleFileName,
  validateBundleAssetName,
  buildSafeTectonicEnv,
  sanitizeCompilerStderr,
} from '../lib/latexSecurity.js';
import { injectMacroPreamble } from '../lib/latexMacros.js';
import { hasFatalTexError, parseTexDiagnostics } from '../lib/texDiagnostics.js';
import { logSecurityAudit } from '../lib/auditLogger.js';
import prisma from '../lib/db.js';

const RESOLVED_CACHE_DIR =
  process.env.TECTONIC_CACHE_DIR ||
  (existsSync('/var/cache/tectonic') ? '/var/cache/tectonic' : null);

// The identity tectonic drops to. Set by the production image (TECTONIC_USER=tex
// in the Dockerfile, which also installs the one-command sudoers rule). Empty
// outside the image by default, so local dev without a `tex` user is unaffected;
// set TECTONIC_USER=nobody to drop privileges locally too.
const TECTONIC_USER = process.env.TECTONIC_USER || '';
// When true (default), tectonic runs with a minimal allowlisted environment
// instead of a full process.env copy.
const TECTONIC_MINIMAL_ENV = process.env.TECTONIC_MINIMAL_ENV !== '0';

const router = Router();

// WS7.9: the compile request may carry a custom front-page image alongside
// the latex. Multipart: { latex: string, frontpage: file }. JSON bodies with
// only `latex` still work (backward compat).
const compileUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
});

const TECTONIC_BIN = process.env.TECTONIC_BIN || 'tectonic';
const MAX_LATEX_BYTES = 4 * 1024 * 1024; // 4 MB
// The file tree can carry a logo or front-page graphic with the source. Base64
// adds a third to the transferred size, so cap the decoded bundle just below
// the API's 10 MB JSON body limit.
const MAX_BUNDLE_BYTES = 6 * 1024 * 1024;
// A camera-ready booklet compiles in a few seconds. Fifteen seconds is the
// hard ceiling: past that the document is looping on a missing font or a bad
// \input, and a hung process is pure cost on Railway.
const COMPILE_TIMEOUT_MS = Number(process.env.COMPILE_TIMEOUT_MS || 15_000);
// A document that has already printed an unrecoverable error will not produce
// pages, so waiting out the full ceiling only delays the report the author
// needs: the run is killed about a second after the error appears.
const FATAL_ABORT_MS = Number(process.env.FATAL_ABORT_MS || 1_200);
const MAX_CONCURRENT = Number(process.env.MAX_CONCURRENT || 2);
const PDF_TTL_MS = 60 * 60 * 1000; // 1 hour

/* ── Content-hash cache ──────────────────────────────────────────────────
   Identical sources (the common case: re-open an exam, press download again)
   must not spawn Tectonic at all. Key = SHA-256 of the source plus every
   attached asset, so a logo swap invalidates the entry. */
const COMPILE_CACHE = new Map();
const COMPILE_CACHE_MAX = 200;

function sourceHash(latex, extraFiles = []) {
  const hash = crypto.createHash('sha256');
  hash.update(latex, 'utf8');
  for (const file of extraFiles) {
    hash.update(String(file.name || ''), 'utf8');
    if (Buffer.isBuffer(file.buffer)) {
      hash.update(file.buffer);
    } else {
      hash.update(String(file.buffer || file.content || ''), 'utf8');
    }
  }
  return hash.digest('hex');
}

function readCache(hash) {
  const hit = COMPILE_CACHE.get(hash);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    COMPILE_CACHE.delete(hash);
    return null;
  }
  return hit;
}

function writeCache(hash, value) {
  if (COMPILE_CACHE.size >= COMPILE_CACHE_MAX) {
    const oldest = COMPILE_CACHE.keys().next().value;
    if (oldest) COMPILE_CACHE.delete(oldest);
  }
  COMPILE_CACHE.set(hash, value);
}

function bundleAssetMatches(name, buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) return false;
  if (/\.png$/i.test(name)) {
    return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (/\.jpe?g$/i.test(name)) {
    return buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  }
  if (/\.pdf$/i.test(name)) {
    return buffer.subarray(0, 5).toString('latin1') === '%PDF-';
  }
  return false;
}

/* Chrome's built-in PDF viewer labels a framed blob with the blob UUID. The
   only title it reliably reads is the PDF's own /Title metadata, so every
   compile carries the document's visible title (exam title + sheet name).
   XeTeX exposes the Info dictionary through a docinfo special. The value is
   escaped as a PDF literal string and kept ASCII; a font/encoding problem in
   metadata must never stop a booklet from compiling. Injected on the same
   line as \\begin{document} so reported source line numbers do not move. */
export function pdfInfoTitle(title) {
  if (typeof title !== 'string') return '';
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

export function injectPdfTitle(latex, title) {
  const clean = pdfInfoTitle(title);
  if (!clean) return latex;
  const special = `\\special{pdf:docinfo << /Title (${clean}) >>}`;
  if (latex.includes('\\begin{document}')) {
    return latex.replace('\\begin{document}', `${special}\\begin{document}`);
  }
  return `${special}\n${latex}`;
}

// Compiled PDFs are persisted (CompiledPdf table) rather than held in a
// per-process Map: a Railway redeploy used to lose every minted link, and a
// second replica would 404 for PDFs another instance had compiled. Bytes
// live in Postgres for the TTL, then a sweeper deletes them.
let inflight = 0;

function pdfinfoPageCount(filePath) {
  return new Promise((resolve, reject) => {
    execFile('pdfinfo', [filePath], { timeout: 5_000 }, (error, stdout) => {
      if (error) return reject(error);
      resolve(stdout);
    });
  });
}

/* Page count comes from the rendered document, never from an estimate in the
   editor. Tectonic can put page dictionaries inside compressed object streams,
   so a byte scan is only a quick path; the production image installs Poppler
   for the reliable count. Fall back to one page when neither is available. */
export async function countPdfPages(pdf) {
  const buffer = Buffer.from(pdf || []);
  const text = buffer.toString('latin1');
  const direct = text.match(/\/Type\s*\/Page\b/g);
  if (direct?.length) return direct.length;
  const treeCounts = [...text.matchAll(/\/Type\s*\/Pages\b[\s\S]{0,240}?\/Count\s+(\d+)/g)]
    .map((match) => Number(match[1]))
    .filter((value) => Number.isFinite(value) && value > 0);
  if (treeCounts.length) return Math.max(...treeCounts);

  const tempPath = join(tmpdir(), `prose-pages-${crypto.randomUUID()}.pdf`);
  try {
    await writeFile(tempPath, buffer);
    const stdout = await pdfinfoPageCount(tempPath);
    const match = stdout.match(/^Pages:\s+(\d+)/m);
    const pages = Number(match?.[1]);
    return Number.isFinite(pages) && pages > 0 ? pages : 1;
  } catch {
    return 1;
  } finally {
    await rm(tempPath, { force: true }).catch(() => {});
  }
}

export function compileLatex(latex, extraFiles = [], options = {}) {
  const entryName = options.entryName || 'document.tex';
  return new Promise((resolve, reject) => {
    mkdtemp(join(tmpdir(), 'prose-tex-'))
      .then(async (dir) => {
        const texPath = join(dir, entryName);
        const pdfName = entryName.replace(/\.tex$/i, '') + '.pdf';
        const pdfPath = join(dir, pdfName);
        await writeFile(texPath, latex, 'utf8');
        // Write auxiliary files (e.g. the custom front page or deliverable subfiles)
        for (const file of extraFiles) {
          const content = Buffer.isBuffer(file.buffer)
            ? file.buffer
            : Buffer.from(file.content || file.buffer || '', 'utf8');
          await writeFile(join(dir, file.name), content);
        }
        // mkdtemp creates 0700 under the API's uid. When tectonic runs as the
        // `tex` user it must be able to read and write inside the sandbox —
        // and only inside it (the dir lives in /tmp, nothing else is writable
        // to tex). Without the privilege drop, keep the tight 0700.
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

        // --untrusted blocks shell-escape but NOT file reads (measured), so
        // the engine runs as the unprivileged `tex` user: sudo execs exactly
        // the tectonic binary as tex (sudoers: one command, no password, no
        // shell, SETENV for the allowlisted vars), cwd = the sandbox. The API
        // user's uid and files are invisible to it; the allowlisted env means
        // a document cannot coax secrets out of the environment either.
        const command = TECTONIC_USER
          ? ['sudo', '-u', TECTONIC_USER, '-H', '-E', '--',
             TECTONIC_BIN, '-X', 'compile', '--untrusted', '--outdir', dir, texPath]
          : [TECTONIC_BIN, '-X', 'compile', '--untrusted', '--outdir', dir, texPath];

        // `detached` puts the child in its own process group so a timeout can
        // kill the whole tree (tectonic spawns helper processes); killing only
        // the parent left orphaned engines burning CPU.
        const child = spawn(command[0], command.slice(1), {
          cwd: dir,
          env,
          detached: true,
        });

        if (typeof options.onProcess === 'function') {
          options.onProcess(child);
        }

        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          try {
            if (child.pid) process.kill(-child.pid, 'SIGKILL');
          } catch {
            try {
              child.kill('SIGKILL');
            } catch {
              /* already gone */
            }
          }
        }, COMPILE_TIMEOUT_MS);

        let stderr = '';
        let abortTimer = null;
        child.stderr.on('data', (chunk) => {
          stderr += chunk.toString();
          if (abortTimer || !hasFatalTexError(stderr)) return;
          abortTimer = setTimeout(() => {
            try {
              // The group kill is what reaches tectonic's helper processes; the
              // direct kill is the fallback for a child that never got a pid.
              if (child.pid) {
                process.kill(-child.pid, 'SIGKILL');
              } else {
                child.kill('SIGKILL');
              }
            } catch {
              try {
                child.kill('SIGKILL');
              } catch {
                /* already gone */
              }
            }
          }, FATAL_ABORT_MS);
        });
        child.on('error', (err) => {
          clearTimeout(timer);
          if (abortTimer) clearTimeout(abortTimer);
          rm(dir, { recursive: true, force: true }).catch(() => {});
          const missing =
            err?.code === 'ENOENT' ||
            /ENOENT|not found|spawn .* ENOENT/i.test(String(err?.message || ''));
          if (missing) {
            const missingErr = new Error(
              'PDF compilation requires Tectonic. Install the tectonic binary on the server, or use .tex export instead.'
            );
            missingErr.status = 503;
            missingErr.code = 'TECTONIC_MISSING';
            reject(missingErr);
            return;
          }
          reject(new Error(`tectonic failed to start: ${err.message}`));
        });
        child.on('close', async (code) => {
          clearTimeout(timer);
          if (abortTimer) clearTimeout(abortTimer);
          // A non-zero exit is not proof of failure. When the ceiling fires the
          // group kill needs permission over every member, and it does not have
          // it: `sudo` is setuid root and the engine runs as `tex`, so the kill
          // is refused (EPERM) and the fallback reaps only the sudo wrapper.
          // `close` then arrives with code === null once the orphaned engine
          // finishes — often after a cold-cache run that wrote a good PDF.
          // Judge the artifact, not the exit status.
          const artifact = code === 0 ? null : await readFile(pdfPath).catch(() => null);
          const compiled =
            Boolean(artifact) && artifact.subarray(0, 5).toString('latin1') === '%PDF-';
          if (code !== 0 && !compiled) {
            // A failed compile must not leave its sandbox (or a half-written
            // document) behind in /tmp.
            rm(dir, { recursive: true, force: true }).catch(() => {});
            if (timedOut) {
              // The warning tail explains nothing here: the run was cut short,
              // not rejected. Say what actually happened.
              const timeoutErr = new Error(
                `Compilation did not finish within ${Math.round(COMPILE_TIMEOUT_MS / 1000)}s. A cold TeX package cache makes the first compile slow — retry, the next one reuses it.`
              );
              timeoutErr.status = 504;
              timeoutErr.code = 'COMPILE_TIMEOUT';
              timeoutErr.stderr = stderr;
              reject(timeoutErr);
              return;
            }
            const detail = sanitizeCompilerStderr(stderr);
            const err = new Error(detail || `tectonic exited with code ${code}`);
            err.status = 400;
            // Keep the raw output: the route parses it into the diagnostics the
            // pane and the editor gutter render.
            err.stderr = stderr;
            reject(err);
          } else {
            resolve({ pdfPath, dir, stderr });
          }
        });
      })
      .catch(reject);
  });
}

router.post(
  '/compile',
  authenticate,
  requireWorkspaceAccess('exams'),
  compileRateLimiter,
  compileUpload.fields([{ name: 'latex', maxCount: 1 }, { name: 'frontpage', maxCount: 1 }]),
  async (req, res) => {
  let latex = '';
  let entryName = 'document.tex';
  const bundleFiles = [];
  const bundleAssets = [];
  const allowedBundleFiles = [];

  if (req.body?.files && typeof req.body.files === 'object') {
    const rawFiles = req.body.files;
    const fileEntries = Object.entries(rawFiles);
    let totalBytes = 0;
    let textBytes = 0;
    const seenNames = new Set();

    for (const [rawName, rawContent] of fileEntries) {
      let validName;
      const binary =
        rawContent &&
        typeof rawContent === 'object' &&
        String(rawContent.encoding || '').toLowerCase() === 'base64';
      if (binary) {
        try {
          validName = validateBundleAssetName(rawName);
        } catch (nameErr) {
          return res.status(400).json({ error: nameErr.message, code: nameErr.code });
        }
        if (seenNames.has(validName)) {
          return res.status(400).json({ error: `Duplicate file "${validName}".` });
        }
        const encoded = typeof rawContent.content === 'string' ? rawContent.content : '';
        const buffer = Buffer.from(encoded, 'base64');
        if (!bundleAssetMatches(validName, buffer)) {
          return res.status(400).json({
            error: `File "${validName}" does not contain a valid ${validName.split('.').pop().toUpperCase()} image.`,
            code: 'INVALID_BUNDLE_ASSET',
          });
        }
        seenNames.add(validName);
        totalBytes += buffer.length;
        allowedBundleFiles.push(validName);
        bundleAssets.push({ name: validName, buffer });
        continue;
      }

      try {
        validName = validateBundleFileName(rawName);
      } catch (nameErr) {
        return res.status(400).json({ error: nameErr.message, code: nameErr.code });
      }
      if (seenNames.has(validName)) {
        return res.status(400).json({ error: `Duplicate file "${validName}".` });
      }
      const contentStr = typeof rawContent === 'string' ? rawContent : String(rawContent || '');
      seenNames.add(validName);
      textBytes += Buffer.byteLength(contentStr, 'utf8');
      totalBytes += Buffer.byteLength(contentStr, 'utf8');
      allowedBundleFiles.push(validName);
      bundleFiles.push({ name: validName, content: contentStr });
    }

    if (textBytes > MAX_LATEX_BYTES) {
      return res.status(413).json({ error: 'Deliverable bundle is too large.' });
    }
    if (totalBytes > MAX_BUNDLE_BYTES) {
      return res.status(413).json({ error: 'Deliverable bundle is too large.' });
    }

    try {
      entryName = req.body?.entry ? validateBundleFileName(req.body.entry) : (allowedBundleFiles[0] || 'main.tex');
    } catch (entryErr) {
      return res.status(400).json({ error: entryErr.message, code: entryErr.code });
    }

    const entryObj = bundleFiles.find((f) => f.name === entryName);
    if (!entryObj) {
      return res.status(400).json({ error: `Entry file "${entryName}" not found in deliverable bundle.` });
    }
    latex = entryObj.content;
  } else {
    latex =
      typeof req.body?.latex === 'string'
        ? req.body.latex
        : typeof req.body?.source === 'string'
          ? req.body.source
          : typeof req.body === 'string'
            ? req.body
            : '';
  }

  if (!latex.trim()) {
    return res.status(400).json({ error: 'Missing "latex" field or empty entry document.' });
  }
  if (Buffer.byteLength(latex, 'utf8') > MAX_LATEX_BYTES) {
    return res.status(413).json({ error: 'Document is too large.' });
  }

  /* Workspace macro parity: the registry the author sees in KaTeX previews is
     prepended to the booklet preamble, so \RR typesets in the PDF exactly as it
     did on screen. Only the workspace's own validated definitions are used —
     never anything from the request body. */
  let documentSource = latex;
  try {
    const orgId = req.activeOrganization?.id;
    if (orgId) {
      const org = await prisma.organization.findUnique({
        where: { id: orgId },
        select: { settings: true },
      });
      const registry = org?.settings?.latexMacros;
      if (registry) documentSource = injectMacroPreamble(latex, registry);
    }
  } catch {
    /* A settings read failure must not block a compile: fall back to no macros. */
  }
  /* The macro registry is prepended or injected before \begin{document}, so
     every position the compiler reports sits that many lines below the author's
     own document. */
  const injectedLines =
    documentSource !== latex
      ? documentSource.split('\n').length - latex.split('\n').length
      : 0;

  try {
    const validationOpts = allowedBundleFiles.length ? { allowedBundleFiles } : {};
    validateExamLatex(documentSource, validationOpts);

    for (const file of bundleFiles) {
      if (file.name !== entryName) {
        validateExamLatex(file.content, validationOpts);
      }
    }
  } catch (valErr) {
    logSecurityAudit({
      organizationId: req.activeOrganization?.id || null,
      actorUserId: req.userId || null,
      severity: 'warn',
      eventType: 'tex.security_block',
      message: `LaTeX validation blocked: ${valErr?.message || 'Prohibited pattern in source'}`,
      metadata: {
        error: valErr?.message,
        snippet: documentSource.slice(0, 300),
      },
      ipAddress: req.ip || req.headers['x-forwarded-for'],
    }).catch(() => {});
    return res.status(valErr.status || 400).json({ error: valErr.message, code: valErr.code });
  }
  /* Insert after validation: this is trusted, same-line metadata and must not
     be mistaken for author-supplied TeX. */
  documentSource = injectPdfTitle(documentSource, req.body?.pdfTitle);
  if (inflight >= MAX_CONCURRENT) {
    return res.status(429).json({ error: 'Compile queue is full — try again shortly.' });
  }

  inflight += 1;
  let compileChild = null;
  req.on('close', () => {
    if (!res.headersSent && compileChild?.pid) {
      try {
        process.kill(-compileChild.pid, 'SIGKILL');
      } catch {
        try {
          compileChild.kill('SIGKILL');
        } catch {
          /* already gone */
        }
      }
    }
  });

  try {
    const frontPage = req.files?.frontpage?.[0];
    const extraFiles = frontPage
      ? [{ name: 'frontpage', buffer: frontPage.buffer }]
      : [];

    for (const file of bundleFiles) {
      if (file.name !== entryName) {
        extraFiles.push({ name: file.name, buffer: Buffer.from(file.content, 'utf8') });
      }
    }
    for (const asset of bundleAssets) {
      extraFiles.push({ name: asset.name, buffer: asset.buffer });
    }

    const hash = sourceHash(documentSource, extraFiles);
    const cached = readCache(hash);
    if (cached) {
      const base = `${req.protocol}://${req.get('host')}`;
      return res.json({ url: `${base}/api/pdf/${cached.id}`, pages: cached.pages || 1, cached: true });
    }

    /* The in-process map dies with the worker, so reopening an exam after a
       deploy recompiled an identical document. The stored row is keyed by the
       same content hash, scoped by workspace, and reused until its TTL. */
    const pdfDb = prisma.$privileged || prisma;
    const contentId = crypto
      .createHash('sha256')
      .update(`${req.activeOrganization?.id || ''}\n`)
      .update(hash)
      .digest('hex');
    const stored = await pdfDb.compiledPdf.findUnique({ where: { id: contentId } });
    if (stored && stored.expiresAt > new Date()) {
      const storedPages = await countPdfPages(stored.data);
      writeCache(hash, { id: contentId, expiresAt: stored.expiresAt.getTime(), pages: storedPages });
      const base = `${req.protocol}://${req.get('host')}`;
      return res.json({ url: `${base}/api/pdf/${contentId}`, pages: storedPages, cached: true });
    }

    const { pdfPath, dir, stderr } = await compileLatex(documentSource, extraFiles, {
      entryName,
      onProcess: (child) => {
        compileChild = child;
      },
    });
    const data = await readFile(pdfPath);
    const pages = await countPdfPages(data);
    // The bytes are now in the database; the temp sandbox can go immediately.
    rm(dir, { recursive: true, force: true }).catch(() => {});
    const id = contentId;
    // Upsert, not create: an expired row with this content id may still be
    // waiting for the sweeper, and two identical compiles can race.
    await pdfDb.compiledPdf.upsert({
      where: { id },
      update: {
        ownerId: req.userId,
        organizationId: req.activeOrganization?.id ?? null,
        data,
        sizeBytes: data.byteLength,
        expiresAt: new Date(Date.now() + PDF_TTL_MS),
      },
      create: {
        id,
        ownerId: req.userId,
        organizationId: req.activeOrganization?.id ?? null,
        data,
        sizeBytes: data.byteLength,
        expiresAt: new Date(Date.now() + PDF_TTL_MS),
      },
    });
    writeCache(hash, { id, expiresAt: Date.now() + PDF_TTL_MS, pages });
    const base = `${req.protocol}://${req.get('host')}`;
    // Warnings and recoverable errors ride along with the PDF: the author keeps
    // the paper and still sees what the compiler complained about.
    const warnings = parseTexDiagnostics(stderr, { lineOffset: injectedLines });
    res.json({
      url: `${base}/api/pdf/${id}`,
      pages,
      ...(warnings.length ? { diagnostics: warnings } : {}),
    });
  } catch (err) {
    if (err?.code === 'TECTONIC_MISSING') {
      return res.status(503).json({
        type: 'https://prose.lamt.net/errors/tectonic-missing',
        title: 'Tectonic Compiler Unavailable',
        status: 503,
        code: 'TECTONIC_MISSING',
        error: {
          code: 'TECTONIC_MISSING',
          message:
            err.message ||
            'PDF compilation requires Tectonic. Install the tectonic binary on the server, or use .tex export instead.',
        },
      });
    }
    const diagnostics = parseTexDiagnostics(err?.stderr || err?.message || '', {
      lineOffset: injectedLines,
    });
    const message = sanitizeCompilerStderr(err?.message || 'Compilation failed.');
    const traceId = crypto.randomUUID();

    logSecurityAudit({
      organizationId: req.activeOrganization?.id || null,
      actorUserId: req.userId || null,
      severity: 'error',
      eventType: 'tex.compile_error',
      message: `TeX compilation failed: ${message.slice(0, 300)}`,
      metadata: {
        diagnostics: diagnostics.slice(0, 10),
        stderrSnippet: (err?.stderr || '').slice(0, 1000),
      },
      ipAddress: req.ip || req.headers['x-forwarded-for'],
    }).catch(() => {});

    // RFC 9457 structured error format with legacy string fallback
    res.status(err?.status || 500).json({
      type: 'https://prose.lamt.net/errors/tex-compile-failed',
      title: 'LaTeX Compilation Failed',
      status: err?.status || 500,
      code: err?.code || 'TEX_COMPILE_ERROR',
      traceId,
      detail: message.slice(0, 2000),
      error: message.slice(0, 2000),
      diagnostics: diagnostics.slice(0, 20),
      ...(diagnostics[0]
        ? {
            location: {
              line: diagnostics[0].line,
              message: diagnostics[0].message,
              severity: diagnostics[0].severity,
            },
            fix:
              diagnostics[0].severity === 'error'
                ? 'Check syntax near reported line or verify bracket closures.'
                : undefined,
          }
        : {}),
      recovery: 'fix_and_retry',
    });
  } finally {
    inflight -= 1;
  }
}
);

/* The exam studio previews the PDF in an <iframe> on the app origin while the
   bytes come from the API origin. Helmet's default X-Frame-Options: SAMEORIGIN
   is what produced "This content is blocked"; replace it with an explicit
   frame-ancestors allowlist for the app origin. */
const PDF_FRAME_ANCESTORS = (process.env.PUBLIC_APP_ORIGIN || "'self'")
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)
  .join(' ');

function allowFraming(res) {
  res.removeHeader('X-Frame-Options');
  res.setHeader('Content-Security-Policy', `frame-ancestors ${PDF_FRAME_ANCESTORS}`);
}

/* The viewer's own title comes from the last URL path segment (or from this
   header when saved). Both use the exam's title, never the content hash. */
function sanitizePdfFilename(value, fallback = 'document') {
  const raw = String(value || '')
    .replace(/\.pdf$/i, '')
    .replace(/[<>:\"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return raw || fallback;
}

function pdfDisposition(name, download = false) {
  const clean = sanitizePdfFilename(name);
  const ascii = clean.replace(/[^\x20-\x7e]/g, '-');
  const encoded = encodeURIComponent(clean);
  return `${download ? 'attachment' : 'inline'}; filename="${ascii}.pdf"; filename*=UTF-8''${encoded}.pdf`;
}

async function serveStoredPdf(req, res) {
  const pdfDb = prisma.$privileged || prisma;
  const requestedName = sanitizePdfFilename(req.params.filename || '');
  const download = req.query.download === '1' || req.query.download === 'true';

  const respond = (row) => {
    allowFraming(res);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', pdfDisposition(requestedName, download));
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(Buffer.from(row.data));
  };

  if (req.params.id && req.params.id.startsWith('demo-')) {
    const row = await pdfDb.compiledPdf.findUnique({ where: { id: req.params.id } });
    if (!row || row.expiresAt <= new Date()) {
      return res.status(404).json({ error: 'PDF not found or expired.' });
    }
    return respond(row);
  }

  return authenticate(req, res, () => {
    requireWorkspaceAccess('exams')(req, res, async () => {
      const row = await pdfDb.compiledPdf.findUnique({ where: { id: req.params.id } });
      if (!row || row.expiresAt <= new Date()) {
        return res.status(404).json({ error: 'PDF not found or expired.' });
      }
      const allowed = row.organizationId && req.activeOrganization?.id === row.organizationId;
      if (!allowed) {
        return res.status(404).json({ error: 'PDF not found or expired.' });
      }
      return respond(row);
    });
  });
}

router.get('/pdf/:id/:filename', serveStoredPdf);
router.get('/pdf/:id', serveStoredPdf);

// Prune expired PDF rows every 10 minutes. Runs on every instance; the
// deleteMany is idempotent, so concurrent sweeps are harmless.
setInterval(
  () => {
    const pdfDb = prisma.$privileged || prisma;
    pdfDb.compiledPdf
      .deleteMany({ where: { expiresAt: { lt: new Date() } } })
      .catch(() => {});
  },
  10 * 60 * 1000
).unref();

// ── Live TikZ preview ─────────────────────────────────────────────
// POST /api/preview/tikz  { code: string }  ->  { image: data:…, cached: bool }
// Snippet compile + rasterize live in lib/tikzPreview.js (shared with the
// demo proxy). This route adds auth + the compile limiter.
router.post(
  '/preview/tikz',
  authenticate,
  requireWorkspaceAccess(),
  compileRateLimiter,
  async (req, res) => {
    try {
      const code = typeof req.body?.code === 'string' ? req.body.code : '';
      return res.json(await previewTikzSnippet(code));
    } catch (err) {
      if (err?.code === 'TECTONIC_MISSING') {
        return res.status(503).json({
          error: {
            code: 'TECTONIC_MISSING',
            message: err.message || 'PDF compilation requires Tectonic. Install the tectonic binary on the server.',
          },
        });
      }
      return res.status(err?.status || 500).json({
        error: {
          code: err?.code || 'TIKZ_COMPILE_FAILED',
          message: (err?.message || 'Diagram preview failed.').slice(0, 2000),
        },
      });
    }
  }
);

export default router;
