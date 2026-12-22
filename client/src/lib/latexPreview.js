import { stripTikz } from './latexRender.js';

const MARKDOWN_IMAGE_RE = /!\[[^\]]*\]\([^)]*\)/g;
const HTML_IMAGE_RE = /<img\b[^>]*>/gi;
const INCLUDEGRAPHICS_RE = /\\includegraphics(?:\s*\[[^\]]*\])?\s*\{[^}]*\}/gi;
const DIAGRAM_TOKEN_RE = /\[(?:Diagram|TikZ):[^\]]*\]/gi;
const INLINE_TIKZ_RE = /\\tikz(?:\s*\[[^\]]*\])?\s*\{[^{}]*\}/g;

/**
 * A dense surface (Inventory row, preview sheet, exam picker) is a text
 * glance. Remove every drawing and image form before the renderer sees it:
 * TikZ environments, source includes, Markdown data images and raw HTML
 * images. Text around a figure survives; the figure never reaches KaTeX's
 * image path or the server-side TikZ enhancer. Whitespace is preserved so a
 * full preview can keep its paragraphs; `previewStatement` collapses it for
 * a table row.
 */
export function stripStatementMedia(value) {
  return stripTikz(String(value || ''))
    .replace(MARKDOWN_IMAGE_RE, ' ')
    .replace(HTML_IMAGE_RE, ' ')
    .replace(INCLUDEGRAPHICS_RE, ' ')
    .replace(DIAGRAM_TOKEN_RE, ' ')
    .replace(INLINE_TIKZ_RE, ' ')
    .trim();
}

/**
 * A table row is a scan line, not a document. TikZ blocks are stripped before
 * this preview reaches `KatexRenderer`, so a figure can never set the row's
 * height or paint a diagram placeholder inside a list. The full statement
 * (diagram included) still opens in the problem sheet.
 */
export function previewStatement(value) {
  const text = stripStatementMedia(value)
    .replace(/[\\]{1,2}\[\s*\d+(?:\.\d+)?\s*(?:mm|cm|pt|em|ex|in)\s*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text) return text;
  return /(?:tikzpicture|tikzcd|asy|includegraphics|!\[|<img)/i.test(String(value || ''))
    ? 'Diagram'
    : '';
}
