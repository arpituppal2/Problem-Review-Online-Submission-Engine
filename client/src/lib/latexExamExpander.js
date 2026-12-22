/**
 * latexExamExpander.js
 *
 * Expands PROSE exam LaTeX templates containing `\problem{ID}`, `\problem[options]{ID}`,
 * or placeholder `\problem{}` / `/problem{}` tokens into full, compilable LaTeX documents
 * for 3 targets:
 *   1. 'exam'       — Contestant exam document (statements + answer spaces/lines)
 *   2. 'solutions'  — Full solutions booklet (statements + step-by-step solutions + boxed answers)
 *   3. 'answer_key' — Proctor grading key / scoring reference
 *
 * Supports:
 *   - Bold P[x] problem numbering
 *   - Empty placeholders \problem{} or /problem{} rendered as [Placeholder problem]
 *   - Intelligent TikZ / Image diagram placement: side-by-side (side=right / side=left),
 *     scaling (scale=0.8), centered (align=center)
 *   - Guts Round generator (sets of problems on separate pages with score tables)
 *   - Standard and Two-Column contest generators
 */

const texEscape = (str = '') => String(str ?? '').replace(/([&%#_{}~^\\])/g, (m) => `\\${m}`);
const ANSWER_BLANK = (width = '4.5cm') => `\\makebox[${width}][l]{\\rule[0.4ex]{${width}}{0.4pt}}`;

/* Answers are authored as either plain text ("4") or TeX math ("15-10\\sqrt2").
   Wrapping every answer in \\textbf{} broke the latter: \\sqrt outside math mode
   aborts the whole compile. Keep answers that already carry math delimiters and
   put bare math commands in \\ensuremath, which is safe in text and in a box. */
function typesetAnswer(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (/\$|\\\(|\\\[|\\begin\{/.test(text)) return text;
  if (/\\[a-zA-Z]+|[\^_]/.test(text)) return `\\ensuremath{${text}}`;
  return text;
}

/**
 * Regex matching \problem{ID}, /problem{ID}, \problem[options]{ID}, and empty placeholders \problem{}
 * Examples:
 *   \problem{P-101}
 *   /problem{}
 *   \problem[side=right, scale=0.8]{GEO-04}
 *   \problem[points=5, label=P[1]]{P-102}
 */
export const PROBLEM_TOKEN_REGEX = /[\\/]problem(\*)?(?:\[([^\]]*)\])?\{([a-zA-Z0-9_-]*(?:@[a-zA-Z0-9_-]+)?)\}(?:\{([^{}]*)\})?/g;

/** The three content commands share one grammar: command{ID}{optional number}. */
export const CONTENT_TOKEN_REGEX =
  /[\\/](problem|answer|solution)(\*)?(?:\[([^\]]*)\])?\{([a-zA-Z0-9_-]*(?:@[a-zA-Z0-9_-]+)?)\}(?:\{([^{}]*)\})?/g;

/**
 * Checks if a character position in LaTeX text is preceded by an unescaped %
 * on the same line, meaning it is inside a LaTeX comment.
 */
export function isPositionInComment(latex = '', index = 0) {
  if (typeof latex !== 'string' || index <= 0) return false;
  const lineStart = latex.lastIndexOf('\n', index - 1) + 1;
  const before = latex.slice(lineStart, index);
  let backslashes = 0;
  for (let i = 0; i < before.length; i++) {
    const ch = before[i];
    if (ch === '\\') {
      backslashes++;
    } else if (ch === '%') {
      if (backslashes % 2 === 0) return true;
      backslashes = 0;
    } else {
      backslashes = 0;
    }
  }
  return false;
}

/**
 * Parses \problem, \answer and \solution tokens.
 * Returns Array<{ kind, fullMatch, id, optionsRaw, options, index, length, isPlaceholder }>
 */
export function parseContentTokens(latex = '') {
  if (typeof latex !== 'string') return [];
  const tokens = [];
  const regex = new RegExp(CONTENT_TOKEN_REGEX.source, 'g');
  let match;
  while ((match = regex.exec(latex)) !== null) {
    if (isPositionInComment(latex, match.index)) {
      continue;
    }
    const fullMatch = match[0];
    const kind = match[1];
    const optionsRaw = match[3] || '';
    const rawId = (match[4] || '').trim();
    // `ID@v4` pins an exact revision; the base ID still resolves the record.
    const [id, revision = ''] = rawId.split('@');
    const options = parseTokenOptions(optionsRaw);
    tokens.push({
      kind,
      fullMatch,
      id,
      revision,
      // `\problem*{ID}` prints the problem without a number, like \section*.
      unnumbered: Boolean(match[2]),
      // Optional second argument: the printed number, e.g. {P14} or {2 [14]}.
      number: (match[5] || '').trim(),
      rawId,
      isPlaceholder: !id,
      optionsRaw,
      options,
      index: match.index,
      length: fullMatch.length,
    });
  }
  return tokens;
}

/** Backwards-compatible \problem-only parser. */
export function parseProblemTokens(latex = '') {
  return parseContentTokens(latex).filter((token) => token.kind === 'problem');
}

/**
 * Parses key=value pairs from bracket options.
 * e.g. "side=right, scale=0.8, points=5" -> { side: "right", scale: "0.8", points: "5" }
 */
export function parseTokenOptions(raw = '') {
  const result = {};
  if (!raw.trim()) return result;
  const parts = raw.split(',');
  for (const part of parts) {
    const [key, val] = part.split('=').map((s) => s.trim());
    if (key) {
      result[key] = val !== undefined ? val : true;
    }
  }
  return result;
}

/**
 * Every distinct \problem{ID} in the source with no authorized record in the
 * expanded map. Callers must stop before compiling: an unresolvable token
 * would otherwise print a placeholder into a nominally successful booklet.
 */
export function unresolvedProblemIds(latex = '', problemMap = {}) {
  const ids = new Set();
  parseContentTokens(latex).forEach((token) => {
    const id = String(token.id || '').trim();
    if (id) ids.add(id);
  });
  return [...ids].filter((id) => !findProblemInMap(id, problemMap));
}

/**
 * Normalizes problem ID lookup: tries exact id, displayId, or case-insensitive match.
 */
export function findProblemInMap(lookupId, problemMap = {}) {
  if (!lookupId) return null;
  const baseId = String(lookupId).split('@')[0];
  if (problemMap[lookupId]) return problemMap[lookupId];
  if (problemMap[baseId]) return problemMap[baseId];

  const normalized = String(baseId).trim().toLowerCase();
  for (const key of Object.keys(problemMap)) {
    const prob = problemMap[key];
    if (!prob) continue;
    if (prob.id && String(prob.id).toLowerCase() === normalized) return prob;
    if (prob.displayId && String(prob.displayId).toLowerCase() === normalized) return prob;
  }
  return null;
}

/**
 * Extracts TikZ diagrams or includegraphics images from problem statement.
 * Returns { hasDiagram, textWithoutDiagram, diagramCode }
 */
export function extractDiagramFromStatement(statement = '') {
  // Matches \begin{tikzpicture}...\end{tikzpicture} or \begin{tikzcd}...\end{tikzcd}
  const tikzMatch = statement.match(/\\begin\{(?:tikzpicture|tikzcd)\}[\s\S]*?\\end\{(?:tikzpicture|tikzcd)\}/i);
  if (tikzMatch) {
    const diagramCode = tikzMatch[0];
    // Strip optional enclosing \begin{center} ... \end{center}
    const textWithout = statement.replace(
      new RegExp(`(?:\\\\begin\\{center\\}\\s*)?${escapeRegex(diagramCode)}(?:\\s*\\\\end\\{center\\})?`, 'i'),
      ''
    ).trim();
    return { hasDiagram: true, textWithoutDiagram: textWithout, diagramCode: diagramCode.trim() };
  }

  // Matches \includegraphics[...] {...}
  const imgMatch = statement.match(/\\includegraphics(?:\[[^\]]*\])?\{[^}]+\}/i);
  if (imgMatch) {
    const diagramCode = imgMatch[0];
    const textWithout = statement.replace(
      new RegExp(`(?:\\\\begin\\{center\\}\\s*)?${escapeRegex(diagramCode)}(?:\\s*\\\\end\\{center\\})?`, 'i'),
      ''
    ).trim();
    return { hasDiagram: true, textWithoutDiagram: textWithout, diagramCode: diagramCode.trim() };
  }

  return { hasDiagram: false, textWithoutDiagram: statement, diagramCode: '' };
}

function escapeRegex(string) {
  return string.replace(/[/\-\\^$*+?.()|[\]{}]/g, '\\$&');
}

/* Older saved problems sometimes contain a single-backslash `\[2mm]` where the
   author meant a line break. LaTeX reads that as an unclosed display-math
   opener, which fails the whole packet. Normalize only a backslash-bracket
   followed by a TeX length, so real display math is untouched. */
function normalizeLegacyLineBreaks(statement = '') {
  const input = String(statement ?? '');
  let output = '';
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    const singleBackslashBeforeSpacing =
      char === '\\' &&
      input[index + 1] === '[' &&
      input[index - 1] !== '\\' &&
      /^\d+(?:\.\d+)?\s*(?:mm|cm|pt|em|ex|in)\]/.test(input.slice(index + 2));
    output += singleBackslashBeforeSpacing ? '\\\\' : char;
  }
  return output;
}
/**
 * Formats a problem statement with intelligent diagram positioning (side-by-side, centered, scaled).
 */
export function formatStatementWithDiagram(labelText, pointsText, rawStatement, tokenOpts = {}, answerBlank = '') {
  const statement = normalizeLegacyLineBreaks(rawStatement);
  // A starred \problem* token arrives with an empty label; print no label at all
  // instead of an empty \textbf{}.
  const label = labelText ? `\\textbf{${labelText}}` : '';
  const { hasDiagram, textWithoutDiagram, diagramCode } = extractDiagramFromStatement(statement);

  if (!hasDiagram) {
    return [
      `\\noindent${label}${pointsText} ${statement}`,
      answerBlank,
      '\\vspace{0.8em}',
    ].filter(Boolean).join('\n');
  }

  // Diagram placement: side=right (default for side-by-side), side=left, or align=center
  const placement = tokenOpts.side || tokenOpts.fig || tokenOpts.align || 'center';
  const scale = tokenOpts.scale || null;
  const figWidth = tokenOpts.figwidth || '0.34\\linewidth';
  const textWidth = tokenOpts.textwidth || '0.63\\linewidth';

  let scaledDiagram = diagramCode;
  if (scale) {
    scaledDiagram = `\\scalebox{${scale}}{${diagramCode}}`;
  }

  if (placement === 'right' || placement === 'side-right' || placement === 'side') {
    return [
      '\\noindent',
      `\\begin{minipage}[t]{${textWidth}}`,
      '\\vspace{0pt}',
      `${label}${pointsText} ${textWithoutDiagram}`,
      answerBlank ? `\\par\\vspace{0.5em}${answerBlank}` : '',
      '\\end{minipage}\\hfill',
      `\\begin{minipage}[t]{${figWidth}}`,
      '\\vspace{0pt}\\centering',
      `\\resizebox{\\linewidth}{!}{%`,
      scaledDiagram,
      `%}`,
      '\\end{minipage}',
      '\\vspace{0.8em}',
    ].filter(Boolean).join('\n');
  }

  if (placement === 'left' || placement === 'side-left') {
    return [
      '\\noindent',
      `\\begin{minipage}[t]{${figWidth}}`,
      '\\vspace{0pt}\\centering',
      `\\resizebox{\\linewidth}{!}{%`,
      scaledDiagram,
      `%}`,
      '\\end{minipage}\\hfill',
      `\\begin{minipage}[t]{${textWidth}}`,
      '\\vspace{0pt}',
      `${label}${pointsText} ${textWithoutDiagram}`,
      answerBlank ? `\\par\\vspace{0.5em}${answerBlank}` : '',
      '\\end{minipage}',
      '\\vspace{0.8em}',
    ].filter(Boolean).join('\n');
  }

  // Default: centered diagram block
  return [
    `\\noindent${label}${pointsText} ${textWithoutDiagram}`,
    '\\begin{center}',
    scale ? `\\scalebox{${scale}}{${scaledDiagram}}` : scaledDiagram,
    '\\end{center}',
    answerBlank,
    '\\vspace{0.8em}',
  ].filter(Boolean).join('\n');
}

/**
 * Expands a single \problem token into LaTeX according to target mode.
 */
export function expandProblemToken(token, problem, mode, problemIndex = 1, options = {}) {
  const { id, options: tokenOpts, isPlaceholder } = token;
  const points = tokenOpts.points ? `${tokenOpts.points} pt${tokenOpts.points === '1' ? '' : 's'}` : null;
  // User explicitly asked: "bold it and say P[x] or something". A starred
  // token opts out: \problem*{ID} places the problem with no printed number.
  const labelText = token.unnumbered
    ? ''
    : token.number || tokenOpts.label || `P[${problemIndex}]`;
  const labelPrefix = labelText ? `\\textbf{${labelText}}` : '';
  const pointsText = points ? ` \\textit{(${points})}` : '';

  // 1. Placeholder Problem (empty \problem{} or /problem{})
  if (isPlaceholder || !id) {
    if (mode === 'solutions') {
      return [
        `\\noindent${labelPrefix}${pointsText} \\textit{[Placeholder Problem — No question assigned yet]}\\par`,
        '\\vspace{0.3em}',
        '\\begin{quote}\\small',
        '\\noindent\\textbf{Solution:}\\quad \\textit{[Placeholder: official solution will appear here when assigned]}',
        '\\end{quote}',
        '\\vspace{0.6em}',
      ].join('\n');
    }
    if (mode === 'answer_key') {
      return `\\noindent${labelText ? `\\textbf{${labelText}:}\\quad ` : ''}\\textit{[Placeholder Answer]}\\par\\vspace{0.3em}`;
    }
    // exam mode:
    return [
      `\\noindent${labelPrefix}${pointsText} \\textit{[Placeholder Problem]}\\par`,
      '\\vspace{1.5cm}',
      `\\hfill \\textbf{Answer:} ${ANSWER_BLANK('4.5cm')}`,
      '\\vspace{0.8em}',
    ].join('\n');
  }

  // 2. Unresolved Problem ID
  if (!problem) {
    if (options.strict) {
      throw new Error(`Problem "${id}" referenced in \\problem{${id}} was not found in bank.`);
    }
    const lead = labelText ? `${labelText}: ` : '';
    return `\\par\\noindent\\fbox{\\textbf{[${lead}Problem \\texttt{${texEscape(id)}} not found in bank]}}\\par\\vspace{0.8em}`;
  }

  const statement = (problem.latex || '(No statement provided)').trim();
  const solution = (problem.solution || '').trim();
  const answer = (problem.answer || '').trim();

  // 3. Solutions Mode
  if (mode === 'solutions') {
    const solBody = solution || '\\textit{No solution provided.}';
    const ansBlock = answer ? `\\par\\vspace{0.35em}\\noindent\\textbf{Answer:}\\quad \\fbox{\\textbf{${typesetAnswer(answer)}}}` : '';
    const formattedStatement = formatStatementWithDiagram(labelText, pointsText, statement, tokenOpts, '');
    return [
      formattedStatement,
      '\\vspace{-0.3em}',
      '\\begin{quote}\\small',
      `\\noindent\\textbf{Solution:}\\quad ${solBody}`,
      ansBlock,
      '\\end{quote}',
      '\\vspace{0.7em}',
    ].join('\n');
  }

  // 4. Answer Key Mode
  if (mode === 'answer_key') {
    const ansText = answer ? typesetAnswer(answer) : '\\textit{None}';
    const topicText = Array.isArray(problem.topics) && problem.topics.length ? ` [${problem.topics.join(', ')}]` : '';
    return `\\noindent${labelText ? `\\textbf{${labelText}:}\\quad ` : ''}\\textbf{${ansText}}${pointsText}${topicText}\\par\\vspace{0.3em}`;
  }

  // 5. Exam Mode (Default)
  const answerBlank = options.answerBlockStyle === 'per-part'
    ? `\\hfill \\textbf{Answer:} ${ANSWER_BLANK('4.5cm')}`
    : options.answerBlockStyle === 'inline'
    ? `\\noindent\\textbf{Answer:} ${ANSWER_BLANK('4.5cm')}`
    : '';

  return formatStatementWithDiagram(labelText, pointsText, statement, tokenOpts, answerBlank);
}

/* \answer{ID}: the statement, then its official answer in a box. This is the
   command the answer-key tab is built from; it deliberately never prints the
   worked solution. */
export function expandAnswerToken(token, problem, problemIndex = 1) {
  const { id, options: tokenOpts, isPlaceholder } = token;
  const points = tokenOpts.points ? `${tokenOpts.points} pt${tokenOpts.points === '1' ? '' : 's'}` : null;
  const pointsText = points ? ` \\textit{(${points})}` : '';
  const labelText = token.unnumbered
    ? ''
    : token.number || tokenOpts.label || `P[${problemIndex}]`;

  if (isPlaceholder || !id) {
    return [
      `\\noindent${labelText ? `\\textbf{${labelText}}` : ''}${pointsText} \\textit{[Placeholder Problem]}\\par`,
      '\\vspace{0.35em}',
      '\\noindent\\textbf{Answer:}\\quad \\fbox{\\textit{No answer yet}}',
      '\\vspace{0.8em}',
    ].join('\n');
  }

  if (!problem) {
    return `\\par\\noindent\\fbox{\\textbf{[${labelText ? `${labelText}: ` : ''}Problem \\texttt{${texEscape(id)}} not found in bank]}}\\par\\vspace{0.8em}`;
  }

  const statement = (problem.latex || '(No statement provided)').trim();
  const answer = (problem.answer || '').trim();
  const formattedStatement = formatStatementWithDiagram(labelText, pointsText, statement, tokenOpts, '');
  return [
    formattedStatement,
    '\\vspace{-0.35em}',
    `\\noindent\\textbf{Answer:}\\quad \\fbox{\\textbf{${answer ? typesetAnswer(answer) : '\\textit{No answer provided.}'}}}`,
    '\\vspace{0.8em}',
  ].join('\n');
}

/* \solution{ID}: the statement, its worked solution, and the boxed answer. */
export function expandSolutionToken(token, problem, problemIndex = 1) {
  const { id, options: tokenOpts, isPlaceholder } = token;
  const points = tokenOpts.points ? `${tokenOpts.points} pt${tokenOpts.points === '1' ? '' : 's'}` : null;
  const pointsText = points ? ` \\textit{(${points})}` : '';
  const labelText = token.unnumbered
    ? ''
    : token.number || tokenOpts.label || `P[${problemIndex}]`;

  if (isPlaceholder || !id) {
    return [
      `\\noindent${labelText ? `\\textbf{${labelText}}` : ''}${pointsText} \\textit{[Placeholder Problem]}\\par`,
      '\\vspace{0.35em}',
      '\\begin{quote}\\small',
      '\\noindent\\textbf{Solution:}\\quad \\textit{No solution yet.}',
      '\\end{quote}',
      '\\vspace{0.8em}',
    ].join('\n');
  }

  if (!problem) {
    return `\\par\\noindent\\fbox{\\textbf{[${labelText ? `${labelText}: ` : ''}Problem \\texttt{${texEscape(id)}} not found in bank]}}\\par\\vspace{0.8em}`;
  }

  const statement = (problem.latex || '(No statement provided)').trim();
  const solution = (problem.solution || '').trim();
  const answer = (problem.answer || '').trim();
  const formattedStatement = formatStatementWithDiagram(labelText, pointsText, statement, tokenOpts, '');
  return [
    formattedStatement,
    '\\vspace{-0.3em}',
    '\\begin{quote}\\small',
    `\\noindent\\textbf{Solution:}\\quad ${solution || '\\textit{No solution provided.}'}`,
    answer
      ? `\\par\\vspace{0.35em}\\noindent\\textbf{Answer:}\\quad \\fbox{\\textbf{${typesetAnswer(answer)}}}`
      : '\\par\\vspace{0.35em}\\noindent\\textbf{Answer:}\\quad \\fbox{\\textit{No answer provided.}}',
    '\\end{quote}',
    '\\vspace{0.8em}',
  ].join('\n');
}

/**
 * Main expansion function.
 */
/* A problem can carry a diagram the exam template did not anticipate. Inserting
   a tikzpicture into a paper whose preamble has no tikz failed the whole
   compile with “Environment tikzpicture undefined”; the paper needs the
   package the content it now contains actually uses. */
export function ensureMathPackages(latex = '') {
  const source = String(latex || '');
  const hasPackage = (name) =>
    new RegExp(`\\\\usepackage(?:\\[[^\\]]*\\])?\\{[^}]*\\b${name}\\b[^}]*\\}`).test(source);
  const missing = [];
  if (/\\begin\{tikzpicture\}/.test(source) && !hasPackage('tikz')) missing.push('tikz');
  if (/\\begin\{tikzcd\}/.test(source) && !hasPackage('tikz-cd')) missing.push('tikz-cd');
  // An uploaded image is inserted as \includegraphics; the starter preamble
  // does not load graphicx, so supply it here rather than failing the compile.
  if (/\\includegraphics\*?/.test(source) && !hasPackage('graphicx')) missing.push('graphicx');
  if (!missing.length) return source;
  const line = `\\usepackage{${missing.join(',')}}`;
  if (/\\begin\{document\}/.test(source)) {
    return source.replace(/\\begin\{document\}/, `${line}\n\\begin{document}`);
  }
  return `${line}\n${source}`;
}

/* Article's default page style prints a bare page number at the bottom.
   Exam documents are assembled by the builder, so that footer is an implicit
   LaTeX default rather than something the author asked for. Suppress it at
   compile time so existing sources do not need to be rewritten. Fancy layouts
   keep their headers; only a footer that explicitly prints \thepage is cleared. */
export function suppressPageNumbers(latex = '') {
  const source = String(latex || '');
  if (!/\\begin\{document\}/.test(source)) return source;
  if (/\\pagestyle\s*\{\s*empty\s*\}/.test(source)) return source;
  const begin = '\\begin{document}';
  if (/\\pagestyle\s*\{\s*fancy\s*\}/.test(source)) {
    const footerPrintsPage =
      /\\cfoot\s*\{[^}]*\\thepage[^}]*\}|\\fancyfoot(?:\[[^\]]*\])?\s*\{[^}]*\\thepage[^}]*\}/.test(
        source
      );
    return footerPrintsPage ? source.replace(begin, `${begin}\\fancyfoot{}`) : source;
  }
  return source.replace(begin, `${begin}\\pagestyle{empty}`);
}

export function expandExamLatexWithMap(latexTemplate = '', problemMap = {}, mode = 'exam', options = {}) {
  if (typeof latexTemplate !== 'string') return { latex: '', lineMap: [] };
  const tokens = parseContentTokens(latexTemplate);
  if (!tokens.length) {
    const rawLines = latexTemplate.split('\n').length;
    const lineMap = Array.from({ length: rawLines + 1 }, (_, i) => i);
    return { latex: suppressPageNumbers(ensureMathPackages(latexTemplate)), lineMap };
  }

  let result = '';
  let lastIndex = 0;
  let counter = 1;

  const getSourceLine = (idx) => latexTemplate.slice(0, idx).split('\n').length;
  const lineMap = [0]; // 1-indexed placeholder

  for (const token of tokens) {
    const sliceBefore = latexTemplate.slice(lastIndex, token.index);
    const sliceBeforeLines = sliceBefore.split('\n');
    const startSourceLine = getSourceLine(lastIndex);

    for (let i = 0; i < sliceBeforeLines.length - 1; i++) {
      lineMap.push(startSourceLine + i);
    }

    result += sliceBefore;

    const tokenSourceLine = getSourceLine(token.index);
    const problem = token.id ? findProblemInMap(token.id, problemMap) : null;
    const expanded =
      token.kind === 'answer'
        ? expandAnswerToken(token, problem, counter++)
        : token.kind === 'solution'
          ? expandSolutionToken(token, problem, counter++)
          : expandProblemToken(token, problem, mode, counter++, options);
    const block = `\n\\par\n${expanded}\n\\par\n`;
    const blockLines = block.split('\n');

    for (let i = 0; i < blockLines.length - 1; i++) {
      lineMap.push(tokenSourceLine);
    }

    result += block;
    lastIndex = token.index + token.length;
  }

  const remaining = latexTemplate.slice(lastIndex);
  const remainingLines = remaining.split('\n');
  const remStartSourceLine = getSourceLine(lastIndex);
  for (let i = 0; i < remainingLines.length; i++) {
    lineMap.push(remStartSourceLine + i);
  }

  result += remaining;
  const finalLatex = suppressPageNumbers(ensureMathPackages(result));
  return { latex: finalLatex, lineMap };
}

export function expandExamLatex(latexTemplate = '', problemMap = {}, mode = 'exam', options = {}) {
  return expandExamLatexWithMap(latexTemplate, problemMap, mode, options).latex;
}

/**
 * Generates an official Guts Round LaTeX document:
 * Problems are organized into distinct sets (e.g. 3 problems per set),
 * each set on its own page with tear-off team header, proctor score box, and \newpage!
 */
export function generateGutsRoundLatex(exam = {}, totalProblems = 27, problemsPerSet = 3, existingProblems = []) {
  const title = texEscape(exam.name || 'Guts Round');
  const competition = texEscape(exam.competition || 'P.R.O.S.E.');
  const date = texEscape(exam.packetConfig?.examDate || '');
  const numSets = Math.ceil(totalProblems / problemsPerSet);

  const pages = [];
  let probCounter = 1;

  for (let s = 1; s <= numSets; s++) {
    const startNum = probCounter;
    const endNum = Math.min(totalProblems, startNum + problemsPerSet - 1);
    const setProblems = [];

    for (let p = startNum; p <= endNum; p++) {
      const existing = existingProblems[p - 1];
      const ref = existing ? (existing.displayId || existing.id) : '';
      setProblems.push(`\\problem{${ref}}\n\\vspace{1.2cm}`);
      probCounter++;
    }

    // Score box header for proctors
    const scoreHeaders = [];
    const scoreBlanks = [];
    for (let p = startNum; p <= endNum; p++) {
      scoreHeaders.push(`\\textbf{P[${p}]}`);
      scoreBlanks.push('');
    }
    scoreHeaders.push('\\textbf{Total}');
    scoreBlanks.push('');

    const setBlock = [
      `% ═══ GUTS SET ${s} (P[${startNum}]–P[${endNum}]) ═══`,
      '\\begin{center}',
      `{\\LARGE\\bfseries ${competition} \\quad --- \\quad ${title}}\\\\[3pt]`,
      `{\\large\\bfseries Set ${s} \\quad \\textit{(Problems P[${startNum}] --- P[${endNum}])}}`,
      '\\end{center}',
      '\\vspace{0.2cm}',
      '\\noindent\\begin{tabularx}{\\linewidth}{lXr}',
      '  \\textbf{Team Name:} \\rule{5cm}{0.4pt} & & \\textbf{Team \\#: } \\rule{2.5cm}{0.4pt} \\\\',
      '\\end{tabularx}',
      '\\vspace{0.4cm}',
      setProblems.join('\n\n'),
      '\\vfill',
      '\\noindent\\textbf{\\small Proctor / Scoring Table:}',
      `\\begin{tabularx}{\\linewidth}{|${'c|'.repeat(scoreHeaders.length)}}`,
      '\\hline',
      `  ${scoreHeaders.join(' & ')} \\\\ \\hline`,
      `  ${scoreBlanks.join(' & ')} \\\\[1.2em] \\hline`,
      '\\end{tabularx}',
      s < numSets ? '\\newpage\n' : '',
    ].join('\n');

    pages.push(setBlock);
  }

  return [
    '\\documentclass[11pt]{article}',
    '\\usepackage[margin=0.9in]{geometry}',
    '\\usepackage{amsmath,amssymb,graphicx,fancyhdr,tabularx}',
    '\\usepackage{tikz}',
    '\\pagestyle{fancy}',
    '\\fancyhf{}',
    `\\lhead{${competition} --- ${title}}`,
    `\\rhead{${date || 'Guts Round'}}`,
    '\\cfoot{\\thepage}',
    '\\setlength{\\headheight}{14pt}',
    '',
    '\\begin{document}',
    '',
    pages.join('\n\n'),
    '',
    '\\end{document}',
  ].join('\n');
}

/**
 * Generates a clean Standard Contest LaTeX document.
 */
export function generateStandardContestLatex(exam = {}, totalProblems = 10, existingProblems = []) {
  const title = texEscape(exam.name || 'Contest Exam');
  const competition = texEscape(exam.competition || 'P.R.O.S.E.');
  const date = texEscape(exam.packetConfig?.examDate || '');
  const instructions = exam.preamble?.trim() || 'Calculators are strictly forbidden. Express all answers in exact simplified form.';

  const problemBlocks = [];
  for (let i = 1; i <= totalProblems; i++) {
    const existing = existingProblems[i - 1];
    const ref = existing ? (existing.displayId || existing.id) : '';
    problemBlocks.push(`\\problem{${ref}}\n\\vspace{0.9cm}`);
  }

  return [
    '\\documentclass[11pt]{article}',
    '\\usepackage[margin=1in]{geometry}',
    '\\usepackage{amsmath,amssymb,graphicx,fancyhdr,enumitem}',
    '\\usepackage{tikz}',
    '\\pagestyle{fancy}',
    '\\fancyhf{}',
    `\\lhead{${competition}}`,
    `\\rhead{${title}}`,
    '\\cfoot{\\thepage}',
    '\\setlength{\\headheight}{14pt}',
    '',
    '\\begin{document}',
    '',
    '\\begin{center}',
    `{\\LARGE\\bfseries ${title}}\\\\[6pt]`,
    `{\\large ${competition}}`,
    date ? `\\\\[4pt]{\\normalsize ${date}}` : '',
    '\\end{center}',
    '\\vspace{0.4cm}',
    '',
    '\\noindent\\textbf{Instructions:} ' + texEscape(instructions).replace(/\n/g, '\\\\ '),
    '\\vspace{0.6cm}',
    '',
    problemBlocks.join('\n\n'),
    '',
    '\\end{document}',
  ].join('\n');
}

/**
 * Generates a Two-Column Contest LaTeX document (Sprint / Speed rounds).
 */
export function generateTwoColumnContestLatex(exam = {}, totalProblems = 20, existingProblems = []) {
  const title = texEscape(exam.name || 'Sprint Round');
  const competition = texEscape(exam.competition || 'P.R.O.S.E.');
  const date = texEscape(exam.packetConfig?.examDate || '');

  const problemBlocks = [];
  for (let i = 1; i <= totalProblems; i++) {
    const existing = existingProblems[i - 1];
    const ref = existing ? (existing.displayId || existing.id) : '';
    problemBlocks.push(`\\problem{${ref}}\n\\vspace{0.7cm}`);
  }

  return [
    '\\documentclass[10pt]{article}',
    '\\usepackage[margin=0.75in]{geometry}',
    '\\usepackage{amsmath,amssymb,graphicx,fancyhdr,multicol}',
    '\\usepackage{tikz}',
    '\\pagestyle{fancy}',
    '\\fancyhf{}',
    `\\lhead{${competition} --- ${title}}`,
    `\\rhead{${date || '\\thepage'}}`,
    '\\cfoot{\\thepage}',
    '\\setlength{\\headheight}{14pt}',
    '',
    '\\begin{document}',
    '',
    '\\begin{center}',
    `{\\Large\\bfseries ${competition} \\quad --- \\quad ${title}}\\\\[4pt]`,
    '\\end{center}',
    '\\vspace{0.3cm}',
    '',
    '\\begin{multicols}{2}',
    problemBlocks.join('\n\n'),
    '\\end{multicols}',
    '',
    '\\end{document}',
  ].join('\n');
}

/**
 * Generates a standalone publication-grade Answer Key PDF LaTeX document.
 */
export function buildStandaloneAnswerKeyLatex(exam = {}, problems = []) {
  const title = texEscape(exam.name || 'Answer Key');
  const competition = texEscape(exam.competition || 'P.R.O.S.E.');
  const date = texEscape(exam.packetConfig?.examDate || '');

  const rows = problems.map((prob, idx) => {
    const num = `P[${idx + 1}]`;
    const disp = texEscape(prob.displayId || `Q${idx + 1}`);
    const topic = texEscape(Array.isArray(prob.topics) ? prob.topics.join(', ') : '—');
    const answer = prob.answer ? prob.answer : '\\textit{No key}';
    const diff = prob.difficulty ? `${prob.difficulty}/10` : '—';
    return `${num} & ${disp} & ${topic} & ${diff} & ${answer} \\\\ \\hline`;
  });

  return [
    '\\documentclass[11pt]{article}',
    '\\usepackage[margin=1in]{geometry}',
    '\\usepackage{amsmath,amssymb,tabularx,booktabs,fancyhdr}',
    '\\pagestyle{fancy}',
    '\\fancyhf{}',
    `\\lhead{\\textbf{${competition}}}`,
    `\\chead{\\textbf{${title} — Official Answer Key}}`,
    `\\rhead{${date || '\\thepage'}}`,
    '\\cfoot{\\thepage}',
    '\\begin{document}',
    '\\begin{center}',
    `{\\LARGE\\bfseries ${competition}}\\\\[4pt]`,
    `{\\Large\\bfseries ${title} — Answer Key}\\\\[4pt]`,
    date ? `{\\normalsize ${date}}\\\\[8pt]` : '\\vspace{4pt}',
    '\\end{center}',
    '\\vspace{0.5cm}',
    '\\noindent\\begin{tabularx}{\\linewidth}{|c|l|l|c|X|}',
    '\\hline',
    '\\textbf{Number} & \\textbf{Problem ID} & \\textbf{Topic} & \\textbf{Diff} & \\textbf{Official Answer} \\\\ \\hline',
    rows.join('\n') || 'P[1] & — & — & — & No problems assigned \\\\ \\hline',
    '\\end{tabularx}',
    '\\end{document}',
  ].join('\n');
}

/**
 * Converts existing exam metadata and slot assignments into an initial editable
 * LaTeX document containing `\\problem{...}` tokens.
 */
export function generateInitialMasterLatex(exam = {}, slotDefs = [], assignmentMap = {}) {
  const title = texEscape(exam.name || 'Exam');
  const competition = texEscape(exam.competition || 'P.R.O.S.E.');
  const date = texEscape(exam.packetConfig?.examDate || '');
  const instructions = exam.preamble?.trim() || 'Calculators are strictly forbidden. Express all answers in exact simplified form.';

  const bySection = new Map();
  slotDefs.forEach((slot) => {
    if (!bySection.has(slot.sectionIndex)) bySection.set(slot.sectionIndex, []);
    bySection.get(slot.sectionIndex).push(slot);
  });
  const sections = Array.isArray(exam.sections) && exam.sections.length ? exam.sections : [{ name: 'Main Round' }];

  const bodyLines = [];

  sections.forEach((sec, si) => {
    const slots = bySection.get(si) || [];
    if (!slots.length) return;
    const secName = sec.name || `Section ${si + 1}`;
    bodyLines.push(`\\section*{${texEscape(secName)}}`);
    bodyLines.push('');

    slots.forEach((slot) => {
      const assign = assignmentMap[`${slot.sectionIndex}-${slot.slotIndex}`];
      const prob = assign?.pinnedContent || assign?.problem;
      const ref = prob?.displayId || prob?.id || '';
      bodyLines.push(`\\problem{${ref}}`);
      bodyLines.push('');
      bodyLines.push('\\vspace{0.8cm}');
      bodyLines.push('');
    });
  });

  return [
    '\\documentclass[11pt]{article}',
    '\\usepackage[margin=1in]{geometry}',
    '\\usepackage{amsmath,amssymb,graphicx,fancyhdr,enumitem}',
    '\\usepackage{tikz}',
    '\\pagestyle{fancy}',
    '\\fancyhf{}',
    `\\lhead{${competition}}`,
    `\\rhead{${title}}`,
    '\\cfoot{\\thepage}',
    '\\setlength{\\headheight}{14pt}',
    '',
    '\\begin{document}',
    '',
    '\\begin{center}',
    `{\\LARGE\\bfseries ${title}}\\\\[6pt]`,
    `{\\large ${competition}}`,
    date ? `\\\\[4pt]{\\normalsize ${date}}` : '',
    '\\end{center}',
    '\\vspace{0.5cm}',
    '',
    '\\noindent\\textbf{Instructions:} ' + texEscape(instructions).replace(/\n/g, '\\\\ '),
    '\\vspace{0.8cm}',
    '',
    bodyLines.join('\n'),
    '',
    '\\end{document}',
  ].join('\n');
}
