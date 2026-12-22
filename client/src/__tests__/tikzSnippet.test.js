import { describe, expect, it } from 'vitest';
import { normalizeTikzSnippet } from '../utils/tikzSnippet.js';

const PICTURE = '\\begin{tikzpicture}\n  \\draw (0,0) -- (1,1);\n\\end{tikzpicture}';

describe('normalizeTikzSnippet', () => {
  it('strips a standalone preamble around a pasted TikZ picture', () => {
    const pasted = `\\documentclass[tikz,border=3pt]{standalone}
\\usepackage{tikz}
\\usepackage{amsmath}
\\usetikzlibrary{arrows.meta,calc}
\\begin{document}
${PICTURE}
\\end{document}`;

    expect(normalizeTikzSnippet(pasted)).toBe(PICTURE);
  });

  it('keeps \\tikzset definitions placed above the picture', () => {
    const pasted = `\\usepackage{tikz}
\\usetikzlibrary{calc}
\\tikzset{
  every node/.style={circle, draw},
  vertex/.style={fill=black}
}
\\tikzset{edge/.style={->}}
${PICTURE}`;

    expect(normalizeTikzSnippet(pasted)).toBe(
      '\\tikzset{\n  every node/.style={circle, draw},\n  vertex/.style={fill=black}\n}\n\\tikzset{edge/.style={->}}\n' + PICTURE
    );
  });

  it('leaves ordinary snippets and inner comments untouched', () => {
    const inner = `\\begin{tikzpicture}\n  % keep this comment\n  \\draw (0,0) -- (2,0);\n\\end{tikzpicture}`;
    expect(normalizeTikzSnippet(inner)).toBe(inner);
    expect(normalizeTikzSnippet('  \\draw (0,0);  ')).toBe('\\draw (0,0);');
  });

  it('handles tikzcd and drops trailing document wrappers', () => {
    const cd = '\\begin{tikzcd}\n A \\arrow[r] & B\n\\end{tikzcd}';
    expect(normalizeTikzSnippet(`\\usepackage{tikz-cd}\n${cd}\n\\end{document}`)).toBe(cd);
  });

  it('ignores commented-out environments and treats a comment-only snippet as empty', () => {
    const commented = `% \\begin{tikzpicture}\n\\begin{tikzpicture}\n  % keep this comment\n  \\draw (0,0) -- (1,1);\n\\end{tikzpicture}`;
    expect(normalizeTikzSnippet(commented)).toBe(
      '\\begin{tikzpicture}\n  % keep this comment\n  \\draw (0,0) -- (1,1);\n\\end{tikzpicture}'
    );
    expect(normalizeTikzSnippet('% only a comment')).toBe('');
    expect(normalizeTikzSnippet('\\usepackage{tikz}')).toBe('');
  });
});
