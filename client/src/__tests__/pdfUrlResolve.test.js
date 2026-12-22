// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { apiOrigin, resolvePdfUrl } from '../utils/api.js';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

/* Compile responses carry an absolute URL built from whatever Host reached the
   API — a proxy port the browser cannot open. Every PDF lives on the API, so
   the client re-homes the path onto its own API origin. */
describe('resolvePdfUrl', () => {
  it('re-homes a relative demo URL onto the API origin', () => {
    expect(resolvePdfUrl('/api/pdf/abc')).toBe(`${apiOrigin()}/api/pdf/abc`);
  });

  it('re-homes an internal proxy port to the API origin', () => {
    expect(resolvePdfUrl('http://localhost:8080/api/pdf/abc')).toBe(
      `${apiOrigin()}/api/pdf/abc`
    );
  });

  it('keeps the path and drops an existing page hash', () => {
    expect(resolvePdfUrl('http://localhost:5000/api/pdf/abc#page=2')).toBe(
      `${apiOrigin()}/api/pdf/abc`
    );
  });

  it('returns an empty string for a missing URL', () => {
    expect(resolvePdfUrl('')).toBe('');
  });
});

/* The pane has to use the resolved URL and drop its reading margin, otherwise
   the fix is invisible even when the URL is right. */
describe('exam PDF preview wiring', () => {
  it('frames the fetched bytes, never the API URL', () => {
    const editor = read('../v2/pages/ExamEditor.jsx');
    // /api/pdf answers with `frame-ancestors 'self'`, so pointing the pane at
    // the API origin shows the browser's "refused to connect" page instead of
    // the paper. The bytes are fetched with the session cookie and framed from
    // a same-origin blob URL.
    expect(editor).toContain('resolvePdfUrl(remoteUrl)');
    expect(editor).toContain("fetch(resolved, { credentials: 'include' })");
    expect(editor).toContain('URL.createObjectURL(blob)');
    expect(editor).toContain('<PdfPreview');
    expect(editor).toContain('src={pdfBlobUrl}');
    expect(editor).toContain("pdfBlobUrl && !pdfPaneError ? ' is-pdf' : ''");
    const css = read('../v2/pages/Exams.css');
    expect(css).toMatch(/\.v2-exam-preview__scroll\.is-pdf\s*\{[^}]*padding:\s*0/);
  });
});
