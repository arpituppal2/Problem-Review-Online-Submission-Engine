export const TIKZ_BLOCK_RE = /\\begin\{(tikzpicture\*?|tikzcd\*?)\}[\s\S]*?\\end\{\1\}/g;
const FENCED_BLOCK_RE = /```([^\n`]*)\n?([\s\S]*?)```/g;
// One pattern for both extraction and scanning: group 1 is the document body.
const FULL_TIKZ_DOC_RE = /\\documentclass(?:\[[^\]]*\])?\{[^}]*\}[\s\S]*?\\begin\{document\}([\s\S]*?)\\end\{document\}/g;
const TIKZ_DRAW_RE = /\\(?:draw|fill|filldraw|fillbetween|node|path|shade|shadedraw|clip|foreach|matrix|pic)\b/;

/** Pull renderable TikZ snippets out of a code block or a full LaTeX document. */
export function extractTikzSnippets(raw) {
  const text = String(raw || '');
  const snippets = [];
  TIKZ_BLOCK_RE.lastIndex = 0;
  let match;
  while ((match = TIKZ_BLOCK_RE.exec(text)) !== null) snippets.push(match[0]);
  if (snippets.length) return snippets;
  // Models often wrap a drawing in a standalone document with a preamble.
  // The server only accepts the environment itself, so strip the wrapper and
  // give a bare drawing body the picture environment it needs.
  FULL_TIKZ_DOC_RE.lastIndex = 0;
  const doc = FULL_TIKZ_DOC_RE.exec(text);
  if (doc) {
    const body = String(doc[1] || '').trim();
    if (body && TIKZ_DRAW_RE.test(body)) {
      return [`\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}`];
    }
  }
  return [];
}

/**
 * Split a Scout reply into Markdown text and TikZ figures without breaking a
 * fenced code block. A fence that holds a TikZ picture is replaced as a whole,
 * so its wrapper and closing fence never leak into the Markdown renderer.
 */
export function splitScoutReply(raw) {
  const source = String(raw || '');
  const parts = [];
  let buffer = '';
  let cursor = 0;
  let sawTikz = false;
  const flush = () => {
    const value = buffer.trim();
    if (value) parts.push({ type: 'text', value });
    buffer = '';
  };
  const find = (regex, from) => {
    regex.lastIndex = from;
    return regex.exec(source);
  };

  while (cursor < source.length) {
    const fence = find(FENCED_BLOCK_RE, cursor);
    const doc = find(FULL_TIKZ_DOC_RE, cursor);
    const tikz = find(TIKZ_BLOCK_RE, cursor);
    const events = [
      fence ? { type: 'fence', match: fence } : null,
      doc ? { type: 'doc', match: doc } : null,
      tikz ? { type: 'tikz', match: tikz } : null,
    ].filter(Boolean);
    if (!events.length) {
      buffer += source.slice(cursor);
      break;
    }
    events.sort((a, b) => a.match.index - b.match.index);
    const event = events[0];
    if (event.type === 'tikz') {
      buffer += source.slice(cursor, event.match.index);
      flush();
      sawTikz = true;
      parts.push({ type: 'tikz', value: event.match[0] });
      cursor = event.match.index + event.match[0].length;
      continue;
    }
    const whole = event.match[0];
    const code = event.type === 'fence' ? event.match[2] : whole;
    const snippets = extractTikzSnippets(code);
    buffer += source.slice(cursor, event.match.index);
    if (snippets.length) {
      flush();
      sawTikz = true;
      for (const value of snippets) parts.push({ type: 'tikz', value, source: code.trim() });
    } else {
      // Not a diagram: keep an ordinary fence/document intact for Markdown.
      buffer += whole;
    }
    cursor = event.match.index + whole.length;
  }
  if (!sawTikz) return [{ type: 'text', value: source }];
  flush();
  return parts;
}
