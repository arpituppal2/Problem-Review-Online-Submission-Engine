import crypto from 'node:crypto';

/**
 * Normalized statement fingerprint.
 *
 * Two problems are the same problem when their text is the same problem,
 * regardless of how the author typed it: runs of whitespace collapse, TeX
 * comments disappear, and math delimiters normalize to a single form. The hash
 * exists so "submit the same statement twice" fails loudly with the existing
 * problem's code instead of quietly adding a clone to the bank.
 */
export function canonicalStatement(source) {
  let text = String(source ?? '');
  // TeX comments: an unescaped % runs to end of line.
  text = text.replace(/(^|[^\\])%.*$/gm, '$1');
  // Math delimiters: $…$, \(…\), \[…\] all become $…$.
  text = text.replace(/\\\[([\s\S]*?)\\\]/g, (_, body) => `$${body.trim()}$`);
  text = text.replace(/\\\(([\s\S]*?)\\\)/g, (_, body) => `$${body.trim()}$`);
  // Spacing commands carry no meaning for identity.
  text = text.replace(/\\(?:left|right)\s*/g, '');
  text = text.replace(/\s+/g, ' ').trim();
  return text;
}

export function canonicalStatementHash(source) {
  const normalized = canonicalStatement(source);
  if (!normalized) return null;
  return crypto.createHash('sha256').update(normalized).digest('hex');
}
