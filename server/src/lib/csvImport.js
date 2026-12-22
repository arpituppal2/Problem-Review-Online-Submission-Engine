/*
 * T6 — CSV import (COMPOSE/GitLab best-effort). Dependency-free RFC-4180-ish
 * parser plus a problem-bank row normalizer. Formula-injection cells (leading
 * = + - @ or tab/CR) are rejected per row — never executed downstream.
 */

export const MAX_CSV_BYTES = 5 * 1024 * 1024; // 5MB
export const MAX_CSV_ROWS = 5000;

const FORMULA_PREFIX = /^[=+\-@\t\r]/;
const NUMERIC_NEGATIVE = /^-\d+(?:\.\d+)?$/;

export const isFormulaInjection = (value, { allowNumericNegative = false } = {}) => {
  const text = String(value);
  if (allowNumericNegative && NUMERIC_NEGATIVE.test(text.trim())) return false;
  return FORMULA_PREFIX.test(text);
};

/* Parse CSV text into an array of row objects keyed by header. Handles quoted
   fields, embedded commas/newlines, and CRLF line endings. */
export const parseCsv = (text) => {
  if (typeof text !== 'string') return { headers: [], rows: [] };
  const rows = [];
  let field = '';
  let record = [];
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      record.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      record.push(field);
      if (record.some((cell) => cell.trim() !== '')) rows.push(record);
      record = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field !== '' || record.length) {
    record.push(field);
    if (record.some((cell) => cell.trim() !== '')) rows.push(record);
  }

  if (rows.length === 0) return { headers: [], rows: [] };
  const headers = rows[0].map((h) => normalizeHeader(h));
  const data = rows.slice(1).map((row) => {
    const obj = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = row[idx] !== undefined ? row[idx] : '';
    });
    return obj;
  });
  return { headers, rows: data };
};

const normalizeHeader = (h) =>
  String(h || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

const pick = (row, keys) => {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== '') return row[key];
  }
  return '';
};

export const IMPORT_STAGES = ['Idea', 'Needs Review', 'Endorsed', 'Resolved', 'Hall of Fame'];
const VALID_STAGES = new Set(IMPORT_STAGES);

export const normalizeImportStage = (value, { fallback = 'Idea' } = {}) => {
  const v = String(value || '').trim();
  if (!v) return fallback;
  const mapped = {
    idea: 'Idea',
    needs_review: 'Needs Review',
    'needs review': 'Needs Review',
    endorsed: 'Endorsed',
    resolved: 'Resolved',
    hall_of_fame: 'Hall of Fame',
    'hall of fame': 'Hall of Fame',
  };
  const lower = v.toLowerCase();
  const next = mapped[lower] || (VALID_STAGES.has(v) ? v : null);
  return next || fallback;
};

export const isValidImportStage = (value) => VALID_STAGES.has(String(value || '').trim());

const normalizeStage = (value) => normalizeImportStage(value);

const normalizeDifficulty = (value) => {
  const v = String(value || '')
    .trim()
    .toLowerCase();
  if (!v) return '5';
  const named = { easy: '2', medium: '5', hard: '8', 'very hard': '9' };
  if (named[v]) return named[v];
  const n = Number.parseInt(v, 10);
  if (Number.isFinite(n)) return String(Math.min(10, Math.max(1, n)));
  return '5';
};

const splitList = (value) =>
  String(value || '')
    .split(/[,;|]/)
    .map((s) => s.trim())
    .filter(Boolean);

/* Normalize one CSV row into a problem payload plus per-row errors. */
export const normalizeProblemRow = (row) => {
  const errors = [];
  const latex = String(
    pick(row, [
      'content',
      'problem',
      'latex',
      'question',
      'statement',
      'prompt',
      'text',
      'problem_statement',
      'body',
      'question_text',
      'item',
    ]) || ''
  ).trim();
  if (!latex) errors.push('Missing problem content.');

  const topics = splitList(
    pick(row, [
      'topics',
      'tags',
      'topic',
      'tag',
      'subject',
      'category',
      'categories',
      'domain',
      'area',
      'topic_tags',
      'genre',
    ])
  );
  if (topics.length === 0) errors.push('Missing topics/tags.');

  const answer = String(
    pick(row, [
      'answer',
      'response',
      'key',
      'answer_key',
      'expected_answer',
      'correct_answer',
      'ans',
      'solution_answer',
      'expected',
    ]) || ''
  ).trim();
  const solution = String(
    pick(row, [
      'solution',
      'explanation',
      'proof',
      'derivation',
      'solution_breakdown',
      'sol',
      'breakdown',
      'writeup',
      'steps',
    ]) || ''
  ).trim();
  const notes = String(
    pick(row, [
      'notes',
      'note',
      'author_notes',
      'private_notes',
      'comments',
      'comment',
      'hint',
      'hints',
      'source',
      'author_note',
      'remark',
    ]) || ''
  ).trim();
  const displayId =
    String(
      pick(row, [
        'id',
        'displayid',
        'display_id',
        'number',
        'num',
        'problem_id',
        'item_id',
      ]) || ''
    )
      .trim()
      .slice(0, 128) || null;

  // Formula-injection defense across all cell values that will be persisted.
  // Numeric negative answers (for example -5) are real math answers, not
  // formulas, and are allowed.
  for (const [label, value] of Object.entries({ content: latex, answer, solution, notes })) {
    if (value && isFormulaInjection(value, { allowNumericNegative: label === 'answer' })) {
      errors.push(`"${label}" starts with a formula character (= + - @) and was rejected.`);
    }
  }

  const difficulty = normalizeDifficulty(
    pick(row, [
      'difficulty',
      'quality',
      'diff',
      'effort',
      'rating',
      'level',
      'difficulty_rating',
      'difficulty_level',
    ])
  );

  const payload = {
    latex,
    topics,
    difficulty,
    quality: difficulty,
    answer,
    solution,
    notes,
    sourceNotes: '',
    examType: String(
      pick(row, [
        'examtype',
        'exam_type',
        'type',
        'format',
        'round_type',
        'item_type',
        'question_type',
      ]) || 'Numerical Response'
    ).trim(),
    stage: normalizeStage(pick(row, ['stage', 'status', 'state', 'workflow_state'])),
    displayId,
  };

  return { row, payload, errors, valid: errors.length === 0 };
};

/* Normalize a whole CSV into a per-row report (no persistence). */
export const buildImportReport = (text) => {
  if (typeof text !== 'string' || text.length === 0) {
    return { rows: [], validCount: 0, errorCount: 0, truncated: false, reason: 'empty' };
  }
  if (text.length > MAX_CSV_BYTES) {
    return { rows: [], validCount: 0, errorCount: 0, truncated: true, reason: 'too_large' };
  }
  const { rows } = parseCsv(text);
  if (rows.length > MAX_CSV_ROWS) {
    return { rows: [], validCount: 0, errorCount: 0, truncated: true, reason: 'too_many_rows' };
  }
  const normalized = rows.map((row, index) => ({ index: index + 2, ...normalizeProblemRow(row) }));
  return {
    rows: normalized,
    validCount: normalized.filter((r) => r.valid).length,
    errorCount: normalized.filter((r) => !r.valid).length,
    truncated: false,
    reason: null,
  };
};
