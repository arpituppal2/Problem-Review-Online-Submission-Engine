/**
 * One-drop source import.
 *
 * CSV stays the spreadsheet path. This module adds the two file paths that
 * were missing:
 *
 *   .tex / .zip  — the author's own source, imported verbatim. A ZIP holds one
 *                  .tex file per problem; a single .tex may hold several
 *                  \begin{problem}…\end{problem} blocks. Nothing is
 *                  re-rendered or reformatted, so the bank keeps the exact
 *                  source the author wrote.
 *   .pdf         — never turned into fake LaTeX. The text is read with
 *                  pdftotext, problem IDs are resolved against the org's bank,
 *                  and unmatched IDs are reported. Bank first, always.
 *
 * Formula-injection checks do not apply to TeX: a statement may legitimately
 * begin with "-" or "+", and none of this text is opened in a spreadsheet.
 */

import { execFile } from 'node:child_process';
import { inflateRawSync } from 'node:zlib';

export const MAX_SOURCE_BYTES = 5 * 1024 * 1024;
export const MAX_ZIP_ENTRIES = 300;
export const MAX_TEX_FILES = 200;

export const SOURCE_IMPORT_SOURCES = new Set(['tex', 'zip']);

const fail = (statusCode, code, message) =>
  Object.assign(new Error(message), { statusCode, code });

const stripOuterBlankLines = (value) => String(value || '').trim();

/* Find a \\name{...} command while respecting nested braces. A plain regex
   stops at the first `}` and breaks values like \\answer{\\frac{1}{2}}. */
const findBraceCommand = (source, name) => {
  const text = String(source || '');
  const match = new RegExp(`\\\\${name}\\s*\\{`, 'g').exec(text);
  if (!match) return null;
  const open = match.index + match[0].length - 1;
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\') {
      if (i + 1 < text.length) i += 1;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return {
          start: match.index,
          end: i + 1,
          value: text.slice(open + 1, i),
        };
      }
    }
  }
  return null;
};

const commandValue = (source, name) => {
  const found = findBraceCommand(source, name);
  return found ? found.value.trim() : '';
};

const removeCommand = (source, name) => {
  let text = String(source || '');
  for (let guard = 0; guard < 100; guard += 1) {
    const found = findBraceCommand(text, name);
    if (!found) break;
    let end = found.end;
    while (end < text.length && /\s/.test(text[end])) end += 1;
    text = `${text.slice(0, found.start)}${text.slice(end)}`;
  }
  return text;
};

const parseTags = (value, fallback = 'Imported') => {
  const tags = String(value || '')
    .split(/[,;|]/)
    .map((tag) => tag.trim())
    .filter(Boolean)
    .slice(0, 12);
  return tags.length ? tags : [fallback];
};

const parseDifficulty = (value) => {
  if (value === undefined || value === null || String(value).trim() === '') return 5;
  const number = Number(value);
  if (!Number.isFinite(number)) return 5;
  return Math.min(10, Math.max(1, Math.round(number)));
};

const parseBlockOptions = (optionsRaw = '') => {
  const options = {};
  for (const part of String(optionsRaw).split(',')) {
    const [key, ...rest] = part.split('=');
    if (!key || !rest.length) continue;
    options[key.trim().toLowerCase()] = rest.join('=').trim();
  }
  return options;
};

/** One .tex file → one problem record, source preserved. */
export function parseTexProblem(source, { fileName = 'problem.tex', fallbackTopic = 'Imported' } = {}) {
  let latex = stripOuterBlankLines(source);
  if (!latex.trim()) {
    throw fail(400, 'EMPTY_TEX_FILE', `${fileName} is empty.`);
  }

  const answer = commandValue(latex, 'answer');
  const solution = commandValue(latex, 'solution');
  const topics = parseTags(
    commandValue(source, 'tags') || commandValue(source, 'topics'),
    fallbackTopic
  );
  const difficulty = parseDifficulty(
    commandValue(source, 'difficulty') || commandValue(source, 'quality')
  );
  const examType = commandValue(source, 'examtype') || 'Numerical Response';

  // Metadata is lifted out of the statement; everything else stays verbatim.
  for (const command of ['answer', 'solution', 'tags', 'topics', 'difficulty', 'quality', 'examtype']) {
    if (commandValue(latex, command)) latex = removeCommand(latex, command);
  }

  return {
    latex: stripOuterBlankLines(latex),
    answer,
    solution,
    topics,
    difficulty,
    examType,
    source: 'tex',
    sourceFile: fileName,
  };
}

/**
 * A single .tex may contain problem blocks (an authored source pack) or be one
 * problem. A full paper (\documentclass) with no blocks is rejected: its
 * \problem{ID} tokens refer to the bank and must be rebuilt as a paper, not
 * imported as a second copy of anything.
 */
export function splitTexProblems(source, { fileName = 'problems.tex', fallbackTopic = 'Imported' } = {}) {
  const text = String(source || '');
  const blocks = [];
  const regex = /\\begin\{problem\}(?:\[([^\]]*)\])?([\s\S]*?)\\end\{problem\}/g;
  let match;
  while ((match = regex.exec(text)) !== null) {
    const options = parseBlockOptions(match[1]);
    const body = match[2];
    const record = parseTexProblem(
      options.tags ? `\\tags{${options.tags}}\n${body}` : body,
      { fileName, fallbackTopic }
    );
    if (options.difficulty) record.difficulty = parseDifficulty(options.difficulty);
    if (options.answer) record.answer = options.answer;
    if (options.solution) record.solution = options.solution;
    blocks.push(record);
  }

  if (blocks.length) return blocks;

  if (/\\documentclass/.test(text)) {
    throw fail(
      400,
      'PAPER_NOT_PROBLEM_SOURCE',
      `${fileName} is a paper, not a problem source. Drop the compiled PDF to rebuild it from your bank, or a ZIP of one .tex file per problem.`
    );
  }

  return [parseTexProblem(text, { fileName, fallbackTopic })];
}

/** Minimal central-directory ZIP reader; no extraction to disk, no CRC writes. */
export function readZipEntries(buffer) {
  const data = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (data.length < 22) throw fail(400, 'ZIP_INVALID', 'That ZIP is empty or truncated.');

  let eocd = -1;
  for (let offset = data.length - 22; offset >= Math.max(0, data.length - 65557); offset -= 1) {
    if (data.readUInt32LE(offset) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) throw fail(400, 'ZIP_INVALID', 'That file is not a readable ZIP.');

  const count = data.readUInt16LE(eocd + 10);
  const directorySize = data.readUInt32LE(eocd + 12);
  const directoryOffset = data.readUInt32LE(eocd + 16);
  if (count > MAX_ZIP_ENTRIES) {
    throw fail(400, 'ZIP_TOO_MANY_FILES', `A ZIP may hold at most ${MAX_ZIP_ENTRIES} files.`);
  }
  if (directoryOffset + directorySize > data.length) {
    throw fail(400, 'ZIP_INVALID', 'That ZIP has a broken directory.');
  }

  const entries = [];
  let offset = directoryOffset;
  let totalBytes = 0;

  for (let index = 0; index < count; index += 1) {
    if (data.readUInt32LE(offset) !== 0x02014b50) {
      throw fail(400, 'ZIP_INVALID', 'That ZIP has a broken file entry.');
    }
    const flags = data.readUInt16LE(offset + 8);
    const method = data.readUInt16LE(offset + 10);
    const compressedSize = data.readUInt32LE(offset + 20);
    const uncompressedSize = data.readUInt32LE(offset + 24);
    const nameLength = data.readUInt16LE(offset + 28);
    const extraLength = data.readUInt16LE(offset + 30);
    const commentLength = data.readUInt16LE(offset + 32);
    const localOffset = data.readUInt32LE(offset + 42);
    const name = data.toString('utf8', offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + extraLength + commentLength;

    if (flags & 0x1) {
      throw fail(400, 'ZIP_ENCRYPTED', 'Password-protected ZIPs cannot be imported.');
    }
    if (name.endsWith('/')) continue;
    if (data.readUInt32LE(localOffset) !== 0x04034b50) {
      throw fail(400, 'ZIP_INVALID', 'That ZIP has a broken local header.');
    }
    const localNameLength = data.readUInt16LE(localOffset + 26);
    const localExtraLength = data.readUInt16LE(localOffset + 28);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    if (dataOffset + compressedSize > data.length) {
      throw fail(400, 'ZIP_INVALID', 'That ZIP is truncated.');
    }

    totalBytes += uncompressedSize;
    if (totalBytes > MAX_SOURCE_BYTES) {
      throw fail(400, 'ZIP_TOO_LARGE', 'The unpacked ZIP exceeds the 5MB limit.');
    }

    let content;
    if (method === 0) {
      content = data.subarray(dataOffset, dataOffset + compressedSize);
    } else if (method === 8) {
      content = inflateRawSync(data.subarray(dataOffset, dataOffset + compressedSize), {
        maxOutputLength: Math.max(1, Math.min(uncompressedSize, MAX_SOURCE_BYTES)),
      });
    } else {
      throw fail(400, 'ZIP_UNSUPPORTED', 'That ZIP uses an unsupported compression method.');
    }

    entries.push({ name, content });
  }

  return entries;
}

/** TeX problems inside a ZIP: one file per problem, or problem blocks. */
export function parseZipProblems(buffer) {
  const entries = readZipEntries(buffer).filter((entry) =>
    /\.(tex|txt)$/i.test(entry.name) && !/(^|\/)\./.test(entry.name)
  );
  if (!entries.length) {
    throw fail(400, 'ZIP_NO_TEX', 'That ZIP contains no .tex files.');
  }
  if (entries.length > MAX_TEX_FILES) {
    throw fail(400, 'ZIP_TOO_MANY_FILES', `A ZIP may hold at most ${MAX_TEX_FILES} TeX files.`);
  }

  const problems = [];
  for (const entry of entries) {
    problems.push(
      ...splitTexProblems(entry.content.toString('utf8'), {
        fileName: entry.name,
        fallbackTopic: 'Imported',
      })
    );
  }
  return problems;
}

/** Display IDs printed in a paper, in reading order, without duplicates. */
export function parseProblemIds(text) {
  const ids = [];
  const seen = new Set();
  const regex = /\b([A-Z]{1,4})-(\d{1,5})\b/g;
  let match;
  while ((match = regex.exec(String(text || ''))) !== null) {
    const id = `${match[1]}-${match[2]}`;
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/** pdftotext ships with poppler-utils in the server image (same as pdftoppm). */
export function extractPdfText(buffer, { bin = process.env.PDFTOTEXT_BIN || 'pdftotext' } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      bin,
      ['-layout', '-', '-'],
      { timeout: 20000, maxBuffer: 10 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout) => {
        if (!error) return resolve(stdout || '');
        if (error.code === 'ENOENT') {
          return reject(
            fail(
              503,
              'PDF_TEXT_UNAVAILABLE',
              'PDF reading is unavailable on this server (pdftotext missing). Upload the TeX sources instead.'
            )
          );
        }
        return reject(fail(422, 'PDF_UNREADABLE', 'That PDF could not be read.'));
      }
    );
    child.stdin.on('error', () => {});
    child.stdin.end(buffer);
  });
}
