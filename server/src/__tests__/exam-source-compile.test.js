// The exam PDF path has no server-held exam payload: POST /api/compile accepts
// caller-supplied LaTeX, compiles it in a temp sandbox, stores only the PDF
// bytes, and returns a temporary URL. This test proves the response cannot
// echo the source (or any answer embedded in it) beyond the caller's own input.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';

const spawnMock = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal()),
  spawn: spawnMock,
}));

const db = vi.hoisted(() => ({
  compiledPdf: {
    create: vi.fn(),
    findUnique: vi.fn(),
    upsert: vi.fn(),
  },
}));
vi.mock('../lib/db.js', () => ({ default: db }));
vi.mock('../middleware/auth.js', () => ({
  authenticate: (req, _res, next) => {
    req.userId = 'author';
    req.activeOrganization = { id: 'org-1' };
    next();
  },
  requireWorkspaceAccess: () => (_req, _res, next) => next(),
}));
vi.mock('../middleware/rateLimit.js', () => ({ compileRateLimiter: (_req, _res, next) => next() }));
vi.mock('../lib/tikzPreview.js', () => ({ previewTikzSnippet: vi.fn(), SYSTEM_PATH: '/usr/bin' }));

const { default: router, pdfInfoTitle, injectPdfTitle } = await import('../routes/texCompile.js');
const app = express().use(express.json()).use('/api', router);

const MARKER = 'SECRET-SOURCE-ANSWER';

beforeEach(() => {
  vi.clearAllMocks();
  db.compiledPdf.create.mockResolvedValue({});
  db.compiledPdf.findUnique.mockResolvedValue(null);
  db.compiledPdf.upsert.mockResolvedValue({});
  spawnMock.mockImplementation((_command, args) => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = vi.fn();
    setTimeout(async () => {
      const outdir = args[args.indexOf('--outdir') + 1];
      const { writeFile } = await import('node:fs/promises');
      await writeFile(join(outdir, 'document.pdf'), Buffer.from('%PDF-1.4 fake'));
      child.emit('close', 0);
    }, 0);
    return child;
  });
});

describe('POST /api/compile exam-source path', () => {
  it('puts the requested display title into the PDF document info', () => {
    const latex = '\\documentclass{article}\\begin{document}x\\end{document}';
    const titled = injectPdfTitle(latex, 'Riverside Open - Answer Key');
    expect(titled).toContain(
      '\\special{pdf:docinfo << /Title (Riverside Open - Answer Key) >>}\\begin{document}'
    );
    expect(pdfInfoTitle('A (draft) \\ final')).toBe('A \\(draft\\) \\\\ final');
    expect(titled.split('\n')).toHaveLength(latex.split('\n').length);
  });

  it('returns a temporary URL and page count without echoing the caller’s source', async () => {
    const latex = `\\documentclass{article}\\begin{document}${MARKER}\\end{document}`;
    const res = await request(app).post('/api/compile').send({ latex });
    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(['url', 'pages']);
    expect(res.body.pages).toBeGreaterThan(0);
    expect(res.body.url).toMatch(/\/api\/pdf\/[a-f0-9]{64}$/);
    expect(JSON.stringify(res.body)).not.toContain(MARKER);

    expect(spawnMock).toHaveBeenCalledTimes(1);
    const args = spawnMock.mock.calls[0][1];
    expect(args).toContain('--untrusted');
    expect(args.join(' ')).toContain('document.tex');

    expect(db.compiledPdf.upsert).toHaveBeenCalledTimes(1);
    const stored = db.compiledPdf.upsert.mock.calls[0][0].create;
    expect(Buffer.isBuffer(stored.data)).toBe(true);
    expect(stored.data.toString()).not.toContain(MARKER);
    expect(stored).not.toHaveProperty('latex');
  });

  it('compiles image assets supplied through the file tree', async () => {
    const latex =
      '\\documentclass{article}\\usepackage{graphicx}\\begin{document}\\includegraphics{logo.png}\\end{document}';
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lYQ5QwAAAABJRU5ErkJggg==';
    const res = await request(app)
      .post('/api/compile')
      .send({
        entry: 'document.tex',
        files: {
          'document.tex': latex,
          'logo.png': { content: png, encoding: 'base64' },
        },
      });
    expect(res.status).toBe(200);
    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(db.compiledPdf.upsert).toHaveBeenCalledTimes(1);
  });

  it('rejects an asset whose bytes do not match its image extension', async () => {
    const res = await request(app)
      .post('/api/compile')
      .send({
        entry: 'document.tex',
        files: {
          'document.tex': '\\documentclass{article}\\begin{document}x\\end{document}',
          'logo.png': { content: Buffer.from('not a png').toString('base64'), encoding: 'base64' },
        },
      });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_BUNDLE_ASSET');
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('kills a compile that has already printed an unrecoverable error', async () => {
    // The engine used to be given the full ceiling even after it had said the
    // document could not build, which is where the twenty-second wait came
    // from. A fatal message now ends the run about a second later.
    let killed = false;
    spawnMock.mockImplementation(() => {
      const child = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = vi.fn(() => {
        killed = true;
        child.emit('close', 137);
      });
      setTimeout(() => child.stderr.emit('data', Buffer.from('! Emergency stop.')), 10);
      return child;
    });

    const started = Date.now();
    const res = await request(app)
      .post('/api/compile')
      .send({ latex: '\\documentclass{article}\\begin{document}\\end{document}' });
    const elapsed = Date.now() - started;

    expect(res.status).toBe(400);
    expect(killed).toBe(true);
    expect(elapsed).toBeLessThan(4000);
    expect(JSON.stringify(res.body)).toContain('Emergency stop');
  });

  it('does not echo source in a compiler failure response', async () => {
    spawnMock.mockImplementation(() => {
      const child = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = vi.fn();
      setTimeout(() => {
        child.stderr.emit('data', Buffer.from('! Undefined control sequence.'));
        child.emit('close', 1);
      }, 0);
      return child;
    });
    const res = await request(app)
      .post('/api/compile')
      .send({ latex: `\\documentclass{article}\\begin{document}${MARKER}\\bad\\end{document}` });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toContain(MARKER);
    expect(db.compiledPdf.upsert).not.toHaveBeenCalled();
  });

  it('serves a named PDF URL and can force a downloaded filename', async () => {
    db.compiledPdf.findUnique.mockResolvedValue({
      data: Buffer.from('%PDF-1.4 fake'),
      expiresAt: new Date(Date.now() + 60_000),
      organizationId: 'org-1',
    });

    const inline = await request(app).get('/api/pdf/pdf-1/Riverside%20Open.pdf');
    expect(inline.status).toBe(200);
    expect(inline.headers['content-type']).toMatch(/application\/pdf/);
    expect(inline.headers['content-disposition']).toContain('inline');
    expect(inline.headers['content-disposition']).toContain('Riverside Open.pdf');

    const download = await request(app).get(
      '/api/pdf/pdf-1/Riverside%20Open.pdf?download=1'
    );
    expect(download.status).toBe(200);
    expect(download.headers['content-disposition']).toContain('attachment');
  });
});
