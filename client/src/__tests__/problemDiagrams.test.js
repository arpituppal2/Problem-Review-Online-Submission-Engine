import { describe, it, expect } from 'vitest';
import { parseDiagramsFromLatex, serializeDiagramsToLatex } from '../utils/problemDiagrams.js';

describe('problemDiagrams', () => {
  it('extracts TikZ diagrams and keeps textarea clean', () => {
    const rawLatex = `$1+2=3$ Hello!

\\begin{tikzpicture}
  \\draw (0,0) -- (1,1);
\\end{tikzpicture}
\\hspace{1cm}
% Random walk with a fixed start and a colour gradient
\\begin{tikzpicture}
  \\coordinate (p) at (0,0);
  \\fill[green!60!black] (0,0) circle (3pt);
\\end{tikzpicture}`;

    const { cleanText, diagrams } = parseDiagramsFromLatex(rawLatex);

    expect(cleanText).toBe('$1+2=3$ Hello!');
    expect(diagrams).toHaveLength(2);
    expect(diagrams[0].title).toBe('TikZ Diagram 1');
    expect(diagrams[0].code).toContain('\\draw (0,0) -- (1,1);');

    // Title extracted from comment and limited to 50 chars
    expect(diagrams[1].title).toBe('Random walk with a fixed start and a colour gradie');
    expect(diagrams[1].code).toContain('\\fill[green!60!black]');
  });

  it('re-serializes diagrams cleanly into full LaTeX', () => {
    const cleanText = 'Find the area of the figure.';
    const diagrams = [
      {
        id: '1',
        title: 'Triangle ABC',
        code: '\\begin{tikzpicture}\\draw(0,0)--(1,1);\\end{tikzpicture}',
      },
    ];

    const serialized = serializeDiagramsToLatex(cleanText, diagrams);
    expect(serialized).toContain('Find the area of the figure.');
    expect(serialized).toContain('% [tikz-title: Triangle ABC]');
    expect(serialized).toContain('\\begin{tikzpicture}\\draw(0,0)--(1,1);\\end{tikzpicture}');
  });

  it('preserves inline placement tokens when present in clean text', () => {
    const cleanText = 'Paragraph 1.\n\n[Diagram: Graph A]\n\nParagraph 2.';
    const diagrams = [
      {
        id: '1',
        title: 'Graph A',
        code: '\\begin{tikzpicture}\\draw(0,0);\\end{tikzpicture}',
      },
    ];

    const serialized = serializeDiagramsToLatex(cleanText, diagrams);
    expect(serialized).toContain('Paragraph 1.\n\n% [tikz-title: Graph A]\n\\begin{tikzpicture}\\draw(0,0);\\end{tikzpicture}\n\nParagraph 2.');
    expect(serialized).not.toContain('[Diagram: Graph A]');
  });

  it('handles multiple diagrams without placement tokens by appending them', () => {
    const cleanText = 'Problem text.';
    const diagrams = [
      { id: '1', title: 'Diag 1', code: '\\begin{tikzpicture}1\\end{tikzpicture}' },
      { id: '2', title: 'Diag 2', code: '\\begin{tikzpicture}2\\end{tikzpicture}' },
    ];

    const serialized = serializeDiagramsToLatex(cleanText, diagrams);
    expect(serialized).toContain('Problem text.\n\n% [tikz-title: Diag 1]\n\\begin{tikzpicture}1\\end{tikzpicture}\n\n% [tikz-title: Diag 2]\n\\begin{tikzpicture}2\\end{tikzpicture}');
  });

  it('preserves trailing spaces when typing (spacebar fix)', () => {
    const input = 'Let $x$ be an integer. ';
    const { cleanText } = parseDiagramsFromLatex(input);
    expect(cleanText).toBe('Let $x$ be an integer. ');
    expect(serializeDiagramsToLatex(cleanText, [])).toBe('Let $x$ be an integer. ');
  });
});
