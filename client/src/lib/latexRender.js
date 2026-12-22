import katex from 'katex';
import { getKatexMacros } from './katexMacros.js';
import { scanMathTokens } from './mathScan.js';

/**
 * Normalize mustache/EJS-style math bodies: `{{= 7*7 }}` → `7*7`.
 * Known env/config leaks return null so callers can keep them as text / Untitled.
 */
export function normalizeMustacheMathBody(raw) {
  let body = String(raw ?? '').trim();
  if (/^(process\.env|config)$/i.test(body)) return null;
  // EJS / lodash-template echo: {{= expr }}
  if (body.startsWith('=')) body = body.slice(1).trim();
  return body;
}

/**
 * Split content into text / inline / display math segments.
 * Delimiters: $$...$$, $...$, \[...\], \(...\), and {{...}} (mustache).
 */
export function parseSegments(content) {
  const raw = String(content ?? '');
  const segments = [];
  // Escaped dollars are text, not delimiters. A body may contain `\$`, so
  // an escaped dollar inside `$…$` cannot close the span early.
  // `\[...\]` and `\(...\)` are standard TeX delimiters, and inline math
  // never crosses a line break.
  const pushText = (value) => {
    if (!value) return;
    const last = segments[segments.length - 1];
    if (last?.type === 'text') last.value += value;
    else segments.push({ type: 'text', value });
  };
  for (const token of scanMathTokens(raw, { includeMustache: true })) {
    if (token.type === 'text') {
      pushText(token.value);
    } else if (token.type === 'display') {
      segments.push({ type: 'display', value: token.value });
    } else if (token.type === 'inline') {
      segments.push({ type: 'inline', value: token.value });
    } else if (token.type === 'mustache') {
      const body = normalizeMustacheMathBody(token.value);
      if (body === null) {
        // Keep leaked {{process.env}} / {{config}} as visible text so Inventory/
        // Cockpit placeholder masking can still replace the whole statement.
        segments.push({ type: 'text', value: raw.slice(token.start, token.end) });
      } else if (body) {
        segments.push({ type: 'inline', value: body });
      } else {
        segments.push({ type: 'text', value: raw.slice(token.start, token.end) });
      }
    }
  }
  return segments;
}

export function stripLatexComments(str) {
  if (!str) return '';
  return str
    .split('\n')
    .map((line) => {
      let commentIdx = -1;
      for (let i = 0; i < line.length; i++) {
        if (line[i] === '%') {
          let backslashes = 0;
          for (let j = i - 1; j >= 0 && line[j] === '\\'; j--) {
            backslashes++;
          }
          if (backslashes % 2 === 0) {
            commentIdx = i;
            break;
          }
        }
      }
      return commentIdx !== -1 ? line.slice(0, commentIdx) : line;
    })
    .join('\n');
}

const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/\n/g, '<br/>');

/**
 * Render ordinary chat prose safely. Percent signs are literal text here,
 * not LaTeX comments; only math segments go through KaTeX/LaTeX parsing.
 * Supports a small Markdown subset: bold, italic, inline code, and links.
 */
export function renderChatTextToHtml(text) {
  const escaped = escapeHtml(String(text ?? ''));
  return escaped
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
}

function formatTextMacros(escapedStr) {
  let res = escapedStr;
  res = res.replace(/\\section\*?\{([^}]*)\}/g, (_, title) => `<h2 class="latex-doc-section" style="font-size:1.35rem;font-weight:700;margin:1.25rem 0 0.5rem 0;color:var(--color-text);letter-spacing:-0.02em;">${title}</h2>`);
  res = res.replace(/\\subsection\*?\{([^}]*)\}/g, (_, title) => `<h3 class="latex-doc-subsection" style="font-size:1.15rem;font-weight:600;margin:1rem 0 0.4rem 0;color:var(--color-text);">${title}</h3>`);
  res = res.replace(/\\subsubsection\*?\{([^}]*)\}/g, (_, title) => `<h4 class="latex-doc-subsubsection" style="font-size:1rem;font-weight:600;margin:0.75rem 0 0.35rem 0;color:var(--color-text);">${title}</h4>`);
  res = res.replace(/\\textbf\{([^}]*)\}/g, (_, text) => `<strong class="latex-doc-bold" style="font-weight:600;color:var(--color-text);">${text}</strong>`);
  res = res.replace(/\\(?:textit|emph)\{([^}]*)\}/g, (_, text) => `<em class="latex-doc-italic">${text}</em>`);
  res = res.replace(/\\noindent\b\s*/g, '');
  res = res.replace(/\\vspace\{[^}]*\}\s*/g, '<div class="latex-doc-vspace" style="height:0.85em;"></div>');
  res = res.replace(/\\bigskip\b\s*/g, '<div class="latex-doc-vspace" style="height:1.2em;"></div>');
  res = res.replace(/\\medskip\b\s*/g, '<div class="latex-doc-vspace" style="height:0.75em;"></div>');
  res = res.replace(/\\smallskip\b\s*/g, '<div class="latex-doc-vspace" style="height:0.35em;"></div>');
  res = res.replace(/\\hline\b\s*/g, '<hr class="latex-doc-rule" style="margin:0.5em 0;border:none;border-top:1px solid var(--border-subtle, #334155);" />');
  res = res.replace(/\\%/g, '%');
  res = res.replace(/\\[$]/g, '$');
  res = res.replace(/<br\/>\s*(<h[2-4])/g, '$1');
  res = res.replace(/(<\/h[2-4]>)\s*<br\/>/g, '$1');
  return res;
}

const SAFE_IMAGE = /^(?:data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=_-]+|https?:\/\/[^\s"'<>]+)$/i;

function parseImageAlt(rawAlt) {
  if (!rawAlt) return { name: '', width: 60, align: 'center', position: 'below' };
  const parts = rawAlt.split('|').map((s) => s.trim());
  const name = parts[0] || '';
  let width = 60;
  let align = 'center';
  let position = 'below';

  for (let i = 1; i < parts.length; i++) {
    const part = parts[i];
    if (/^w(?:idth)?=(\d+)%?$/i.test(part)) {
      width = parseInt(part.match(/^w(?:idth)?=(\d+)%?$/i)[1], 10);
    } else if (/^(\d+)%$/.test(part)) {
      width = parseInt(part, 10);
    } else if (/^(left|center|right)$/i.test(part)) {
      align = part.toLowerCase();
    } else if (/^align=(left|center|right)$/i.test(part)) {
      align = part.match(/^align=(left|center|right)$/i)[1].toLowerCase();
    } else if (/^(above|below|top|bottom)$/i.test(part)) {
      position = part === 'top' || part === 'above' ? 'above' : 'below';
    } else if (/^pos(?:ition)?=(above|below|top|bottom)$/i.test(part)) {
      const val = part.match(/^pos(?:ition)?=(above|below|top|bottom)$/i)[1].toLowerCase();
      position = val === 'top' || val === 'above' ? 'above' : 'below';
    }
  }
  return { name, width, align, position };
}

/* `\\[2mm]` is a LaTeX line break with optional vertical spacing, not prose.
   The display renderer already separates block math and diagrams, so keeping
   the spacing argument only leaked source into the statement. Strip it from
   text fragments while leaving display math (`\\[...\\]`) untouched. */
const stripLineBreakSpacing = (value) =>
  String(value).replace(
    /[\\]{1,2}\[\s*[+-]?\d*\.?\d+\s*(?:mm|cm|pt|em|ex|in)\s*\]/g,
    ' '
  );

function renderTextSegment(value) {
  const text = stripLineBreakSpacing(value);
  const imgRegex = /!\[([^\]]*)\]\((data:image\/[^)\s]+|https?:\/\/[^)\s]+)\)/g;
  const parts = [];
  let last = 0;
  let m;
  while ((m = imgRegex.exec(text)) !== null) {
    if (!SAFE_IMAGE.test(m[2])) continue;
    const { name, width, align } = parseImageAlt(m[1]);
    const cleanAlt = escapeHtml(name || 'Problem image');
    const margin =
      align === 'left'
        ? '12px auto 12px 0'
        : align === 'right'
        ? '12px 0 12px auto'
        : '12px auto';
    parts.push(formatTextMacros(escapeHtml(text.slice(last, m.index))));
    parts.push(
      `<span class="latex-img-container" style="display:block;width:100%;text-align:${align};margin:8px 0;"><img src="${m[2]}" alt="${cleanAlt}" class="v2-photo-img" data-image-name="${cleanAlt}" data-image-width="${width}" data-image-align="${align}" style="width:${width}%;max-width:100%;max-height:480px;object-fit:contain;border-radius:6px;border:1px solid var(--line,#e6e6e9);margin:${margin};display:block;box-shadow:0 1px 3px rgba(0,0,0,0.06);" /></span>`
    );
    last = imgRegex.lastIndex;
  }
  parts.push(formatTextMacros(escapeHtml(text.slice(last))));
  return parts.join('');
}

/* ── Structured tokenizer ─────────────────────────────────────────────
   Understands the delimiters authors actually type: $…$, $$…$$, \(…\),
   \[…\], mustache math, and bare \begin{env}…\end{env} blocks. List
   environments become real HTML lists; math environments hand off to KaTeX.
   Nested same-name environments are not supported (non-greedy match). */
const MATH_ENV_NAMES = [
  'itemize', 'enumerate', 'description',
  'align\\*?', 'alignat\\*?', 'gather\\*?', 'multline\\*?', 'equation\\*?',
  'displaymath', 'cases', 'array', 'matrix', 'pmatrix', 'bmatrix', 'vmatrix', 'smallmatrix',
];
/* Drawing environments KaTeX cannot render (no TikZ engine in the browser).
   Matched separately so they render an honest placeholder instead of echoing
   40 lines of dead source — or worse, KaTeX red. They compile for real in the
   server-side Tectonic PDF export. */
const TIKZ_ENV_RE = 'tikzpicture\\*?|tikzcd\\*?|asy\\*?';
const tikzBlockRe = () => new RegExp(`\\\\begin\\{(${TIKZ_ENV_RE})\\}([\\s\\S]*?)\\\\end\\{\\1\\}`, '');

/** First drawing block in a field value, for round-trip editor pre-fill. */
export function extractFirstTikz(source) {
  const match = tikzBlockRe().exec(String(source || ''));
  if (!match) return null;
  return { env: match[1], body: match[2], block: match[0], index: match.index };
}

/** Extracts all drawing blocks in a field value. */
export function extractAllTikz(source) {
  const re = new RegExp(`\\\\begin\\{(${TIKZ_ENV_RE})\\}([\\s\\S]*?)\\\\end\\{\\1\\}`, 'g');
  const results = [];
  let m;
  const str = String(source || '');
  while ((m = re.exec(str)) !== null) {
    results.push({ env: m[1], body: m[2], block: m[0], index: m.index });
  }
  return results;
}

/** Finds the drawing block enclosing the given cursor index, or null if cursor is outside any block. */
export function findTikzAtCursor(source, cursorPos) {
  const all = extractAllTikz(source);
  if (!all.length) return null;
  if (typeof cursorPos !== 'number') return null;
  return all.find((t) => cursorPos >= t.index && cursorPos <= t.index + t.block.length) || null;
}

/**
 * Inserts a drawing block cleanly at the specified cursor index or appends it.
 * Preserves clean line breaks so diagrams render as distinct blocks.
 */
export function insertTikzAt(source, newBlock, insertIndex) {
  const str = String(source || '');
  const block = String(newBlock || '').trim();
  if (!block) return str;

  if (typeof insertIndex === 'number' && insertIndex >= 0 && insertIndex <= str.length) {
    const before = str.slice(0, insertIndex);
    const after = str.slice(insertIndex);
    const prefix = before.length > 0 && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
    const suffix = after.length > 0 && !after.startsWith('\n\n') ? (after.startsWith('\n') ? '\n' : '\n\n') : '';
    return `${before}${prefix}${block}${suffix}${after}`;
  }

  return str.trim() ? `${str.replace(/\s+$/, '')}\n\n${block}\n` : `${block}\n`;
}

/** Swap the first drawing block for new code (round-trip edit). */
export function replaceFirstTikz(source, block) {
  const found = extractFirstTikz(source);
  if (!found) return block;
  return String(source).slice(0, found.index) + block + String(source).slice(found.index + found.block.length);
}

/**
 * Replaces a specific drawing block in-place within source.
 * If oldBlock is not in source or not provided, safely inserts newBlock at insertIndex (or appends),
 * avoiding destructive replacement of other existing diagrams.
 */
export function replaceTikzBlock(source, oldBlock, newBlock, insertIndex) {
  const str = String(source || '');
  const cleanNew = String(newBlock || '').trim();
  if (oldBlock && str.includes(oldBlock)) {
    return str.replace(oldBlock, cleanNew);
  }
  return insertTikzAt(str, cleanNew, insertIndex);
}

/**
 * Removes a specific drawing block from LaTeX source, cleaning up excessive whitespace.
 */
export function deleteTikzBlock(source, blockToDelete) {
  const str = String(source || '');
  if (!blockToDelete || !str.includes(blockToDelete)) return str;
  return str.replace(blockToDelete, '').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Strips all drawing environments (tikzpicture, tikzcd, asy) and empty wrapper
 * blocks from LaTeX source, used on dense or text-only surfaces like Problem Inventory.
 */
export function stripTikz(text) {
  if (!text) return '';
  return String(text)
    .replace(/\\begin\{(?:tikzpicture\*?|tikzcd\*?|asy\*?)\}(?:\[[^\]]*\])?[\s\S]*?\\end\{(?:tikzpicture\*?|tikzcd\*?|asy\*?)\}/g, '')
    .replace(/\\begin\{center\*?\}\s*\\end\{center\*?\}/g, '')
    .trim();
}

const LIST_ENVS = new Set(['itemize', 'enumerate', 'description']);

/* Layout wrappers KaTeX can't typeset in the browser (floats, alignment
   scopes, grid tables). Without this they fell through tokenizing entirely
   and echoed as raw source mid-statement. center/figure/table are
   transparent wrappers, so their content still renders (recursively, so a
   tabular inside a center still placeholders); tabulars get an honest
   placeholder (they compile for real in the server-side PDF export). */
const LAYOUT_TABLE_ENVS = new Set(['tabular', 'tabular*', 'tabularx', 'tabularx*']);
const LAYOUT_ENV_RE =
  'center\\*?|figure\\*?|table\\*?|tabular\\*?|tabularx\\*?';

function tokenizeLatex(source) {
  const str = String(source ?? '');
  const tokens = [];
  const mathTokens = scanMathTokens(str, { includeMustache: true });
  const textRanges = mathTokens
    .filter((token) => token.type === 'text')
    .map((token) => ({
      start: token.start,
      end: token.end,
      raw: str.slice(token.start, token.end),
      value: token.value,
    }));
  const valueForRange = (start, end) => {
    let output = '';
    for (const range of textRanges) {
      if (range.end <= start || range.start >= end) continue;
      const from = Math.max(start, range.start);
      const to = Math.min(end, range.end);
      if (from === range.start && to === range.end) output += range.value;
      else if (range.raw === range.value) output += range.raw.slice(from - range.start, to - range.start);
      else output += range.value.slice(from - range.start, to - range.start);
    }
    return output;
  };

  const events = mathTokens
    .filter((token) => token.type !== 'text')
    .map((token) => ({ start: token.start, end: token.end, kind: 'math', token }));
  const addEnvMatches = (pattern, kind) => {
    const re = new RegExp(pattern, 'g');
    let match;
    while ((match = re.exec(str)) !== null) {
      if (!match[0]) {
        re.lastIndex += 1;
        continue;
      }
      events.push({
        start: match.index,
        end: match.index + match[0].length,
        kind,
        env: match[1],
        body: match[2],
      });
    }
  };
  addEnvMatches(String.raw`\\begin\{(${MATH_ENV_NAMES.join('|')})\}([\s\S]*?)\\end\{\1\}`, 'env');
  addEnvMatches(String.raw`\\begin\{(${TIKZ_ENV_RE})\}([\s\S]*?)\\end\{\1\}`, 'tikz');
  addEnvMatches(String.raw`\\begin\{(${LAYOUT_ENV_RE})\}([\s\S]*?)\\end\{\1\}`, 'layout');
  events.sort((left, right) =>
    left.start - right.start || right.end - left.end || (left.kind === 'math' ? 1 : -1)
  );

  let cursor = 0;
  for (const event of events) {
    if (event.start < cursor) continue;
    if (event.start > cursor) {
      const text = valueForRange(cursor, event.start);
      if (text) tokens.push({ type: 'text', value: text });
    }
    if (event.kind === 'env') {
      tokens.push({ type: 'env', env: event.env, body: event.body });
    } else if (event.kind === 'tikz') {
      tokens.push({ type: 'tikz', env: event.env, body: String(event.body || '').slice(0, 8000) });
    } else if (event.kind === 'layout') {
      tokens.push({ type: 'layout', env: event.env, body: event.body });
    } else if (event.token.type === 'display') {
      tokens.push({ type: 'display', value: event.token.value });
    } else if (event.token.type === 'inline') {
      tokens.push({ type: 'inline', value: event.token.value });
    } else if (event.token.type === 'mustache') {
      const body = normalizeMustacheMathBody(event.token.value);
      if (body === null) tokens.push({ type: 'text', value: str.slice(event.start, event.end) });
      else if (body) tokens.push({ type: 'inline', value: body });
      else tokens.push({ type: 'text', value: str.slice(event.start, event.end) });
    }
    cursor = event.end;
  }
  if (cursor < str.length) {
    const text = valueForRange(cursor, str.length);
    if (text) tokens.push({ type: 'text', value: text });
  }
  return tokens;
}

export function sanitizeLatexMathForPreview(input) {
  if (!input) return '';
  return String(input)
    .replace(/\\renewcommand\s*\{\s*\\arraystretch\s*\}\s*\{[^}]*\}/g, '')
    .replace(/\\setlength\s*\{\s*\\[a-zA-Z]+\s*\}\s*\{[^}]*\}/g, '')
    .replace(/\\def\\[a-zA-Z]+\s*\{[^}]*\}/g, '')
    .replace(/!\{\s*\\vline\s*\}/g, '|')
    .replace(/\\makebox(?:\s*\[[^\]]*\])?\s*\{([\s\S]*?)\}/g, '$1')
    .replace(/\\(?:sffamily|bfseries|itshape|rmfamily|ttfamily)\b\s*/g, '')
    .replace(/\\(?:Large|large|huge|Huge|small|footnotesize|scriptsize|tiny|normalsize)\b\s*/g, '')
    .replace(/\*\{(\d+)\}\{([^{}]+)\}/g, (_, count, spec) => spec.repeat(Math.min(50, Math.max(1, Number(count)))));
}

function sanitizeMathToken(val) {
  let res = sanitizeLatexMathForPreview(val);
  res = res.replace(/\\begin\{tabular\}(\{.*?\})/g, '\\begin{array}$1');
  res = res.replace(/\\end\{tabular\}/g, '\\end{array}');
  return res.trim();
}

const renderKatex = (value, display) => {
  const prepared = sanitizeMathToken(value);
  try {
    const html = katex.renderToString(prepared, {
      displayMode: !!display,
      throwOnError: false,
      trust: false,
      // Workspace macros (Settings → Tags & Macros) must reach every render,
      // inline fragments included, or a \RR in a solution previews as raw text.
      macros: getKatexMacros(),
    });
    if (html && !html.includes('katex-error')) {
      return html;
    }
    return display
      ? `<div class="latex-fallback-math" style="display:block;text-align:center;margin:0.5em 0;font-family:monospace;font-size:0.9em;color:inherit;">${escapeHtml(prepared)}</div>`
      : `<span class="latex-fallback-math" style="font-family:monospace;font-size:0.9em;color:inherit;">${escapeHtml(prepared)}</span>`;
  } catch {
    return renderTextSegment(String(value));
  }
};

function renderEnvToken(token, preview = false) {
  const { env, body } = token;
  if (LIST_ENVS.has(env)) return renderListEnv(env, body, preview);
  if (env === 'equation' || env === 'equation*') {
    const clean = String(body).replace(/\\label\{[^}]*\}/g, '');
    if (preview) {
      return renderKatex(clean.replace(/\\displaystyle\b/g, '').replace(/\\limits\b/g, '\\nolimits'), false);
    }
    return renderKatex(clean, true);
  }
  if (env === 'displaymath') {
    if (preview) {
      return renderKatex(String(body).replace(/\\displaystyle\b/g, '').replace(/\\limits\b/g, '\\nolimits'), false);
    }
    return renderKatex(String(body), true);
  }
  if (preview) {
    let inlineEnv = env;
    if (/^align\*?$/.test(env)) inlineEnv = 'aligned';
    else if (/^alignat\*?$/.test(env)) inlineEnv = 'alignedat';
    else if (/^(gather|multline)\*?$/.test(env)) inlineEnv = 'gathered';
    const clean = String(body).replace(/\\displaystyle\b/g, '').replace(/\\limits\b/g, '\\nolimits');
    return renderKatex(`\\begin{${inlineEnv}}${clean}\\end{${inlineEnv}}`, false);
  }
  return renderKatex(`\\begin{${env}}${body}\\end{${env}}`, true);
}

const TABLE_COLUMN_SPEC = /^[lcr|]+$/;

function readBracedGroup(source) {
  const text = String(source || '');
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    if (char === '\\') {
      i += 1;
      continue;
    }
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return { value: text.slice(start + 1, i), rest: text.slice(i + 1) };
    }
  }
  return null;
}

/* Simple tables are typeset in the browser by translating the tabular body
   into a KaTeX array. Column specs KaTeX cannot express (p/m/b/X and the
   like) keep the PDF-export note rather than risk a broken table. */
function renderTabularToken(env, body) {
  let rest = String(body || '').trim();
  if (/^tabular[x*]/.test(env)) {
    const width = readBracedGroup(rest);
    if (!width) return null;
    rest = width.rest.trim();
  }
  const columns = readBracedGroup(rest);
  if (!columns) return null;
  const spec = columns.value.replace(/\s+/g, '').replace(/!\{\s*\\vline\s*\}/g, '|');
  if (!spec || !TABLE_COLUMN_SPEC.test(spec)) return null;

  const normalized = columns.rest
    .replace(/\\toprule\b|\\midrule\b|\\bottomrule\b/g, '\\hline')
    .replace(/\\cline\s*\{[^}]*\}/g, '\\hline')
    .replace(/\\addlinespace\b/g, '');
  const segments = normalized
    .split(/\\\\/)
    .map((row) => row.trim())
    .filter(Boolean);
  if (!segments.length) return null;

  const rows = [];
  let pendingRule = '';
  for (const segment of segments) {
    if (segment === '\\hline') {
      pendingRule += '\\hline ';
      continue;
    }
    const cellSource = segment
      .replace(/\\multicolumn\s*\{\d+\}\s*\{[^}]*\}\s*\{([\s\S]*?)\}/g, '$1')
      .replace(/\\multirow\s*\{\d+\}\s*\{[^}]*\}\s*\{([\s\S]*?)\}/g, '$1');
    const cleanedCell = sanitizeLatexMathForPreview(cellSource);
    const row = `${pendingRule}${cleanedCell}`.trim();
    pendingRule = '';
    const cells = row.split(/(?<!\\)&/).map((cell) => cell.trim());
    if (cells.some(Boolean)) rows.push(cells.join(' & '));
  }
  if (pendingRule) rows.push(pendingRule.trim());
  if (!rows.length) return null;

  const html = renderKatex(`\\begin{array}{${spec}}${rows.join(' \\\\ ')}\\end{array}`, true);
  return html && !html.includes('katex-error') && !html.includes('latex-fallback-math') ? html : null;
}

function renderLayoutToken(token, preview = false) {
  const env = String(token?.env || '');
  const body = String(token?.body || '');
  if (LAYOUT_TABLE_ENVS.has(env)) {
    if (preview) {
      return '<span class="latex-inline-badge">[Table]</span>';
    }
    const table = renderTabularToken(env, body);
    if (table) return table;
    return (
      '<div class="latex-tikz" role="img" aria-label="Table — preview unavailable">' +
      '<span class="latex-tikz__label">Table</span>' +
      '<span class="latex-tikz__hint">Tables render in the compiled PDF export.</span>' +
      '</div>'
    );
  }
  // center/figure/table are transparent wrappers — render what's inside.
  // Recursion handles nesting (a tabular inside a center still placeholders).
  return renderLatexToHtml(body, { preview });
}

function renderTikzToken(token, preview = false) {
  const env = String(token?.env || '');
  const isAsy = env.startsWith('asy');
  const label = isAsy ? 'Asymptote diagram' : 'TikZ diagram';
  if (preview) {
    return `<span class="latex-inline-badge" role="img" aria-label="${label}">[Diagram]</span>`;
  }
  // Only TikZ rides the live-preview enhancer (server compiles it). Asymptote
  // has no engine on the server either, so it keeps a static placeholder.
  const source =
    !isAsy && token?.body
      ? ` data-tikz="${encodeURIComponent(`\\begin{${env}}${token.body}\\end{${env}}`)}"`
      : '';
  const hint = isAsy
    ? 'Asymptote isn’t supported yet — attach diagrams as images.'
    : 'Rendering diagram preview…';
  const loadingClass = !isAsy ? ' is-loading' : '';
  const spinner = !isAsy ? '<span class="latex-tikz__spinner" aria-hidden="true"></span>' : '';
  return (
    `<div class="latex-tikz${loadingClass}" role="img" aria-label="${label} — ${isAsy ? 'preview unavailable' : 'rendering preview'}"${source}>` +
    spinner +
    '<span class="latex-tikz__label">' +
    label +
    '</span>' +
    '<span class="latex-tikz__hint">' +
    hint +
    '</span>' +
    '</div>'
  );
}

function renderListEnv(env, body, preview = false) {
  const items = String(body).split(/\\item\b/).slice(1);
  const ordered = env === 'enumerate';
  if (!items.length) {
    if (preview) return '';
    return renderKatex(`\\begin{${env}}${body}\\end{${env}}`, true);
  }
  if (preview) {
    return items.map((raw, idx) => {
      let text = raw.trim();
      let label = '';
      const labelMatch = /^\[([^\]]*)\]\s*/.exec(text);
      if (labelMatch) {
        label = labelMatch[1];
        text = text.slice(labelMatch[0].length);
      }
      const prefix = label ? `${label} ` : ordered ? `(${idx + 1}) ` : '• ';
      return prefix + renderLatexToHtml(text, { preview: true });
    }).join(' ');
  }
  const tag = ordered ? 'ol' : 'ul';
  const listStyle = ordered
    ? 'list-style:decimal;margin:0 0 0.6em 1.4em;padding:0;'
    : 'list-style:disc;margin:0 0 0.6em 1.4em;padding:0;';
  const lis = items.map((raw) => {
    let text = raw.trim();
    let label = '';
    const labelMatch = /^\[([^\]]*)\]\s*/.exec(text);
    if (labelMatch) {
      label = labelMatch[1];
      text = text.slice(labelMatch[0].length);
    }
    const inner = tokenizeLatex(text)
      .map((tok) => {
        if (tok.type === 'text') return renderTextSegment(tok.value);
        if (tok.type === 'env') return renderEnvToken(tok);
        if (tok.type === 'layout') return renderLayoutToken(tok);
        return renderKatex(tok.value, tok.type === 'display');
      })
      .join('');
    return `<li style="margin:0.15em 0;">${label ? `<strong>${escapeHtml(label)}</strong> ` : ''}${inner}</li>`;
  }).join('');
  return `<${tag} style="${listStyle}">${lis}</${tag}>`;
}

/* Group tokens into visual blocks: blank lines split text, display math and
   environments stand alone, inline math stays inside its paragraph. */
function splitBlocksFromTokens(tokens) {
  const blocks = [];
  let current = [];
  const flush = () => {
    if (current.length) {
      blocks.push(current);
      current = [];
    }
  };
  tokens.forEach((tok) => {
    if (tok.type === 'text') {
      const parts = tok.value.split(/\n\s*\n/);
      parts.forEach((part, i) => {
        if (i > 0) flush();
        if (part.trim()) current.push({ type: 'text', value: part });
      });
      return;
    }
    if (tok.type === 'display' || tok.type === 'env' || tok.type === 'tikz' || tok.type === 'layout') {
      flush();
      blocks.push([tok]);
      return;
    }
    current.push(tok);
  });
  flush();
  return blocks;
}

/** Pure HTML renderer — used by KatexRenderer and Node gate checks. */
export function renderLatexToHtml(latex, { displayMode = false, preview = false } = {}) {
  if (latex === null || latex === undefined) return '';
  const str = typeof latex === 'string' ? latex : String(latex);
  if (!str.trim()) return '';

  const clean = sanitizeLatexMathForPreview(stripLatexComments(str));
  if (!clean.trim()) return '';

  if (displayMode && !preview) {
    try {
      return katex.renderToString(clean, {
        displayMode: true,
        throwOnError: false,
        macros: getKatexMacros(),
      });
    } catch {
      return escapeHtml(clean);
    }
  }

  if (preview) {
    const tokens = tokenizeLatex(clean);
    return tokens
      .map((tok) => {
        if (tok.type === 'text') return renderTextSegment(tok.value.replace(/\s+/g, ' '));
        if (tok.type === 'env') return renderEnvToken(tok, true);
        if (tok.type === 'layout') return renderLayoutToken(tok, true);
        if (tok.type === 'tikz') return renderTikzToken(tok, true);
        const val = String(tok.value || '')
          .replace(/\\displaystyle\b/g, '')
          .replace(/\\limits\b/g, '\\nolimits');
        return renderKatex(val, false);
      })
      .join('');
  }

  const blocks = splitBlocksFromTokens(tokenizeLatex(clean));
  return blocks.map((block, index) => {
    const isLast = index === blocks.length - 1;
    if (block.length === 1) {
      if (block[0].type === 'env') return renderEnvToken(block[0]);
      if (block[0].type === 'layout') return renderLayoutToken(block[0]);
      if (block[0].type === 'tikz') return renderTikzToken(block[0]);
      if (block[0].type === 'display') return renderKatex(block[0].value, true);
    }
    const inner = block
      .map((tok) => {
        if (tok.type === 'text') return renderTextSegment(tok.value);
        if (tok.type === 'env') return renderEnvToken(tok);
        if (tok.type === 'layout') return renderLayoutToken(tok);
        if (tok.type === 'tikz') return renderTikzToken(tok);
        return renderKatex(tok.value, tok.type === 'display');
      })
      .join('');
    return `<div class="latex-block" style="${isLast ? 'margin:0;' : 'margin:0 0 0.55em;'}">${inner}</div>`;
  }).join('');
}
