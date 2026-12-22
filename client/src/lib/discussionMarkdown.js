import katex from 'katex';
import { getKatexMacros } from './katexMacros.js';
import { isInternalProblemLink } from './problemPreviewLinks.js';
import { scanMathTokens } from './mathScan.js';

const escapeHtml = (val = '') =>
  String(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const sanitizeUrl = (rawUrl = '') => {
  const url = String(rawUrl).trim();
  if (/^(https?:|\/|mailto:)/i.test(url)) {
    return escapeHtml(url);
  }
  return '#';
};

/**
 * Unified Markdown + KaTeX renderer for Discord-style Discussions.
 * Renders headings, lists, blockquotes, code blocks, bold, italics, links,
 * and math ($x$, $$display$$) consistently and safely.
 */
export function formatDiscussionMarkdown(raw, options = {}) {
  if (raw === null || raw === undefined) return '';
  const str = String(raw).trim();
  if (!str) return '';

  // 1. Extract fenced code blocks
  const codeBlocks = [];
  let text = str.replace(/```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const placeholder = `@@@CODEBLOCK_${codeBlocks.length}@@@`;
    codeBlocks.push({ lang: lang || '', code: (code || '').trim() });
    return placeholder;
  });

  // 2. Extract inline code
  const inlineCodes = [];
  text = text.replace(/`([^`\n]+)`/g, (_, code) => {
    const placeholder = `@@@INLINECODE_${inlineCodes.length}@@@`;
    inlineCodes.push(code);
    return placeholder;
  });

  // 3. Extract tables before global math tokenization so pipes inside math
  // spans cannot split columns or pair a closing $ with the next cell.
  const mathTokens = [];
  const tokenizeMath = (source) => {
    let output = '';
    for (const token of scanMathTokens(source)) {
      if (token.type === 'text') {
        output += token.value.replace(/\\\$/g, '$');
        continue;
      }
      const placeholder = `@@@MATHTOKEN_${mathTokens.length}@@@`;
      mathTokens.push({ isDisplay: token.type === 'display', body: token.value });
      output += placeholder;
    }
    return output;
  };

  const isTableRule = (line) => /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(String(line || ''));
  const isPipeRow = (line) => /\|/.test(String(line || '')) && String(line || '').trim() !== '';
  const TABLE_ESCAPED_PIPE = '\uE000';

  const protectMathBody = (body) =>
    String(body)
      .replace(/\\\|/g, TABLE_ESCAPED_PIPE)
      .replace(/(?<!\\)\|/g, '\\|');

  const protectMathPipes = (row) =>
    scanMathTokens(row)
      .map((token) => {
        if (token.type === 'text') return token.value;
        const body = protectMathBody(token.value);
        return token.type === 'display' ? `$$${body}$$` : `$${body}$`;
      })
      .join('');

  const splitTableRow = (row) => {
    let str = String(row).trim();
    if (str.startsWith('|')) str = str.slice(1);
    if (str.endsWith('|')) {
      let slashes = 0;
      for (let j = str.length - 2; j >= 0 && str[j] === '\\'; j -= 1) slashes += 1;
      if (slashes % 2 === 0) str = str.slice(0, -1);
    }
    const cells = [];
    let cell = '';
    for (let i = 0; i < str.length; i += 1) {
      const ch = str[i];
      if (ch === '\\' && i + 1 < str.length) {
        cell += ch + str[i + 1];
        i += 1;
        continue;
      }
      if (ch === '|') {
        cells.push(cell);
        cell = '';
        continue;
      }
      cell += ch;
    }
    cells.push(cell);
    return cells;
  };

  const renderTableCell = (raw) => {
    const restored = String(raw)
      .trim()
      .replace(/\\\|/g, '|')
      .replaceAll(TABLE_ESCAPED_PIPE, '\\|');
    return escapeHtml(tokenizeMath(restored));
  };

  const tableBlocks = [];
  const textLines = text.split('\n');
  const keptLines = [];
  for (let i = 0; i < textLines.length; i += 1) {
    const line = textLines[i];
    if (isPipeRow(line) && isTableRule(textLines[i + 1] || '')) {
      const cells = (row) => splitTableRow(protectMathPipes(row)).map(renderTableCell);
      const head = cells(line);
      let tableHtml = `<div class="v2-disc-table-wrap"><table class="v2-disc-table"><thead><tr>${head.map((cell) => `<th>${cell}</th>`).join('')}</tr></thead><tbody>`;
      i += 2;
      while (i < textLines.length && isPipeRow(textLines[i]) && !isTableRule(textLines[i])) {
        const bodyCells = cells(textLines[i]);
        tableHtml += `<tr>${bodyCells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`;
        i += 1;
      }
      tableHtml += '</tbody></table></div>';
      tableBlocks.push(tableHtml);
      keptLines.push(`@@@TABLEBLOCK_${tableBlocks.length - 1}@@@`);
      i -= 1;
      continue;
    }
    keptLines.push(line);
  }
  text = tokenizeMath(keptLines.join('\n'));

  // 4. Line-by-line block parsing (Headings, Blockquotes, Lists)
  const lines = text.split('\n');
  const processedLines = [];
  let inUl = false;
  let inOl = false;

  const closeLists = () => {
    if (inUl) {
      processedLines.push('</ul>');
      inUl = false;
    }
    if (inOl) {
      processedLines.push('</ol>');
      inOl = false;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Check list items
    const ulMatch = /^(\s*)[-*+]\s+(.*)$/.exec(line);
    const olMatch = /^(\s*)\d+\.\s+(.*)$/.exec(line);

    if (ulMatch) {
      if (inOl) {
        processedLines.push('</ol>');
        inOl = false;
      }
      if (!inUl) {
        processedLines.push('<ul class="v2-disc-list-ul">');
        inUl = true;
      }
      processedLines.push(`<li>${escapeHtml(ulMatch[2])}</li>`);
      continue;
    } else if (olMatch) {
      if (inUl) {
        processedLines.push('</ul>');
        inUl = false;
      }
      if (!inOl) {
        processedLines.push('<ol class="v2-disc-list-ol">');
        inOl = true;
      }
      processedLines.push(`<li>${escapeHtml(olMatch[2])}</li>`);
      continue;
    } else {
      closeLists();
    }

    // Headings
    if (/^###\s+(.*)$/.test(line)) {
      processedLines.push(`<h4 class="v2-disc-h4">${escapeHtml(line.slice(4).trim())}</h4>`);
    } else if (/^##\s+(.*)$/.test(line)) {
      processedLines.push(`<h3 class="v2-disc-h3">${escapeHtml(line.slice(3).trim())}</h3>`);
    } else if (/^#\s+(.*)$/.test(line)) {
      processedLines.push(`<h2 class="v2-disc-h2">${escapeHtml(line.slice(2).trim())}</h2>`);
    } else if (/^>\s?(.*)$/.test(line)) {
      processedLines.push(`<blockquote class="v2-disc-quote">${escapeHtml(line.replace(/^>\s?/, ''))}</blockquote>`);
    } else {
      processedLines.push(escapeHtml(line));
    }
  }
  closeLists();

  let html = processedLines.join('\n');
  html = html.replace(/@@@TABLEBLOCK_(\d+)@@@/g, (_, idx) => tableBlocks[Number(idx)] || '');

  // 5. Inline formatting (bold, italic, strikethrough, links)
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/(?<!\*)\*([^*]+?)\*(?!\*)/g, '<em>$1</em>');
  html = html.replace(/~~(.+?)~~/g, '<del>$1</del>');
  html = html.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
    const safe = sanitizeUrl(url);
    const internal = isInternalProblemLink(url) || /^\/(?!\/)/.test(String(url || '').trim());
    const target = internal ? '' : ' target="_blank" rel="noopener noreferrer"';
    return `<a href="${safe}"${target} class="v2-disc-link">${label}</a>`;
  });

  // Mentions formatting: @[Name] or @Name. Legacy #channel tokens stay plain
  // text because Threads has no channel rail or #channel-* target.
  html = html.replace(/@\[([^\]]+)\]/g, '<span class="v2-disc-mention">@$1</span>');
  html = html.replace(/(?<=^|[\s(])@([A-Za-z0-9_.-]+)/g, '<span class="v2-disc-mention">@$1</span>');

  // Convert double newlines to paragraph gaps, single newlines to br
  html = html.replace(/\n\n+/g, '<div class="v2-disc-p-gap"></div>');
  html = html.replace(/\n/g, '<br />');

  // Strip superfluous breaks inside and immediately adjacent to block-level elements
  html = html.replace(/(<ul[^>]*>)\s*<br \/>/gi, '$1');
  html = html.replace(/<br \/>\s*(<\/ul>)/gi, '$1');
  html = html.replace(/(<ol[^>]*>)\s*<br \/>/gi, '$1');
  html = html.replace(/<br \/>\s*(<\/ol>)/gi, '$1');
  html = html.replace(/(<li>[\s\S]*?)<br \/>\s*(<\/li>)/gi, '$1$2');
  // A newline between two list items is not a paragraph break; leaving a
  // <br /> there adds a full empty line between every bullet.
  html = html.replace(/<\/li>\s*<br \/>\s*<li>/gi, '</li><li>');
  html = html.replace(/(<(?:ul|ol)[^>]*>)\s*<br \/>/gi, '$1');
  html = html.replace(/<br \/>\s*(<\/(?:ul|ol)>)/gi, '$1');
  html = html.replace(/<br \/>\s*(<(?:h[2-4]|ul|ol|blockquote|div class="v2-disc-p-gap"))/g, '$1');
  html = html.replace(/(<\/(?:h[2-4]|ul|ol|blockquote|div)>\s*)<br \/>/g, '$1');

  // 6. Restore Math tokens with KaTeX
  const macros = getKatexMacros ? getKatexMacros() : {};
  html = html.replace(/@@@MATHTOKEN_(\d+)@@@/g, (_, idx) => {
    const token = mathTokens[Number(idx)];
    if (!token) return '';
    try {
      return katex.renderToString(token.body, {
        displayMode: token.isDisplay,
        throwOnError: false,
        trust: false,
        macros,
      });
    } catch {
      return escapeHtml(token.body);
    }
  });

  // 7. Restore inline code
  html = html.replace(/@@@INLINECODE_(\d+)@@@/g, (_, idx) => {
    const code = inlineCodes[Number(idx)];
    return `<code class="v2-disc-inline-code">${escapeHtml(code || '')}</code>`;
  });

  // 8. Restore code blocks
  html = html.replace(/@@@CODEBLOCK_(\d+)@@@/g, (_, idx) => {
    const block = codeBlocks[Number(idx)];
    const code = block?.code || '';
    const lang = String(block?.lang || '').toLowerCase();
    const looksLikeMathEnv = /^\\begin\{(?:cases|aligned|align\*?|equation\*?|gather\*?|split|array|matrix|pmatrix|bmatrix)\}/.test(code.trim())
      && !/\\begin\{tikzpicture\*?\}/.test(code);
    if (looksLikeMathEnv && (!lang || ['tex', 'latex', 'math'].includes(lang))) {
      try {
        return `<div class="v2-disc-math-block">${katex.renderToString(code, { displayMode: true, throwOnError: false, trust: false, macros: getKatexMacros ? getKatexMacros() : {} })}</div>`;
      } catch {
        /* fall through to a plain code block */
      }
    }
    const langAttr = options.includeCodeLanguage && lang ? ` data-lang="${escapeHtml(lang)}"` : '';
    return `<pre class="v2-disc-pre"${langAttr}><code class="v2-disc-code">${escapeHtml(code)}</code></pre>`;
  });

  return html;
}
