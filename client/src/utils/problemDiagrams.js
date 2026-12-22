/**
 * Utilities for extracting and serializing TikZ/tikzcd diagrams to and from
 * problem LaTeX statements.
 *
 * Prevents massive raw TikZ code blocks from cluttering the problem composer
 * textarea by presenting each diagram as a compact, clickable block with a
 * customizable title (up to 50 chars).
 */

const TIKZ_ENV_RE =
  /(?:%\s*(?:\[tikz-title:\s*([^\]]+)\]|(?:[tT]itle:\s*)?([^\n]+))\s*\n\s*)?(\\begin\{(?:tikzpicture\*?|tikzcd\*?)\}[\s\S]*?\\end\{(?:tikzpicture\*?|tikzcd\*?)\})/g;

/**
 * Extracts all TikZ diagrams out of raw LaTeX source.
 * Returns `cleanText` (for the textarea) and an array of diagram objects.
 */
export function parseDiagramsFromLatex(latex = '') {
  if (!latex || typeof latex !== 'string') {
    return { cleanText: '', diagrams: [] };
  }

  // Fast path: if no TikZ environment exists, return raw text as-is without modifying spaces or newlines
  if (!latex.includes('\\begin{tikzpicture') && !latex.includes('\\begin{tikzcd')) {
    return { cleanText: latex, diagrams: [] };
  }

  const str = String(latex);
  const diagrams = [];
  let counter = 1;

  // Replace each TikZ diagram block with a compact token if inline, or strip if at end
  const cleanText = str
    .replace(TIKZ_ENV_RE, (match, titleA, titleB, code, offset, fullSource) => {
      const rawTitle = (titleA || titleB || '').trim();
      const title =
        rawTitle && !rawTitle.startsWith('\\')
          ? rawTitle.slice(0, 50)
          : `TikZ Diagram ${counter}`;

      const id = `diag-${Date.now()}-${counter++}-${Math.random().toString(36).slice(2, 6)}`;
      diagrams.push({
        id,
        title,
        code: code.trim(),
      });

      // Check if this diagram was inline in prose (has actual prose text after it, ignoring spacing/comments/other diagrams)
      const after = fullSource
        .slice(offset + match.length)
        .replace(/\\hspace\{[^}]*\}|\s+|%.*/g, '')
        .trim();
      if (after.length > 0 && !after.startsWith('\\begin{tikzpicture') && !after.startsWith('\\begin{tikzcd')) {
        return `[Diagram: ${title}]`;
      }
      return '';
    })
    .replace(/\\hspace\{[^}]*\}/g, '')
    .replace(/\n{3,}/g, '\n\n');

  // If diagrams were stripped from the end, remove the dangling connector newlines
  const finalCleanText = diagrams.length > 0 ? cleanText.replace(/\n+$/, '') : cleanText;

  return { cleanText: finalCleanText, diagrams };
}

/**
 * Re-serializes clean textarea text with its active diagrams into valid LaTeX.
 * Preserves placement tokens `[Diagram: Title]` or appends at the bottom.
 * Never trims trailing whitespace from cleanText so user spacebar typing is preserved.
 */
export function serializeDiagramsToLatex(cleanText = '', diagrams = []) {
  const text = cleanText ?? '';
  if (!diagrams || !diagrams.length) return text;

  let result = text;
  const appended = [];

  diagrams.forEach((diag) => {
    const title = (diag.title || 'TikZ Diagram').trim().slice(0, 50);
    const escapedTitle = title.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
    const tokenRe = new RegExp(`\\[(?:Diagram|TikZ):\\s*${escapedTitle}\\]`, 'gi');
    const block = `% [tikz-title: ${title}]\n${diag.code.trim()}`;

    if (tokenRe.test(result)) {
      result = result.replace(tokenRe, block);
    } else {
      appended.push(block);
    }
  });

  if (appended.length > 0) {
    return result ? `${result}\n\n${appended.join('\n\n')}` : appended.join('\n\n');
  }

  return result;
}
