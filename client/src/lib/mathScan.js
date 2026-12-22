// Shared dollar-math scanner for Scout/discussion Markdown and LaTeX previews.
//
// Currency is literal text, not a math delimiter. An inline `$...$` span must
// close on the same line, so an unclosed dollar never pairs across a newline
// or a blank line. Display delimiters (`$$...$$`, `\[...\]`, `\(...\)`) keep
// their existing cross-line behavior. Escaped `\$` stays literal text.

const CURRENCY_AMOUNT_RE = /^\$(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/;
const MATH_OPERATOR_RE = /[\\^_{}=+\-*/|<>]/;

function matchCurrency(source, index, lineLimit) {
  const rest = source.slice(index, lineLimit);
  const match = rest.match(CURRENCY_AMOUNT_RE);
  if (!match) return null;
  const amount = match[0];
  const endAmount = index + amount.length;
  const next = source[endAmount];
  // A letter or digit after the amount means this is not a currency token
  // (for example `$15th` or `$2x$`).
  if (next && /[A-Za-z0-9]/.test(next)) return null;
  // Operators immediately after digits are math (`$2+2$`, `$7\mid3+4$`).
  if (next && MATH_OPERATOR_RE.test(next)) return null;
  const amountBody = amount.slice(1);
  if (next === '$') {
    // Closed pure-number math spans (`$7$`, `$100$`, `$2023$`) stay math.
    // Two-digit amounts (`$15$`) and comma/decimal amounts (`$20,000$`) are
    // currency with a stray closing dollar, so consume that trailing dollar.
    const closedMath = !/[.,]/.test(amountBody) && (/^\d$/.test(amountBody) || /^\d{3,}$/.test(amountBody));
    if (closedMath) return null;
    return { end: endAmount + 1, textEnd: endAmount };
  }
  // If a later same-line `$` closes a math-like body (`$7 \mid 3+4$`), keep
  // it as math even though it begins with a digit.
  let close = -1;
  for (let i = endAmount; i < lineLimit; i += 1) {
    if (source[i] === '\\') {
      i += 1;
      continue;
    }
    if (source[i] === '$') {
      close = i;
      break;
    }
  }
  if (close > endAmount) {
    const afterAmount = source.slice(endAmount, close);
    if (MATH_OPERATOR_RE.test(afterAmount)) return null;
  }
  return { end: endAmount, textEnd: endAmount };
}

function findInlineSpan(source, index, lineLimit) {
  for (let j = index + 1; j < lineLimit; j += 1) {
    if (source[j] === '\\') {
      j += 1;
      continue;
    }
    if (source[j] !== '$') continue;
    const after = source[j + 1];
    if (after && /[A-Za-z0-9]/.test(after)) {
      // This dollar is the opening delimiter of the next math span, not a
      // valid close (for example `$7 \mid 3+4, we have $v_7(...)$` with a
      // missing close after 4). If prose follows a comma before the next
      // opening dollar, close the current span before that comma.
      const prefix = source.slice(index + 1, j);
      const prose = prefix.match(/^(.*?)[ \t]*,[ \t]*([A-Za-z][A-Za-z \t,.;:!?'-]*)$/);
      if (prose && prose[1].trim() && !MATH_OPERATOR_RE.test(prose[2])) {
        const body = prose[1].trimEnd();
        return { body, end: index + 1 + body.length };
      }
      return null;
    }
    const body = source.slice(index + 1, j);
    // A body made only of whitespace/table pipes is an orphan delimiter,
    // not math; rejecting it keeps table columns intact.
    if (!body.trim() || /^[\s|,;:]+$/.test(body)) return null;
    return { body, end: j + 1 };
  }
  return null;
}

function findDisplayClose(source, start, delimiter) {
  let i = start;
  while (i < source.length) {
    if (delimiter !== '$$' && source.startsWith(delimiter, i)) return i;
    if (source[i] === '\\') {
      i += 2;
      continue;
    }
    if (delimiter === '$$' && source[i] === '$' && source[i + 1] === '$') return i;
    i += 1;
  }
  return -1;
}

/**
 * Split a source string into text, inline/display math and (optionally)
 * mustache tokens. Every token carries its original `start`/`end` offsets.
 *
 * `value` is the math body for math tokens and the rendered literal text for
 * text tokens. Currency tokens drop one stray immediately-trailing `$`.
 */
export function scanMathTokens(source, { includeMustache = false } = {}) {
  const str = String(source ?? '');
  const tokens = [];
  let text = '';
  let textStart = 0;

  const flushText = (end) => {
    if (!text) return;
    tokens.push({
      type: 'text',
      value: text,
      start: textStart,
      end,
    });
    text = '';
  };

  let i = 0;
  while (i < str.length) {
    const ch = str[i];

    if (ch === '\\') {
      const next = str[i + 1];
      if (next === '$' || next === '[' || next === '(' || next === ']' || next === ')') {
        if (next === '[') {
          const close = findDisplayClose(str, i + 2, '\\]');
          if (close >= 0) {
            flushText(i);
            tokens.push({ type: 'display', value: str.slice(i + 2, close), start: i, end: close + 2 });
            i = close + 2;
            textStart = i;
            continue;
          }
        } else if (next === '(') {
          const close = findDisplayClose(str, i + 2, '\\)');
          if (close >= 0) {
            flushText(i);
            tokens.push({ type: 'inline', value: str.slice(i + 2, close), start: i, end: close + 2 });
            i = close + 2;
            textStart = i;
            continue;
          }
        } else if (next === '$') {
          if (!text) textStart = i;
          text += '\\$';
          i += 2;
          continue;
        }
        if (!text) textStart = i;
        text += ch + (next || '');
        i += 2;
        continue;
      }
      if (!text) textStart = i;
      text += ch;
      i += 1;
      if (next) {
        text += next;
        i += 1;
      }
      continue;
    }

    if (includeMustache && ch === '{' && str[i + 1] === '{') {
      const close = str.indexOf('}}', i + 2);
      if (close > i + 2) {
        flushText(i);
        tokens.push({ type: 'mustache', value: str.slice(i + 2, close), start: i, end: close + 2 });
        i = close + 2;
        textStart = i;
        continue;
      }
    }

    if (ch === '$') {
      if (str[i + 1] === '$') {
        const close = findDisplayClose(str, i + 2, '$$');
        if (close > i + 2) {
          flushText(i);
          tokens.push({ type: 'display', value: str.slice(i + 2, close), start: i, end: close + 2 });
          i = close + 2;
          textStart = i;
          continue;
        }
        if (!text) textStart = i;
        text += '$$';
        i += 2;
        continue;
      }

      const newline = str.indexOf('\n', i);
      const lineLimit = newline < 0 ? str.length : newline;
      const currency = matchCurrency(str, i, lineLimit);
      if (currency) {
        if (!text) textStart = i;
        text += str.slice(i, currency.textEnd);
        i = currency.end;
        if (currency.end !== currency.textEnd) {
          flushText(i);
          textStart = i;
        }
        continue;
      }

      const span = findInlineSpan(str, i, lineLimit);
      if (span) {
        flushText(i);
        tokens.push({ type: 'inline', value: span.body, start: i, end: span.end });
        i = span.end;
        textStart = i;
        continue;
      }
      if (!text) textStart = i;
      text += '$';
      i += 1;
      continue;
    }

    if (!text) textStart = i;
    text += ch;
    i += 1;
  }
  flushText(i);
  return tokens;
}

export default { scanMathTokens };
