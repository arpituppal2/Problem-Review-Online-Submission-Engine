/*
  Answer equivalence.

  Comparing strings is the single most common source of false negatives in
  blind review and test-solves: `3/4` against `0.75`, `\sqrt{2}/2` against
  `1/\sqrt{2}`, `\pi/4` against `0.25\pi`. This module classifies two answers
  into one of four verdicts:

    exact    — identical after normalisation
    numeric  — equal as real numbers (rationals, decimals, π multiples, surds)
    set      — equal as unordered collections
    none     — genuinely different, or not comparable

  It is deliberately conservative: when a form cannot be interpreted with
  certainty it returns `none` rather than guessing. A reviewer must never be
  told that two different answers agree.

  The server keeps a mirror (server/src/lib/answerCheck.js) so a test-solve
  graded by the API reaches the same verdict as the UI.
*/

const SUPERSCRIPTS = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-' };

/** Strips presentation wrappers so `$\;\left(\frac{3}{4}\right)$` reads as `(\frac{3}{4})`. */
export function normalizeAnswer(raw) {
  return String(raw ?? '')
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]/g, (ch) => `^${SUPERSCRIPTS[ch]}`)
    .replace(/\$/g, '')
    .replace(/\\left|\\right|\\!|\\,|\\;|\\:|\\quad|\\qquad|\\displaystyle/g, '')
    .replace(/\\text\s*\{([^}]*)\}/g, '$1')
    .replace(/\s+/g, '')
    .replace(/[.]+$/, '')
    .replace(/^\+/, '')
    .toLowerCase();
}

const gcd = (a, b) => {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y) [x, y] = [y, x % y];
  return x || 1;
};

const rational = (n, d = 1) => {
  if (!Number.isFinite(n) || !Number.isFinite(d) || d === 0) return null;
  const sign = d < 0 ? -1 : 1;
  const g = gcd(n, d);
  return { type: 'rational', n: (sign * n) / g, d: Math.abs(d) / g };
};

const piMultiple = (coef) => (coef ? { type: 'pi', coef } : null);

/** `a`, `-3`, `0.75`, `3/4`, `\frac{3}{4}`, `\dfrac{-2}{5}` */
function parseRational(text) {
  let value = text;
  const frac = /^\\(?:d|t)?frac\{(-?\d+(?:\.\d+)?)\}\{(-?\d+(?:\.\d+)?)\}$/.exec(value);
  if (frac) {
    const n = Number(frac[1]);
    const d = Number(frac[2]);
    // Decimals inside a fraction are exact only when they terminate nicely.
    if (!Number.isInteger(n) || !Number.isInteger(d)) {
      return rational(Math.round(n * 1e6), Math.round(d * 1e6));
    }
    return rational(n, d);
  }
  const slash = /^(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)$/.exec(value);
  if (slash) {
    const n = Number(slash[1]);
    const d = Number(slash[2]);
    if (Number.isInteger(n) && Number.isInteger(d)) return rational(n, d);
    return rational(Math.round(n * 1e6), Math.round(d * 1e6));
  }
  if (/^-?\d+(?:\.\d+)?$/.test(value)) {
    return decimalToRational(Number(value));
  }
  return null;
}

/** One side of a surd expression: `a`, `\sqrt{r}`, `a\sqrt{r}`. */
function parseSurdTerm(text) {
  const value = String(text || '');
  if (!value) return null;
  const match = /^(-?)(\d*)(?:sqrt\((\d+)\))?$/.exec(value);
  if (!match) return null;
  const coefNum = (match[1] === '-' ? -1 : 1) * (match[2] ? Number(match[2]) : 1);
  const rad = match[3] ? Number(match[3]) : 1;
  if (!rad || rad <= 0) return null;
  return { coef: { n: coefNum, d: 1 }, rad };
}

/** Pulls perfect squares out of the radicand so 2\sqrt{8} === 4\sqrt{2}. */
function reduceSurd(coef, rad) {
  let outside = 1;
  let inside = rad;
  for (let k = 2; k * k <= inside; k += 1) {
    while (inside % (k * k) === 0) {
      inside /= k * k;
      outside *= k;
    }
  }
  const c = rational(coef.n * outside, coef.d);
  return c ? { type: 'surd', coef: c, rad: inside } : null;
}

/** `\sqrt{2}`, `3\sqrt{7}`, `\sqrt{2}/2`, `1/\sqrt{2}`, `\frac{\sqrt{3}}{2}`, `2\sqrt{2}/3` */
function parseSurd(text) {
  const body = text
    .replace(/^\\(?:d|t)?frac\{((?:[^{}]|\{[^{}]*\})*)\}\{((?:[^{}]|\{[^{}]*\})*)\}$/, (_, a, b) => `${a}/${b}`)
    .replace(/\\sqrt\{(\d+)\}/g, 'sqrt($1)')
    .replace(/\\sqrt(\d+)/g, 'sqrt($1)');
  if (!/sqrt\(/.test(body)) return null;
  const parts = body.split('/');
  if (parts.length > 2) return null;
  const num = parseSurdTerm(parts[0]);
  const den = parts[1] ? parseSurdTerm(parts[1]) : { coef: { n: 1, d: 1 }, rad: 1 };
  if (!num || !den) return null;
  // Rationalise: (a√r)/(b√s) = a√(rs)/(b·s).
  return reduceSurd({ n: num.coef.n, d: den.coef.n * den.rad }, num.rad * den.rad);
}

/** `\pi`, `2\pi`, `\pi/4`, `0.25\pi`, `\frac{\pi}{3}` */
function parsePi(text) {
  const body = text
    .replace(/^\\(?:d|t)?frac\{((?:[^{}]|\{[^{}]*\})*)\}\{((?:[^{}]|\{[^{}]*\})*)\}$/, (_, a, b) => `${a}/${b}`)
    .replace(/\\pi/g, 'pi');
  const match = /^(-?\d*\.?\d*)?pi(?:\/(\d*\.?\d+))?$/.exec(body);
  if (!match) return null;
  const coefRaw = match[1] ?? '';
  const numerator = coefRaw === '' ? 1 : coefRaw === '-' || coefRaw === '-.' ? -1 : Number(coefRaw);
  const denominator = match[2] ? Number(match[2]) : 1;
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) return null;
  return piMultiple(decimalToRational(numerator / denominator));
}

/** Exact rational for a terminating decimal, e.g. 0.25 → 1/4. */
function decimalToRational(value) {
  if (!Number.isFinite(value)) return null;
  if (Number.isInteger(value)) return rational(value, 1);
  const text = String(value);
  if (text.includes('e') || text.includes('E')) {
    return rational(Math.round(value * 1e9), 1e9);
  }
  const decimals = (text.split('.')[1] || '').length;
  return rational(Math.round(value * 10 ** decimals), 10 ** decimals);
}

export function parseAnswer(raw) {
  const text = normalizeAnswer(raw);
  if (!text) return null;

  const setText = text.replace(/^\\\{/, '{').replace(/\\\}$/, '}');
  if (setText.startsWith('{') && setText.endsWith('}')) {
    const items = setText
      .slice(1, -1)
      .split(/[,;]/)
      .map((part) => parseAnswer(part))
      .filter(Boolean);
    if (items.length && items.length === setText.slice(1, -1).split(/[,;]/).length) {
      return { type: 'set', items };
    }
    return null;
  }

  return (
    parseRational(text) ||
    parsePi(text) ||
    parseSurd(text) ||
    (/^[a-z]$/.test(text) ? { type: 'symbol', value: text } : null)
  );
}

const eqRational = (a, b) => a.n * b.d === b.n * a.d;

function sameValue(a, b) {
  if (!a || !b || a.type !== b.type) return false;
  if (a.type === 'rational') return eqRational(a, b);
  if (a.type === 'pi') return eqRational(a.coef, b.coef);
  if (a.type === 'surd') return a.rad === b.rad && eqRational(a.coef, b.coef);
  if (a.type === 'symbol') return a.value === b.value;
  if (a.type === 'set') {
    if (a.items.length !== b.items.length) return false;
    const used = new Array(b.items.length).fill(false);
    return a.items.every((item) => {
      const at = b.items.findIndex((other, index) => !used[index] && sameValue(item, other));
      if (at === -1) return false;
      used[at] = true;
      return true;
    });
  }
  return false;
}

function describe(parsed) {
  if (!parsed) return 'unreadable';
  if (parsed.type === 'rational') return parsed.d === 1 ? `${parsed.n}` : `${parsed.n}/${parsed.d}`;
  if (parsed.type === 'pi') return `${parsed.coef.n}/${parsed.coef.d}·π`;
  if (parsed.type === 'surd') return `${parsed.coef.n}/${parsed.coef.d}·√${parsed.rad}`;
  if (parsed.type === 'set') return `{${parsed.items.map(describe).join(', ')}}`;
  return parsed.value;
}

/**
 * @returns {{ verdict: 'exact'|'numeric'|'set'|'none', equivalent: boolean, expected: string, actual: string, note: string }}
 */
export function compareAnswers(expected, actual) {
  const expectedText = String(expected ?? '').trim();
  const actualText = String(actual ?? '').trim();
  const expectedNorm = normalizeAnswer(expectedText);
  const actualNorm = normalizeAnswer(actualText);

  if (!expectedNorm || !actualNorm) {
    return {
      verdict: 'none',
      equivalent: false,
      expected: expectedNorm,
      actual: actualNorm,
      note: 'One side is empty.',
    };
  }

  if (expectedNorm === actualNorm) {
    return { verdict: 'exact', equivalent: true, expected: expectedNorm, actual: actualNorm, note: 'Identical form.' };
  }

  const left = parseAnswer(expectedText);
  const right = parseAnswer(actualText);

  if (left?.type === 'set' && right?.type === 'set' && sameValue(left, right)) {
    return {
      verdict: 'set',
      equivalent: true,
      expected: expectedNorm,
      actual: actualNorm,
      note: 'Same elements, different order.',
    };
  }

  if (sameValue(left, right)) {
    return {
      verdict: 'numeric',
      equivalent: true,
      expected: describe(left),
      actual: describe(right),
      note: `Mathematically equivalent (${describe(left)} = ${describe(right)}).`,
    };
  }

  if (left && right) {
    return {
      verdict: 'none',
      equivalent: false,
      expected: describe(left),
      actual: describe(right),
      note: `${describe(left)} ≠ ${describe(right)}.`,
    };
  }

  return {
    verdict: 'none',
    equivalent: false,
    expected: expectedNorm,
    actual: actualNorm,
    note: 'Different forms; at least one could not be interpreted.',
  };
}

/** Compact boolean used by grading paths that only need a verdict. */
export const answersEquivalent = (expected, actual) => compareAnswers(expected, actual).equivalent;

/** Human badge for a review attempt: null when simply wrong. */
export function equivalenceBadge(result) {
  if (!result?.equivalent) return null;
  if (result.verdict === 'exact') return 'Exact match';
  if (result.verdict === 'set') return 'Same set';
  return 'Mathematically equivalent';
}
