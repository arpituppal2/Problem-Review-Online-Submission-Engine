import { describe, it, expect } from 'vitest';
import {
  parseProblemTokens,
  parseTokenOptions,
  expandProblemToken,
  findProblemInMap,
  unresolvedProblemIds,
  parseContentTokens,
  expandExamLatex,
  expandExamLatexWithMap,
  isPositionInComment,
  ensureMathPackages,
  suppressPageNumbers,
  formatStatementWithDiagram,
  generateGutsRoundLatex,
} from '../lib/latexExamExpander.js';

describe('latexExamExpander', () => {
  describe('parseProblemTokens & parseTokenOptions', () => {
    it('finds all problem tokens including empty placeholders and /problem syntax', () => {
      const tex = `
        \\section{Round 1}
        \\problem{P-101}
        \\vspace{1cm}
        /problem{}
        \\newpage
        \\problem[side=right, scale=0.8]{GEO-04}
        \\problem[points=10, label=Bonus Question]{NT-99}
      `;
      const tokens = parseProblemTokens(tex);
      expect(tokens).toHaveLength(4);

      expect(tokens[0].id).toBe('P-101');
      expect(tokens[0].isPlaceholder).toBe(false);

      expect(tokens[1].id).toBe('');
      expect(tokens[1].isPlaceholder).toBe(true);

      expect(tokens[2].id).toBe('GEO-04');
      expect(tokens[2].options).toEqual({ side: 'right', scale: '0.8' });

      expect(tokens[3].id).toBe('NT-99');
      expect(tokens[3].options).toEqual({ points: '10', label: 'Bonus Question' });
    });

    it('returns empty array when no problem tokens exist', () => {
      expect(parseProblemTokens('\\section{Hello} \\textbf{World}')).toEqual([]);
      expect(parseProblemTokens('')).toEqual([]);
      expect(parseProblemTokens(null)).toEqual([]);
    });

    it('handles option key without value as boolean true', () => {
      expect(parseTokenOptions('starred, points=5')).toEqual({ starred: true, points: '5' });
    });

    it('parses a revision and an explicit printed number', () => {
      const [token] = parseProblemTokens('\\problem{JL-0001@v3}{2 [14]}');
      expect(token.id).toBe('JL-0001');
      expect(token.revision).toBe('v3');
      expect(token.number).toBe('2 [14]');
      expect(token.fullMatch).toBe('\\problem{JL-0001@v3}{2 [14]}');
    });
  });

  describe('unresolvedProblemIds', () => {
    const map = { p1: { id: 'p1', displayId: 'P-101' } };

    it('reports every distinct token with no authorized record', () => {
      expect(
        unresolvedProblemIds('\\problem{P-101} \\problem{P-404} \\problem{P-404}', map)
      ).toEqual(['P-404']);
    });

    it('ignores empty placeholders', () => {
      expect(unresolvedProblemIds('\\problem{}', map)).toEqual([]);
    });
  });

  describe('findProblemInMap', () => {
    const map = {
      'p_123': { id: 'p_123', displayId: 'P-101', latex: '$x+y=2$' },
      'p_456': { id: 'p_456', displayId: 'GEO-02', latex: 'Triangle $ABC$' },
    };

    it('finds by direct key', () => {
      expect(findProblemInMap('p_123', map)?.displayId).toBe('P-101');
    });

    it('finds by displayId (case-insensitive)', () => {
      expect(findProblemInMap('geo-02', map)?.id).toBe('p_456');
      expect(findProblemInMap('P-101', map)?.id).toBe('p_123');
    });

    it('returns null if not found', () => {
      expect(findProblemInMap('NONEXISTENT', map)).toBeNull();
      expect(findProblemInMap('', map)).toBeNull();
    });
  });

  describe('expandExamLatex: Bold P[x] and Placeholders', () => {
    const probMap = {
      'P-101': {
        id: 'p1',
        displayId: 'P-101',
        latex: 'Compute $2+2$.',
        solution: 'Direct calculation gives $4$.',
        answer: '$4$',
        topics: ['Algebra'],
      },
    };

    it('bolds and labels problems as P[1], P[2]', () => {
      const template = `\\problem{P-101}`;
      const expanded = expandExamLatex(template, probMap, 'exam');

      expect(expanded).toContain('\\textbf{P[1]}');
      expect(expanded).toContain('Compute $2+2$.');
    });

    it('prints the explicit number instead of the running count', () => {
      const expanded = expandExamLatex('\\problem{P-101@v2}{P14}', probMap, 'exam');
      expect(expanded).toContain('\\textbf{P14}');
      expect(expanded).not.toContain('\\textbf{P[1]}');
    });

    it('accepts arbitrary labels and combines them with points', () => {
      const labels = expandExamLatex('\\problem[points=5]{P-101}{6.b.A}', probMap, 'exam');
      expect(labels).toContain('\\textbf{6.b.A}');
      expect(labels).toContain('(5 pts)');

      const wordLabel = expandExamLatex('\\problem{P-101}{Definition 1}', probMap, 'exam');
      expect(wordLabel).toContain('\\textbf{Definition 1}');
    });

    it('separates consecutive problems with paragraph breaks', () => {
      const expanded = expandExamLatex('\\problem{P-101}\n\\problem{P-101}', probMap, 'exam');
      expect(expanded.match(/\\par\s*\\noindent\\textbf\{P\[\d+\]\}/g)?.length).toBe(2);
    });

    it('expands empty \\problem{} or /problem{} as [Placeholder Problem]', () => {
      const template = `\\problem{}\n/problem{}`;
      const expanded = expandExamLatex(template, probMap, 'exam');

      expect(expanded).toContain('\\textbf{P[1]} \\textit{[Placeholder Problem]}');
      expect(expanded).toContain('\\textbf{P[2]} \\textit{[Placeholder Problem]}');
    });

    it('renders placeholder box for missing problem in draft/non-strict mode', () => {
      const expanded = expandExamLatex('\\problem{NONEXISTENT}', probMap, 'exam');
      expect(expanded).toContain('Problem \\texttt{NONEXISTENT} not found in bank');
    });

    it('throws error for missing problem in strict production mode', () => {
      expect(() => {
        expandExamLatex('\\problem{NONEXISTENT}', probMap, 'exam', { strict: true });
      }).toThrow(/not found in bank/);
    });
  });

  describe('\\answer and \\solution commands', () => {
    const probMap = {
      'P-101': {
        id: 'p1',
        displayId: 'P-101',
        latex: 'Compute $2+2$.',
        solution: 'Adding two and two gives four.',
        answer: '$4$',
      },
    };

    it('parses answer and solution alongside problem tokens', () => {
      const tokens = parseContentTokens(
        '\\answer{P-101}{P[1]} \\solution{P-101} \\problem{P-101}'
      );
      expect(tokens.map((token) => token.kind)).toEqual(['answer', 'solution', 'problem']);
      expect(tokens[0].number).toBe('P[1]');
    });

    it('prints the problem and a boxed answer for \\answer', () => {
      const output = expandExamLatex('\\answer{P-101}', probMap, 'exam');
      expect(output).toContain('Compute $2+2$.');
      expect(output).toContain('\\textbf{Answer:}');
      expect(output).toContain('\\fbox{\\textbf{$4$}}');
      expect(output).not.toContain('Adding two and two gives four.');
    });

    it('prints the solution and boxed answer for \\solution', () => {
      const output = expandExamLatex('\\solution{P-101}', probMap, 'exam');
      expect(output).toContain('Compute $2+2$.');
      expect(output).toContain('\\textbf{Solution:}');
      expect(output).toContain('Adding two and two gives four.');
      expect(output).toContain('\\fbox{\\textbf{$4$}}');
    });

    it('honours an explicit printed number', () => {
      const output = expandExamLatex('\\answer{P-101}{P14}', probMap, 'exam');
      expect(output).toContain('\\textbf{P14}');
      expect(output).not.toContain('\\textbf{P[1]}');
    });

    it('keeps bare math commands inside math mode', () => {
      const withMathAnswer = {
        ...probMap,
        'P-101': { ...probMap['P-101'], answer: '15-10\\sqrt2' },
      };
      const output = expandExamLatex('\\answer{P-101}', withMathAnswer, 'exam');
      expect(output).toContain('\\fbox{\\textbf{\\ensuremath{15-10\\sqrt2}}}');
    });
  });

  describe('TikZ and Image Diagram Formatting (side=right, scale=0.8)', () => {
    const geoProb = {
      id: 'g1',
      displayId: 'GEO-01',
      latex: 'Find the hypotenuse of right triangle $ABC$.\n\\begin{tikzpicture}\n\\draw (0,0) -- (3,0) -- (0,4) -- cycle;\n\\end{tikzpicture}',
      solution: 'By the Pythagorean theorem, $c=5$.',
      answer: '$5$',
      topics: ['Geometry'],
    };
    const probMap = { 'GEO-01': geoProb };

    it('formats diagram side-by-side on the right when side=right', () => {
      const template = `\\problem[side=right, scale=0.8]{GEO-01}`;
      const expanded = expandExamLatex(template, probMap, 'exam');

      expect(expanded).toContain('\\begin{minipage}[t]{0.63\\linewidth}');
      expect(expanded).toContain('Find the hypotenuse');
      expect(expanded).toContain('\\end{minipage}\\hfill');
      expect(expanded).toContain('\\begin{minipage}[t]{0.34\\linewidth}');
      expect(expanded).toContain('\\scalebox{0.8}{\\begin{tikzpicture}');
    });

    it('formats diagram side-by-side on the left when side=left', () => {
      const template = `\\problem[side=left]{GEO-01}`;
      const expanded = expandExamLatex(template, probMap, 'exam');

      expect(expanded).toContain('\\begin{minipage}[t]{0.34\\linewidth}');
      expect(expanded).toContain('\\begin{tikzpicture}');
      expect(expanded).toContain('\\end{minipage}\\hfill');
      expect(expanded).toContain('\\begin{minipage}[t]{0.63\\linewidth}');
      expect(expanded).toContain('Find the hypotenuse');
    });

    it('centers diagram by default when no side is requested', () => {
      const template = `\\problem{GEO-01}`;
      const expanded = expandExamLatex(template, probMap, 'exam');

      expect(expanded).toContain('\\begin{center}');
      expect(expanded).toContain('\\begin{tikzpicture}');
      expect(expanded).toContain('\\end{center}');
    });
  });

  describe('ensureMathPackages', () => {
    const doc = (body) =>
      String.raw`\documentclass{article}
\begin{document}
${body}
\end{document}`;

    it('adds tikz when the expanded paper contains a diagram', () => {
      const tex = ensureMathPackages(doc(String.raw`\begin{tikzpicture}\end{tikzpicture}`));
      expect(tex).toContain(String.raw`\usepackage{tikz}`);
      expect(tex.indexOf(String.raw`\usepackage{tikz}`)).toBeLessThan(
        tex.indexOf(String.raw`\begin{document}`)
      );
    });

    it('leaves a paper that already loads tikz alone', () => {
      const already = doc(String.raw`\begin{tikzpicture}\end{tikzpicture}`).replace(
        String.raw`\begin{document}`,
        String.raw`\usepackage{tikz}
\begin{document}`
      );
      expect(ensureMathPackages(already)).toBe(already);
    });

    it('adds tikz-cd for a commutative diagram', () => {
      const tex = ensureMathPackages(doc(String.raw`\begin{tikzcd}\end{tikzcd}`));
      expect(tex).toContain(String.raw`\usepackage{tikz-cd}`);
    });

    it('adds graphicx for an uploaded image', () => {
      const tex = ensureMathPackages(
        doc(String.raw`\includegraphics[width=0.5\textwidth]{figure.png}`)
      );
      expect(tex).toContain(String.raw`\usepackage{graphicx}`);
      expect(tex.indexOf(String.raw`\usepackage{graphicx}`)).toBeLessThan(
        tex.indexOf(String.raw`\begin{document}`)
      );
    });
  });

  describe('suppressPageNumbers', () => {
    const doc = (preamble = '', body = '') =>
      `\\documentclass{article}\n${preamble}\\begin{document}\n${body}\n\\end{document}`;

    it('suppresses the article default page number without rewriting the source', () => {
      const tex = suppressPageNumbers(doc());
      expect(tex).toContain(String.raw`\begin{document}\pagestyle{empty}`);
      expect(tex.match(/\\pagestyle\{empty\}/g)).toHaveLength(1);
    });

    it('clears a fancy footer that prints the page but keeps its headers', () => {
      const tex = suppressPageNumbers(
        doc(
          String.raw`\usepackage{fancyhdr}\pagestyle{fancy}\fancyhf{}\lhead{Exams}\rhead{2026}\cfoot{\thepage}
`
        )
      );
      expect(tex).toContain(String.raw`\begin{document}\fancyfoot{}`);
      expect(tex).toContain(String.raw`\lhead{Exams}`);
      expect(tex).not.toContain(String.raw`\pagestyle{empty}`);
    });

    it('leaves an explicit empty page style and documents without a body alone', () => {
      const already = doc(String.raw`\pagestyle{empty}
`);
      expect(suppressPageNumbers(already)).toBe(already);
      const fragment = String.raw`\documentclass{article}`;
      expect(suppressPageNumbers(fragment)).toBe(fragment);
    });

    it('is applied to expanded builder output', () => {
      const tex = expandExamLatex(doc(), {}, 'exam');
      expect(tex).toContain(String.raw`\begin{document}\pagestyle{empty}`);
    });
  });

  describe('Guts Round Generator (generateGutsRoundLatex)', () => {
    it('creates sets of 3 problems with team headers and proctor scoring tables', () => {
      const exam = { name: 'November Guts', competition: 'BMT' };
      const tex = generateGutsRoundLatex(exam, 6, 3); // 2 sets of 3 problems = 6 problems

      expect(tex).toContain('Set 1 \\quad \\textit{(Problems P[1] --- P[3])}');
      expect(tex).toContain('Set 2 \\quad \\textit{(Problems P[4] --- P[6])}');
      expect(tex).toContain('\\textbf{Team Name:}');
      expect(tex).toContain('\\textbf{\\small Proctor / Scoring Table:}');
      expect(tex).toContain('\\textbf{P[1]} & \\textbf{P[2]} & \\textbf{P[3]} & \\textbf{Total}');
      expect(tex).toContain('\\newpage');
    });
  });

  describe('legacy line-break normalization', () => {
    it('repairs a single-backslash TeX length bracket before compiling', () => {
      const out = formatStatementWithDiagram('P[3]', '', 'Find $AT^2$.\\[2mm] next', {}, '');
      const match = out.match(/\$AT\^2\$\.(\\+)\[2mm\] next/);
      expect(match?.[1]).toHaveLength(2);
    });

    it('leaves a real double-backslash line break alone', () => {
      const out = formatStatementWithDiagram('P[3]', '', 'Find $AT^2$.\\\\[2mm] next', {}, '');
      const match = out.match(/\$AT\^2\$\.(\\+)\[2mm\] next/);
      expect(match?.[1]).toHaveLength(2);
    });
  });

  describe('starred problem tokens', () => {
    it('places a problem with no printed number and no empty label', () => {
      const [token] = parseProblemTokens('\\problem*{P-101}');
      expect(token.unnumbered).toBe(true);
      expect(token.id).toBe('P-101');

      const out = expandProblemToken(token, { latex: 'Find $x$.' }, 'exam', 4);
      expect(out).not.toContain('P[4]');
      expect(out).not.toContain('\\textbf{}');
      expect(out).toContain('Find $x$.');
    });

    it('still labels an ordinary or explicitly numbered token', () => {
      const [plain] = parseProblemTokens('\\problem{P-101}');
      expect(plain.unnumbered).toBe(false);
      expect(expandProblemToken(plain, { latex: 'Find $x$.' }, 'exam', 4)).toContain('P[4]');

      const [numbered] = parseProblemTokens('\\problem*{P-101}{Bonus}');
      expect(expandProblemToken(numbered, { latex: 'Find $x$.' }, 'exam', 4)).not.toContain('Bonus');
    });

    it('drops the label in the answer key too', () => {
      const [token] = parseProblemTokens('\\problem*{P-101}');
      const out = expandProblemToken(token, { latex: 'Find $x$.', answer: '4' }, 'answer_key', 2);
      expect(out).not.toContain('P[2]');
      expect(out).toContain('4');
    });
  });

  describe('LaTeX comments and source line mapping', () => {
    it('ignores \\problem tokens inside LaTeX comments', () => {
      const tex = [
        '\\section{Main Round}',
        '% i think maybe \\problem{G-0001} here?',
        '\\problem{A-0002}',
        'Some text % \\problem{C-0003} in a trailing comment',
        '\\% 50\\% discount with \\problem{NT-0004}',
      ].join('\n');

      const tokens = parseProblemTokens(tex);
      expect(tokens).toHaveLength(2);
      expect(tokens[0].id).toBe('A-0002');
      expect(tokens[1].id).toBe('NT-0004');

      // Unresolved problems in comments do not trigger validation errors
      const unresolved = unresolvedProblemIds(tex, { 'A-0002': { id: 'A-0002' }, 'NT-0004': { id: 'NT-0004' } });
      expect(unresolved).toEqual([]);
    });

    it('preserves commented problem tokens intact during document expansion', () => {
      const tex = [
        '\\section{Start}',
        '% \\problem{DOES_NOT_EXIST}',
        '\\problem{REAL-1}',
      ].join('\n');

      const map = { 'REAL-1': { id: 'REAL-1', latex: 'Compute $1+1$.' } };
      const expanded = expandExamLatex(tex, map, 'exam');

      expect(expanded).toContain('% \\problem{DOES_NOT_EXIST}');
      expect(expanded).toContain('Compute $1+1$.');
    });

    it('maps expanded line positions back to the original author source lines', () => {
      const tex = [
        '\\section{Intro}',
        'Line 2',
        '\\problem{PROB-1}',
        'Line 4',
      ].join('\n');

      const map = {
        'PROB-1': {
          id: 'PROB-1',
          latex: 'Problem statement line 1.\nProblem statement line 2.\nProblem statement line 3.',
        },
      };

      const { latex, lineMap } = expandExamLatexWithMap(tex, map, 'exam');
      expect(lineMap.length).toBeGreaterThan(tex.split('\n').length);
      // Line 1 is section Intro (maps to 1)
      expect(lineMap[1]).toBe(1);
      // Line 2 is Line 2 (maps to 2)
      expect(lineMap[2]).toBe(2);
      // Expanded problem lines map to line 3 where \\problem{PROB-1} sits
      expect(lineMap[4]).toBe(3);
    });
  });
});
