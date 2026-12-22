import { describe, it, expect } from 'vitest';
import {
  renderLatexToHtml,
  parseSegments,
  stripTikz,
  extractAllTikz,
  findTikzAtCursor,
  insertTikzAt,
  replaceTikzBlock,
  deleteTikzBlock,
  stripLatexComments,
  renderChatTextToHtml,
} from '../lib/latexRender';

describe('renderLatexToHtml — TikZ/Asymptote placeholders', () => {
  it('renders a placeholder instead of echoing tikzpicture source', () => {
    const html = renderLatexToHtml(
      'See \\begin{tikzpicture}\\draw (0,0) -- (1,1);\\end{tikzpicture} end'
    );
    expect(html).toContain('latex-tikz');
    expect(html).toContain('is-loading');
    expect(html).toContain('latex-tikz__spinner');
    expect(html).toContain('Rendering diagram preview…');
    expect(html).not.toContain('Live preview can’t draw TikZ');
    expect(html).toContain('TikZ diagram');
    expect(html).not.toContain('draw (0,0)');
    expect(html).toContain('data-tikz=');
  });

  it('covers tikzcd and asy environments', () => {
    expect(renderLatexToHtml('\\begin{tikzcd} A \\arrow[r] & B \\end{tikzcd}')).toContain(
      'TikZ diagram'
    );
    expect(renderLatexToHtml('\\begin{asy}draw((0,0)--(1,1));\\end{asy}')).toContain(
      'Asymptote diagram'
    );
  });

  it('keeps rendering math around drawing environments', () => {
    const html = renderLatexToHtml('Let $x=1$.\n\n\\begin{tikzpicture}\\node at (0,0) {$x$};\\end{tikzpicture}');
    expect(html).toContain('latex-tikz');
    expect(html).toContain('katex');
  });

  it('renders a simple tabular as a typeset array instead of a PDF-only placeholder', () => {
    const table = String.raw`A grid below.
\begin{center}
\begin{tabular}{|c|c|c|c|}
\hline
1 & 2 & 3 & 4 \\
\hline
3 & 4 & 1 & 2 \\
\hline
\end{tabular}
\end{center}`;
    const html = renderLatexToHtml(table);
    expect(html).not.toContain('Tables render in the compiled PDF export.');
    expect(html).not.toContain('latex-tikz__hint');
    expect(html).toContain('katex');
    expect(html).toContain('mtable');
  });

  it('still renders $$ and \\[\\] display math', () => {
    const html = renderLatexToHtml('Solve $$x^2 + 1$$ and \\[y^2\\] now');
    expect(html).toContain('katex-display');
    expect(html).not.toContain('latex-tikz');
  });

  it('keeps an escaped dollar inside math instead of closing the span', () => {
    expect(parseSegments(String.raw`A price like $\$14.99$ today.`)).toEqual([
      { type: 'text', value: 'A price like ' },
      { type: 'inline', value: String.raw`\$14.99` },
      { type: 'text', value: ' today.' },
    ]);
    expect(parseSegments(String.raw`$$\$14.99$$`)).toEqual([
      { type: 'display', value: String.raw`\$14.99` },
    ]);
  });

  it('keeps currency literal and fixes dollar-math desync without trailing dollars', () => {
    expect(parseSegments('It costs $15, and the exponent is $n$.')).toEqual([
      { type: 'text', value: 'It costs $15, and the exponent is ' },
      { type: 'inline', value: 'n' },
      { type: 'text', value: '.' },
    ]);
    expect(parseSegments('The prize is $20,000$ today.')).toEqual([
      { type: 'text', value: 'The prize is $20,000 today.' },
    ]);
    expect(parseSegments('It costs $15$.')).toEqual([
      { type: 'text', value: 'It costs $15.' },
    ]);
    expect(parseSegments('Since $7$ is an odd prime and $7 \\mid 3+4$, we have $v_7(3^n + 4^n)$.'))
      .toEqual([
        { type: 'text', value: 'Since ' },
        { type: 'inline', value: '7' },
        { type: 'text', value: ' is an odd prime and ' },
        { type: 'inline', value: '7 \\mid 3+4' },
        { type: 'text', value: ', we have ' },
        { type: 'inline', value: 'v_7(3^n + 4^n)' },
        { type: 'text', value: '.' },
      ]);
    expect(parseSegments('Since $7$ is an odd prime and $7 \\mid 3+4, we have $v_7(3^n + 4^n)$.'))
      .toEqual([
        { type: 'text', value: 'Since ' },
        { type: 'inline', value: '7' },
        { type: 'text', value: ' is an odd prime and ' },
        { type: 'inline', value: '7 \\mid 3+4' },
        { type: 'text', value: ', we have ' },
        { type: 'inline', value: 'v_7(3^n + 4^n)' },
        { type: 'text', value: '.' },
      ]);
    expect(parseSegments('In $2023$, find the least n; $100$ works.')).toEqual([
      { type: 'text', value: 'In ' },
      { type: 'inline', value: '2023' },
      { type: 'text', value: ', find the least n; ' },
      { type: 'inline', value: '100' },
      { type: 'text', value: ' works.' },
    ]);
    expect(parseSegments('An unclosed $x\nnext $y$')).toEqual([
      { type: 'text', value: 'An unclosed $x\nnext ' },
      { type: 'inline', value: 'y' },
    ]);
    const html = renderLatexToHtml('It costs $15, and the exponent is $n$. The prize is $20,000$.');
    expect(html).toContain('katex');
    expect(html).not.toContain('andtheexponentisn');
    expect(html).not.toContain('$20,000$');
    expect(html).not.toContain('$15$');
  });

  it('parses bracket and paren TeX delimiters', () => {
    expect(parseSegments(String.raw`A \(x\) and \[y^2\].`)).toEqual([
      { type: 'text', value: 'A ' },
      { type: 'inline', value: 'x' },
      { type: 'text', value: ' and ' },
      { type: 'display', value: 'y^2' },
      { type: 'text', value: '.' },
    ]);
  });

  it('renders a literal dollar in prose and inside math', () => {
    expect(renderLatexToHtml(String.raw`It costs \$14.99.`)).toContain(
      'It costs $14.99.'
    );

    const html = renderLatexToHtml(String.raw`It costs $\$14.99$ today.`);
    expect(html).toContain('katex');
    expect(html).not.toContain('14.99$');
  });

  it('drops LaTeX line-break spacing from prose instead of leaking it', () => {
    const input = String.raw`A circle of radius $5$.\\[2mm]\begin{tikzpicture}\draw (0,0) circle (1);\end{tikzpicture}`;
    const html = renderLatexToHtml(input);
    expect(html).toContain('A circle of radius');
    expect(html).not.toContain('[2mm]');
    expect(html).toContain('latex-tikz');
  });

  it('stripTikz cleanly removes tikzpicture, tikzcd, asy, and empty center wrappers', () => {
    const input = 'Problem text with $x=1$.\n\\begin{center}\n\\begin{tikzpicture}[scale=0.5]\n\\draw (0,0) grid (9,9);\n\\end{tikzpicture}\n\\end{center}\nMore text.';
    const output = stripTikz(input);
    expect(output).not.toContain('tikzpicture');
    expect(output).not.toContain('draw (0,0)');
    expect(output).not.toContain('center');
    expect(output).toContain('Problem text with $x=1$.');
    expect(output).toContain('More text.');
  });

  it('extractAllTikz finds multiple drawing blocks', () => {
    const input = 'Intro\n\\begin{tikzpicture}\\draw(0,0);\\end{tikzpicture}\nMiddle\n\\begin{tikzcd}A\\end{tikzcd}\nOutro';
    const all = extractAllTikz(input);
    expect(all).toHaveLength(2);
    expect(all[0].env).toBe('tikzpicture');
    expect(all[1].env).toBe('tikzcd');
  });

  it('findTikzAtCursor locates the exact block enclosing cursor', () => {
    const input = 'Intro\n\\begin{tikzpicture}\\draw(0,0);\\end{tikzpicture}\nMiddle\n\\begin{tikzcd}A\\end{tikzcd}\nOutro';
    const all = extractAllTikz(input);
    // Position inside second block
    const pos2 = all[1].index + 5;
    const found = findTikzAtCursor(input, pos2);
    expect(found.env).toBe('tikzcd');

    // Position outside any block returns null
    const foundOutside = findTikzAtCursor(input, 2);
    expect(foundOutside).toBeNull();
  });

  it('insertTikzAt inserts diagram cleanly at cursor without overwriting existing diagrams', () => {
    const input = 'First line.\n\nSecond line.';
    const newDiagram = '\\begin{tikzpicture}\\draw(1,1);\\end{tikzpicture}';
    const insertPos = 'First line.'.length; // right after first line

    const output = insertTikzAt(input, newDiagram, insertPos);
    expect(output).toContain('First line.\n\n\\begin{tikzpicture}\\draw(1,1);\\end{tikzpicture}\n\nSecond line.');
  });

  it('replaceTikzBlock with null oldBlock appends or inserts instead of overwriting first block', () => {
    const input = 'Intro\n\\begin{tikzpicture}\\draw(0,0);\\end{tikzpicture}\nOutro';
    const newDiagram = '\\begin{tikzcd}X \\arrow[r] & Y\\end{tikzcd}';

    // Adding second diagram without an oldBlock should NOT replace the first diagram
    const output = replaceTikzBlock(input, null, newDiagram);
    expect(output).toContain('\\begin{tikzpicture}\\draw(0,0);\\end{tikzpicture}');
    expect(output).toContain('\\begin{tikzcd}X \\arrow[r] & Y\\end{tikzcd}');
  });

  it('deleteTikzBlock cleanly removes a targeted diagram', () => {
    const input = 'Intro\n\n\\begin{tikzpicture}\\draw(0,0);\\end{tikzpicture}\n\nOutro';
    const toDelete = '\\begin{tikzpicture}\\draw(0,0);\\end{tikzpicture}';
    const output = deleteTikzBlock(input, toDelete);
    expect(output).toBe('Intro\n\nOutro');
    expect(output).not.toContain('tikzpicture');
  });

  it('replaceTikzBlock replaces exact block in place without pasting under', () => {
    const input = 'Header text\n\\begin{tikzpicture}\\draw(0,0);\\end{tikzpicture}\nFooter text';
    const oldBlock = '\\begin{tikzpicture}\\draw(0,0);\\end{tikzpicture}';
    const newBlock = '\\begin{tikzpicture}[scale=2]\\draw(1,1);\\end{tikzpicture}';

    const output = replaceTikzBlock(input, oldBlock, newBlock);
    expect(output).toBe('Header text\n\\begin{tikzpicture}[scale=2]\\draw(1,1);\\end{tikzpicture}\nFooter text');
    expect(output).not.toContain('\\draw(0,0)');
  });

  it('supports full multi-diagram lifecycle: add 2nd diagram, edit 2nd diagram, delete 1st diagram', () => {
    const docWithOne = 'Problem Statement:\n\\begin{tikzpicture}\\draw(0,0)--(1,1);\\end{tikzpicture}\nMore text.';
    const diag2 = '\\begin{tikzcd}A \\arrow[r] & B\\end{tikzcd}';

    // 1. Add 2nd diagram
    const docWithTwo = insertTikzAt(docWithOne, diag2, docWithOne.length);
    const allAfterAdd = extractAllTikz(docWithTwo);
    expect(allAfterAdd).toHaveLength(2);
    expect(allAfterAdd[0].env).toBe('tikzpicture');
    expect(allAfterAdd[1].env).toBe('tikzcd');

    // 2. Edit 2nd diagram in place
    const updatedDiag2 = '\\begin{tikzcd}A \\arrow[r, "f"] & B\\end{tikzcd}';
    const docEdited = replaceTikzBlock(docWithTwo, allAfterAdd[1].block, updatedDiag2);
    const allAfterEdit = extractAllTikz(docEdited);
    expect(allAfterEdit).toHaveLength(2);
    expect(allAfterEdit[0].block).toBe(allAfterAdd[0].block); // Diagram 1 untouched!
    expect(allAfterEdit[1].block).toBe(updatedDiag2);

    // 3. Delete 1st diagram
    const docAfterDelete = deleteTikzBlock(docEdited, allAfterEdit[0].block);
    const allAfterDelete = extractAllTikz(docAfterDelete);
    expect(allAfterDelete).toHaveLength(1);
    expect(allAfterDelete[0].block).toBe(updatedDiag2);
    expect(docAfterDelete).not.toContain('tikzpicture');
  });

  it('renders chat percentages as literal text and escapes HTML', () => {
    const html = renderChatTextToHtml('There is a 50% chance **today** and a 10% chance <script>x</script>.');
    expect(html).toContain('50% chance');
    expect(html).toContain('10% chance');
    expect(html).toContain('<strong>today</strong>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('stripLatexComments strips comments but preserves literal \\%', () => {
    const input = '% Start of file\nLet $x=5$ % inline comment\n100\\% profit\n\\% not comment\n\\\\% backslash then comment';
    const clean = stripLatexComments(input);
    expect(clean).not.toContain('Start of file');
    expect(clean).not.toContain('inline comment');
    expect(clean).toContain('Let $x=5$');
    expect(clean).toContain('100\\% profit');
    expect(clean).toContain('\\% not comment');
    expect(clean).not.toContain('backslash then comment');
  });

  it('renders LaTeX comments invisibly in compiled HTML output', () => {
    const input = '% PROSE Private Cloud Scratchpad\n% Continuous LaTeX draft\nEvaluate the integral $x^2$.';
    const html = renderLatexToHtml(input);
    expect(html).not.toContain('PROSE Private Cloud Scratchpad');
    expect(html).not.toContain('Continuous LaTeX draft');
    expect(html).toContain('Evaluate the integral');
    expect(html).toContain('katex');
  });

  it('formats \\section* and \\textbf as typeset headings and bold text', () => {
    const input = '\\section*{Problem Ideas}\n\\textbf{Problem 1.} Find all primes $p$.';
    const html = renderLatexToHtml(input);
    expect(html).toContain('latex-doc-section');
    expect(html).toContain('Problem Ideas');
    expect(html).toContain('latex-doc-bold');
    expect(html).toContain('Problem 1.');
    expect(html).not.toContain('\\section*{Problem Ideas}');
    expect(html).not.toContain('\\textbf{Problem 1.}');
  });

  it('sanitizes contest preambles, makebox and !{\\vline} tabulars without katex errors', () => {
    const input = `The grid below contains the numbers 1 through 20.
\\[\\renewcommand{\\arraystretch}{2.2} \\setlength{\\tabcolsep}{0pt} \\begin{tabular}{!{\\vline}c!{\\vline}} \\hline \\makebox[1cm]{\\sffamily\\Large 12} & \\makebox[1cm]{\\sffamily\\Large 1} \\\\ \\hline \\end{tabular}\\]`;
    const html = renderLatexToHtml(input);
    expect(html).not.toContain('katex-error');
    expect(html).not.toContain('color:#cc0000');
    expect(html).toContain('12');
    expect(html).toContain('1');
    expect(html).toContain('mtable');
  });
});
