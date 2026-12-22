import { describe, expect, it } from 'vitest';
import {
  normalizeTikzSnippet,
  validateTikzSnippet,
} from '../lib/latexSecurity.js';
import { previewTikzSnippet, wrapTikzSnippet } from '../lib/tikzPreview.js';
import { sanitizeTikz } from '../lib/scoutSkills.js';

const PICTURE = '\\begin{tikzpicture}\n  \\draw (0,0) -- (1,1);\n\\end{tikzpicture}';

describe('TikZ snippet preamble normalization', () => {
  it('strips documentclass, usepackage, usetikzlibrary and document wrappers', () => {
    const pasted = `\\documentclass[11pt]{article}
\\usepackage{amsmath}
\\usepackage{tikz}
\\usetikzlibrary{arrows.meta, positioning}
\\begin{document}
${PICTURE}
\\end{document}`;
    expect(validateTikzSnippet(pasted)).toBe(PICTURE);
    expect(normalizeTikzSnippet(pasted)).toBe(PICTURE);
  });

  it('keeps nested \\tikzset definitions above the picture', () => {
    const pasted = `\\usepackage{tikz}
\\tikzset{
  every node/.style={draw, circle, inner sep=2pt},
  my arrow/.style={-{Latex[length=2mm]}}
}
${PICTURE}`;
    const normalized = validateTikzSnippet(pasted);
    expect(normalized).toContain('\\tikzset{');
    expect(normalized).toContain('every node/.style={draw, circle, inner sep=2pt}');
    expect(normalized.indexOf('\\tikzset')).toBeLessThan(normalized.indexOf('\\begin{tikzpicture}'));
    expect(normalized).not.toContain('\\usepackage');
    expect(wrapTikzSnippet(normalized)).toContain('my arrow/.style={-{Latex[length=2mm]}}');
  });

  it('explains that preamble commands are managed automatically when used inside a picture', () => {
    const inside = `\\begin{tikzpicture}
  \\usepackage{tikz}
\\end{tikzpicture}`;
    expect(() => validateTikzSnippet(inside)).toThrow(/managed automatically/i);
    expect(() => validateTikzSnippet(inside)).toThrow(/only the diagram body|diagram body/i);
    try {
      validateTikzSnippet(inside);
      expect.fail('should throw');
    } catch (err) {
      expect(err.code).toBe('TIKZ_PREAMBLE_MANAGED');
      expect(err.status).toBe(400);
    }

    const libraryInside = `\\begin{tikzpicture}
  \\usetikzlibrary{arrows.meta}
  \\draw (0,0) -- (1,1);
\\end{tikzpicture}`;
    expect(() => validateTikzSnippet(libraryInside)).toThrow(/managed automatically/i);
    expect(() => validateTikzSnippet('\\usepackage{tikz}')).toThrow(/managed automatically/i);
  });

  it('still rejects arbitrary text outside the picture and forbidden commands', () => {
    expect(() =>
      validateTikzSnippet(`${PICTURE}\nSome rogue text outside the picture`)
    ).toThrow(/must be enclosed entirely within a single tikzpicture or tikzcd/i);
    expect(() =>
      validateTikzSnippet(`\\begin{tikzpicture}\\input{/etc/passwd}\\end{tikzpicture}`)
    ).toThrow(/Forbidden LaTeX command/i);
    expect(() =>
      validateTikzSnippet(`\\begin{tikzpicture}\\^^5cinput{foo}\\end{tikzpicture}`)
    ).toThrow(/Encoded TeX tokens/i);
  });

  it('normalises before previewing so a pasted preamble compiles like the body', async () => {
    const pasted = `\\documentclass{article}
\\usepackage{tikz}
\\begin{document}
${PICTURE}
\\end{document}`;
    try {
      const res = await previewTikzSnippet(pasted);
      expect(res.image).toMatch(/^data:image\/png;base64,/);
    } catch (err) {
      expect(err.status).toBe(503);
      expect(err.code).toBe('TECTONIC_MISSING');
    }
  }, 60000);

  it('Scout sanitizeTikz accepts a pasted preamble, normalises it and explains errors', () => {
    const pasted = `\\usepackage{tikz}
\\usetikzlibrary{calc}
${PICTURE}`;
    const ok = sanitizeTikz(pasted);
    expect(ok.ok).toBe(true);
    expect(ok.code).toBe(PICTURE);

    const bad = sanitizeTikz(`\\begin{tikzpicture}\\usetikzlibrary{calc}\\end{tikzpicture}`);
    expect(bad.ok).toBe(false);
    expect(bad.reason).toMatch(/managed automatically/i);
  });
});
