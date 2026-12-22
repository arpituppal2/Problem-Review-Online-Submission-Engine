/* Browse rows are labels, not pages. A raw statement carries TikZ and
   Asymptote source, which the renderer turns into a full figure: one geometry
   problem then paints a page-sized diagram into the list. Strip the drawing
   environments and display scaffolding, collapse whitespace, and shorten to
   one readable excerpt that never ends inside math. */

const FIGURE_ENVIRONMENTS =
  /\\begin\{(tikzpicture|asy|figure|wrapfigure|center)\}[\s\S]*?\\end\{\1\}/g;

/* A line break is written `\\[2mm]`; a single `\[...\]` is display math. */
const LINE_BREAK_SPACING = new RegExp(String.raw`\\\\\[[^\]]*\]`, 'g');

const BACKSLASH = '\\';

export function browseText(latex) {
  return String(latex || '')
    .replace(FIGURE_ENVIRONMENTS, ' ')
    .replace(/\\includegraphics(\[[^\]]*\])?(\{[^}]*\})?/g, ' ')
    .replace(LINE_BREAK_SPACING, ' ')
    .replace(/\\(?:begin|end)\{(?:enumerate|itemize|description|parts)\}/g, ' ')
    .replace(/\\item\b(\[[^\]]*\])?/g, ' · ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s·]+|[\s·]+$/g, '')
    .trim();
}

export function browseExcerpt(latex, limit = 200) {
  const text = browseText(latex);
  if (text.length <= limit) return text;

  /* Do not cut in the middle of `$…$`, `$$…$$`, `\(…\)` or `\[…\]`. If the
     limit falls inside one, stop at its opener so the renderer gets a complete
     expression instead of echoing raw source. */
  let inMath = null;
  let mathStart = -1;
  for (let i = 0; i < limit && i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];
    if (inMath) {
      if (inMath === '$' && char === '$' && text[i - 1] !== BACKSLASH) {
        inMath = null;
      } else if (inMath === '$$' && char === '$' && next === '$' && text[i - 1] !== BACKSLASH) {
        inMath = null;
        i += 1;
      } else if (inMath === ']' && char === BACKSLASH && next === ']') {
        inMath = null;
        i += 1;
      } else if (inMath === ')' && char === BACKSLASH && next === ')') {
        inMath = null;
        i += 1;
      }
      continue;
    }
    if (char === '$' && text[i - 1] !== BACKSLASH) {
      if (next === '$') {
        inMath = '$$';
        i += 1;
      } else {
        inMath = '$';
      }
      mathStart = i;
    } else if (char === BACKSLASH && (next === '[' || next === '(')) {
      inMath = next === '[' ? ']' : ')';
      mathStart = i;
      i += 1;
    }
  }
  const clipped = text.slice(
    0,
    inMath ? Math.max(0, mathStart) : Math.min(limit, text.length)
  );
  const atWord = clipped.lastIndexOf(' ');
  let out = (atWord > limit * 0.6 ? clipped.slice(0, atWord) : clipped).trim();

  // An excerpt must not end inside `$…$`: KaTeX would print the stray tail.
  const dollars = out.match(/(^|[^\\])\$/g) || [];
  if (dollars.length % 2 === 1) {
    const last = out.lastIndexOf('$');
    if (last > 0) out = out.slice(0, last).trim();
  }

  return `${out.replace(/[.,;:\s]+$/, '')}…`;
}
