// Compiler output -> structured diagnostics.
//
// The preview pane and the editor gutter need the same shape: which line of the
// author's document, what the compiler said, and whether it could still build a
// document at all. Tectonic prints the offending position as `l.19` (older lanes
// prefix `Line 19:`); a fatal error additionally carries `!` and, when the engine
// gave up for good, one of the phrases in FATAL_TEX_ERROR_RE.

const ERROR_LINE_RE = /^\s*!\s*(.+)$/;
const POSITION_RE = /^\s*l\.(\d+)\b(.*)$/;
const LEGACY_POSITION_RE = /\bLine\s+(\d+):\s*(.*)$/;
const WARNING_RE = /^(?:LaTeX|Package|Class)\s+Warning:\s*(.+)$/;
const WARNING_INPUT_RE = /\s*on input line (\d+)/i;

/* Errors after which no document can be produced. The compile is stopped as
   soon as one of these appears instead of waiting out the ceiling. */
export const FATAL_TEX_ERROR_RE =
  /!\s*(?:Emergency stop|Fatal error|I can't find file|LaTeX Error: File\b[^\n]*not found|Package \S+ Error: File\b[^\n]*not found)/i;

export const hasFatalTexError = (stderr) => FATAL_TEX_ERROR_RE.test(String(stderr || ''));

const clean = (value) =>
  String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.$/, '');

/**
 * @param {string} stderr raw compiler output
 * @param {{ lineOffset?: number, limit?: number }} options lineOffset is the
 *   number of preamble lines the server injected before the author's source, so
 *   every reported position can be shifted back onto the author's own document.
 * @returns {{ line: number, message: string, severity: 'error' | 'warning' }[]}
 */
export function parseTexDiagnostics(stderr, { lineOffset = 0, limit = 8 } = {}) {
  const rows = String(stderr || '').split('\n');
  const out = [];
  const seen = new Set();
  const consumed = new Set();

  const push = (line, message, severity) => {
    const number = Number(line) - lineOffset;
    if (!Number.isInteger(number) || number < 1) return;
    const label = clean(message) || (severity === 'warning' ? 'LaTeX warning' : 'LaTeX error');
    const key = `${number}:${label}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ line: number, message: label, severity });
  };

  rows.forEach((row, index) => {
    if (consumed.has(index)) return;

    const error = row.match(ERROR_LINE_RE);
    if (error) {
      // The position follows the message: `! Undefined control sequence.` then
      // `l.19 ...`. A message with no position is listed without a line rather
      // than guessed at.
      let position = null;
      for (let ahead = index + 1; ahead < Math.min(rows.length, index + 5); ahead += 1) {
        const match = rows[ahead].match(POSITION_RE) || rows[ahead].match(LEGACY_POSITION_RE);
        if (match) {
          position = match[1];
          consumed.add(ahead);
          break;
        }
      }
      push(position, error[1], 'error');
      return;
    }

    const position = row.match(POSITION_RE) || row.match(LEGACY_POSITION_RE);
    if (position) {
      push(position[1], position[2] || rows[index + 1], 'error');
      return;
    }

    const warning = row.match(WARNING_RE);
    if (warning) {
      const near = [row, rows[index + 1] || '', rows[index + 2] || ''].join(' ');
      const input = near.match(WARNING_INPUT_RE);
      push(input?.[1], warning[1].replace(WARNING_INPUT_RE, ''), 'warning');
    }
  });

  return out.slice(0, limit);
}
