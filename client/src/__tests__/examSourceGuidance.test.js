import { describe, expect, it } from 'vitest';
import { BLANK_EXAM_LATEX, EXAM_ASSEMBLY_HELP, examLatex } from '../v2/lib/exams.js';

const reference = EXAM_ASSEMBLY_HELP.join('\n');

describe('generated exam source guidance', () => {
  it('keeps the full token reference in the blank template preamble', () => {
    const helpAt = BLANK_EXAM_LATEX.indexOf(reference);
    expect(helpAt).toBeGreaterThan(-1);
    expect(helpAt).toBeLessThan(BLANK_EXAM_LATEX.indexOf('\\begin{document}'));
    expect(helpAt).toBeLessThan(BLANK_EXAM_LATEX.indexOf('\\problem{}'));
  });

  it('moves the reference above the title in generated exams', () => {
    const source = examLatex('Demo', [{ code: 'GEO-0001' }], true);
    const helpAt = source.indexOf(reference);

    expect(helpAt).toBeGreaterThan(-1);
    expect(helpAt).toBeLessThan(source.indexOf('\\title{'));
    expect(helpAt).toBeLessThan(source.indexOf('\\begin{document}'));
    expect(helpAt).toBeLessThan(source.indexOf('\\begin{titlepage}'));
    expect(helpAt).toBeLessThan(source.indexOf('\\problem{GEO-0001}'));
    expect(source).not.toContain('% Custom problem label / points syntax');
  });

  it('documents arbitrary labels, points, revisions, and media', () => {
    expect(reference).toContain('\\problem{ID}{1.a}');
    expect(reference).toContain('{6.b.A}');
    expect(reference).toContain('{Definition 1}');
    expect(reference).toContain('[points=5]{ID}');
    expect(reference).toContain('[label=1.a]{ID}');
    expect(reference).toContain('no separate prefix setting');
    expect(reference).toContain('\\problem*{ID}');
    expect(reference).toContain('ID@v3');
    expect(reference).toContain('\\includegraphics');
    expect(reference).toContain('TikZ/tikzcd');
  });
});
