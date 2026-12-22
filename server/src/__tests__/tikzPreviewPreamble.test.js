// The live TikZ preview wraps one snippet in a standalone document. Two
// properties of that preamble are load-bearing and invisible until a real
// engine runs:
//   1. `tikzcd` is NOT part of `tikz` — without \usepackage{tikz-cd} the
//      editor's "Commutative diagram" tab fails with "Environment tikzcd
//      undefined" (reproduced in the production image: the same snippet
//      compiles once the package is added);
//   2. a plain picture must not pay for the extra package.
// Compiling for real needs tectonic + pdftoppm, which CI has no guarantee of,
// so the generated document is pinned here instead.
import { describe, expect, it } from 'vitest';
import { wrapTikzSnippet } from '../lib/tikzPreview.js';

const CD = '\\begin{tikzcd}\n  A \\arrow[r] & B\n\\end{tikzcd}';
const PICTURE = '\\begin{tikzpicture}\n  \\draw (0,0) -- (1,1);\n\\end{tikzpicture}';

describe('TikZ preview preamble', () => {
  it('loads tikz-cd for a commutative diagram, before the document body', () => {
    const doc = wrapTikzSnippet(CD);
    expect(doc).toContain('\\usepackage{tikz-cd}');
    expect(doc.indexOf('\\usepackage{tikz-cd}')).toBeLessThan(doc.indexOf('\\begin{document}'));
    expect(doc).toContain(CD);
  });

  it('covers the starred environment too', () => {
    expect(wrapTikzSnippet('\\begin{tikzcd*}\n  A & B\n\\end{tikzcd*}')).toContain(
      '\\usepackage{tikz-cd}'
    );
  });

  it('leaves a plain picture on the smaller preamble', () => {
    const doc = wrapTikzSnippet(PICTURE);
    expect(doc).not.toContain('tikz-cd');
    expect(doc).toContain('\\usepackage{tikz,amsmath,amssymb}');
  });

  it('rejects empty or non-tikz input with 400', async () => {
    const { previewTikzSnippet } = await import('../lib/tikzPreview.js');
    await expect(previewTikzSnippet('')).rejects.toMatchObject({ status: 400 });
    await expect(previewTikzSnippet('Just plain text')).rejects.toMatchObject({ status: 400 });
  });

  it('attempts compilation and returns image or structured error', async () => {
    const { previewTikzSnippet } = await import('../lib/tikzPreview.js');
    try {
      const res = await previewTikzSnippet(PICTURE);
      expect(res.image).toMatch(/^data:image\/png;base64,/);
    } catch (err) {
      // If run in an environment without tectonic, it must explicitly name TECTONIC_MISSING
      expect(err.status).toBe(503);
      expect(err.code).toBe('TECTONIC_MISSING');
    }
  }, 60000);

  it('reports compilation errors clearly on invalid TikZ syntax', async () => {
    const { previewTikzSnippet } = await import('../lib/tikzPreview.js');
    try {
      await previewTikzSnippet('\\begin{tikzpicture}\\unknownTeXCommandXYZ\\end{tikzpicture}');
      expect.fail('should have thrown');
    } catch (err) {
      if (err.code === 'TECTONIC_MISSING') {
        expect(err.status).toBe(503);
      } else {
        expect(err.status).toBe(400);
        expect(err.message).toMatch(/Undefined control sequence|error/i);
      }
    }
  }, 60000);
});
