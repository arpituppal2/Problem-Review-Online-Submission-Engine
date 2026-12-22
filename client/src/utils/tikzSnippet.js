/**
 * Normalises a pasted TikZ snippet for insertion into a problem or solution.
 *
 * The preview compiler (and the PDF exporter) already load TikZ, common
 * libraries and their own preamble, so a pasted document preamble is noise
 * inside a problem statement. Strip those wrapper commands, keep any
 * `\tikzset{...}` definitions the author placed above the picture, and leave
 * the picture itself untouched.
 */

const stripComments = (text) => String(text || '').replace(/(^|[^\\])%.*$/gm, '$1');

const stripPreambleCommands = (text) =>
  stripComments(text)
    .replace(/\\documentclass\s*(?:\[[^\]]*\])?\s*\{[^}]*\}/g, '')
    .replace(/\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\}/g, '')
    .replace(/\\usetikzlibrary\s*(?:\[[^\]]*\])?\s*\{[^}]*\}/g, '')
    .replace(/\\(?:begin|end)\s*\{document\}/g, '');

/* Pull every balanced `\tikzset{...}` definition out of the prefix. Braces
   inside the argument can nest (`\tikzset{every node/.style={...}}`). */
function extractTikzsetDefinitions(text) {
  const source = stripPreambleCommands(text);
  const found = [];
  let index = 0;
  while (index < source.length) {
    const start = source.indexOf('\\tikzset', index);
    if (start === -1) break;
    const boundary = source[start - 1];
    if (boundary && /[A-Za-z@]/.test(boundary)) {
      index = start + '\\tikzset'.length;
      continue;
    }
    let cursor = start + '\\tikzset'.length;
    while (cursor < source.length && /\s/.test(source[cursor])) cursor += 1;
    if (source[cursor] !== '{') {
      index = cursor;
      continue;
    }
    let depth = 0;
    let end = cursor;
    for (; end < source.length; end += 1) {
      const ch = source[end];
      if (ch === '\\') {
        end += 1;
        continue;
      }
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          end += 1;
          break;
        }
      }
    }
    if (depth !== 0) break;
    found.push(source.slice(start, end).trim());
    index = end;
  }
  return found;
}

/* Blank out comments while keeping every index aligned with the original, so a
   commented-out \\begin{tikzpicture} cannot hide the real picture or match
   first, yet comments inside the picture stay untouched in the output. */
const maskComments = (text) =>
  String(text || '').replace(/(^|[^\\])(%[^\n]*)/g, (match, lead, comment) => lead + ' '.repeat(comment.length));

export function normalizeTikzSnippet(code = '') {
  const source = String(code ?? '');
  const masked = maskComments(source);
  const envMatch = /\\begin\{(tikzpicture\*?|tikzcd\*?)\}/.exec(masked);
  if (!envMatch) return stripPreambleCommands(source).trim();

  const envName = envMatch[1];
  const endToken = `\\end{${envName}}`;
  const endIndex = masked.indexOf(endToken, envMatch.index + envMatch[0].length);
  if (endIndex === -1) return stripPreambleCommands(source).trim();
  const envEnd = endIndex + endToken.length;

  const definitions = extractTikzsetDefinitions(masked.slice(0, envMatch.index));
  const body = source.slice(envMatch.index, envEnd).trim();
  return [definitions.join('\n'), body].filter(Boolean).join('\n');
}

export default normalizeTikzSnippet;
