// Contest archive parsers for official problem and solution sets.
//
// The fetcher stores provenance in sourceUrl and never invents a contest,
// statement, answer or solution. Parsers accept plain text, HTML, LaTeX and
// PDF text (via the existing pdftotext helper) and pair numbered problems with
// numbered solutions.

import { extractPdfText } from './sourceImport.js';

const cleanText = (value) =>
  String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\f/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
};

export function decodeHtmlEntities(value) {
  return String(value ?? '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, code) => {
    const lower = String(code).toLowerCase();
    if (lower.startsWith('#x')) {
      const parsed = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(parsed) ? String.fromCodePoint(parsed) : match;
    }
    if (lower.startsWith('#')) {
      const parsed = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(parsed) ? String.fromCodePoint(parsed) : match;
    }
    return NAMED_ENTITIES[lower] ?? match;
  });
}

/** Convert an HTML page into readable text while keeping block boundaries. */
export function htmlToText(html) {
  const withoutNoise = String(html ?? '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  const withBreaks = withoutNoise
    .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)\b[^>]*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return cleanText(decodeHtmlEntities(withBreaks).replace(/[ \t]+/g, ' '));
}

const PROBLEM_HEADING_RE =
  /^\s*(?:problem|question|p|q)\s*#?\s*(\d+)\s*(?:[.:)\-–—]\s*)?(.*)$/i;
const SOLUTION_HEADING_RE =
  /^\s*(?:official\s+)?(?:solution|sol\.?)\s*#?\s*(\d+)?\s*(?:[.:)\-–—]\s*)?(.*)$/i;
const ANSWER_HEADING_RE =
  /^\s*(?:final\s+)?answer\s*#?\s*(\d+)\s*[:.]\s*(.*)$/i;
const ANSWER_LINE_RE = /^\s*(?:final\s+)?answer\s*[:.]\s*(.*)$/i;
const NUMBERED_LINE_RE = /^\s*(\d+)\s*[.)]\s+(.*)$/;

const extractAnswerFromSolution = (solution) => {
  const matches = [...String(solution || '').matchAll(/(?:^|\n)\s*(?:final\s+)?answer\s*[:.]\s*([^\n]+)/gi)];
  return matches.length ? matches[matches.length - 1][1].trim() : '';
};

/**
 * Parse plain text or extracted PDF text into numbered problem records.
 * `defaultSection` lets a separate solution file treat numbered lines as
 * solutions instead of statements.
 */
export function parseContestText(text, { defaultSection = 'statement' } = {}) {
  const lines = cleanText(text).split('\n');
  const records = new Map();
  const numberedSection = defaultSection === 'solution' ? 'solution' : 'statement';
  let currentSlot = null;
  let section = null;

  const ensure = (slot) => {
    if (!records.has(slot)) {
      records.set(slot, { slot, statement: [], solution: [], answer: [] });
    }
    return records.get(slot);
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (currentSlot != null && section) ensure(currentSlot)[section].push('');
      continue;
    }

    const answerHeading = trimmed.match(ANSWER_HEADING_RE);
    if (answerHeading) {
      const slot = Number(answerHeading[1]) || currentSlot;
      if (slot != null) {
        currentSlot = slot;
        ensure(slot).answer.push(answerHeading[2] || '');
        section = 'solution';
        continue;
      }
    }

    const problemHeading = trimmed.match(PROBLEM_HEADING_RE);
    if (problemHeading) {
      currentSlot = Number(problemHeading[1]);
      section = 'statement';
      ensure(currentSlot).statement.push(problemHeading[2] || '');
      continue;
    }

    const solutionHeading = trimmed.match(SOLUTION_HEADING_RE);
    if (solutionHeading) {
      const slot = solutionHeading[1] ? Number(solutionHeading[1]) : currentSlot;
      if (slot != null) {
        currentSlot = slot;
        section = 'solution';
        ensure(slot).solution.push(solutionHeading[2] || '');
        continue;
      }
    }

    const answerLine = trimmed.match(ANSWER_LINE_RE);
    if (answerLine && currentSlot != null) {
      ensure(currentSlot).answer.push(answerLine[1] || '');
      section = 'solution';
      continue;
    }

    const numbered = trimmed.match(NUMBERED_LINE_RE);
    if (currentSlot == null) {
      if (numbered) {
        currentSlot = Number(numbered[1]);
        section = numberedSection;
        ensure(currentSlot)[section].push(numbered[2] || '');
        continue;
      }
      // Preamble text before the first problem is ignored.
      continue;
    }

    // In a combined numbered set, the next problem starts after a solution or
    // answer block. Separate solution files keep their numbered steps inside
    // the current solution because defaultSection is "solution".
    if (
      numbered &&
      defaultSection === 'statement' &&
      Number(numbered[1]) === currentSlot + 1
    ) {
      currentSlot = Number(numbered[1]);
      section = 'statement';
      ensure(currentSlot).statement.push(numbered[2] || '');
      continue;
    }

    if (section) ensure(currentSlot)[section].push(line);
  }

  return [...records.values()]
    .sort((a, b) => a.slot - b.slot)
    .map((record) => {
      const statement = cleanText(record.statement.join('\n'));
      const solution = cleanText(record.solution.join('\n'));
      const answer = cleanText(record.answer.join('\n')) || extractAnswerFromSolution(solution);
      return {
        slot: record.slot,
        statement,
        solution: solution || null,
        answer: answer || null,
      };
    })
    .filter((record) => record.statement || record.solution);
}

export function parseContestHtml(html, options = {}) {
  // Preserve ordered-list numbering before tags are stripped: many official
  // pages publish problems as <ol><li>...</li></ol> without "Problem N" text.
  const withOrderedLists = String(html ?? '').replace(/<ol\b[^>]*>([\s\S]*?)<\/ol>/gi, (_match, inner) => {
    let number = 0;
    return inner.replace(/<li\b[^>]*>/gi, () => `\n${++number}. `);
  });
  return parseContestText(htmlToText(withOrderedLists), options);
}

/** Parse LaTeX problem/solution environments or section headings. */
export function parseContestLatex(tex, options = {}) {
  const source = String(tex ?? '');
  const problemBlocks = [...source.matchAll(/\\begin\{problem\}([\s\S]*?)\\end\{problem\}/gi)];
  if (problemBlocks.length) {
    const solutionBlocks = [...source.matchAll(/\\begin\{solution\}([\s\S]*?)\\end\{solution\}/gi)];
    const answerBlocks = [...source.matchAll(/\\begin\{answer\}([\s\S]*?)\\end\{answer\}/gi)];
    return problemBlocks
      .map((match, index) => {
        const statement = cleanText(match[1]);
        const solution = cleanText(solutionBlocks[index]?.[1] || '');
        const answer = cleanText(answerBlocks[index]?.[1] || '') || extractAnswerFromSolution(solution);
        return {
          slot: index + 1,
          statement,
          solution: solution || null,
          answer: answer || null,
        };
      })
      .filter((record) => record.statement);
  }
  // LaTeX problem sets often use \item inside enumerate/itemize instead of
  // explicit Problem headings. Number them before the shared text parser runs.
  let itemNumber = 0;
  const withItems = source
    .replace(/\\item\b\s*/g, () => `\n${++itemNumber}. `)
    .replace(/\\(?:begin|end)\{[^}]+\}/g, '\n');
  const withHeadings = withItems.replace(
    /\\(?:sub)?section\*?\{\s*(Problem|Question|Solution|Answer)\s*#?(\d+)?\s*\}/gi,
    (_match, kind, number) => `${kind} ${number || ''}\n`
  );
  return parseContestText(withHeadings, options);
}

/** Pair a separate problem set with a separate solution set by slot. */
export function mergeProblemAndSolutionSets(problems = [], solutions = []) {
  const solutionBySlot = new Map(
    (Array.isArray(solutions) ? solutions : [])
      .filter((row) => row && row.slot != null)
      .map((row) => [Number(row.slot), row])
  );
  const problemList = Array.isArray(problems) ? problems : [];
  const sameLength = problemList.length === (Array.isArray(solutions) ? solutions.length : 0);
  return problemList
    .map((problem, index) => {
      const slot = Number(problem?.slot ?? index + 1);
      const solution =
        solutionBySlot.get(slot) ||
        (sameLength && solutions[index] && Number(solutions[index].slot ?? index + 1) === slot
          ? solutions[index]
          : null);
      const statement = cleanText(problem?.statement);
      const solutionText = cleanText(solution?.solution || '');
      const answer =
        cleanText(problem?.answer || '') ||
        cleanText(solution?.answer || '') ||
        extractAnswerFromSolution(solutionText);
      return {
        slot,
        statement,
        solution: solutionText || null,
        answer: answer || null,
      };
    })
    .filter((record) => record.statement);
}

const withProblemAnchor = (sourceUrl, slot) => {
  const url = new URL(sourceUrl);
  url.hash = `problem-${slot}`;
  return url.toString();
};

/**
 * Build normalized ExternalProblem archive records from parsed text.
 * `problemText` and `solutionText` may be supplied separately; otherwise pass
 * one combined `text` (or `html`/`tex` via `format`).
 */
export function buildContestRecords({
  contest,
  year,
  round,
  sourceUrl,
  problemText = '',
  solutionText = '',
  text = '',
  format = 'text',
  defaultSection = 'statement',
} = {}) {
  const contestName = String(contest ?? '').trim();
  const yearNumber = Number(year);
  const roundName = String(round ?? '').trim();
  const source = String(sourceUrl ?? '').trim();
  if (!contestName) throw new Error('contest is required.');
  if (!Number.isInteger(yearNumber) || yearNumber < 1000 || yearNumber > 3000) {
    throw new Error('year must be a four-digit contest year.');
  }
  if (!roundName) throw new Error('round is required.');
  let parsedSource;
  try {
    parsedSource = new URL(source);
  } catch {
    throw new Error('sourceUrl must be a valid http(s) URL.');
  }
  if (!/^https?:$/i.test(parsedSource.protocol)) {
    throw new Error('sourceUrl must use http or https.');
  }

  const normalizedFormat = String(format || 'text').toLowerCase();
  const parse = (value, options = {}) => {
    if (normalizedFormat === 'html' || normalizedFormat === 'htm') {
      return parseContestHtml(value, options);
    }
    if (normalizedFormat === 'tex' || normalizedFormat === 'latex') {
      return parseContestLatex(value, options);
    }
    return parseContestText(value, options);
  };

  let parsed;
  if (String(problemText || '').trim() || String(solutionText || '').trim()) {
    const problems = parse(problemText, { defaultSection: 'statement' });
    const solutions = parse(solutionText, { defaultSection: 'solution' });
    parsed = mergeProblemAndSolutionSets(problems, solutions);
  } else {
    parsed = parse(text, { defaultSection });
  }

  return parsed
    .filter((record) => record.statement)
    .map((record) => ({
      contest: contestName,
      year: yearNumber,
      round: roundName,
      slot: record.slot,
      sourceUrl: withProblemAnchor(parsedSource.toString(), record.slot),
      statement: record.statement,
      solution: record.solution,
      answer: record.answer,
    }));
}

/** Parse HTML, LaTeX, plain text or PDF bytes into archive records. */
export async function parseContestArchive(content, options = {}) {
  const format = String(options.format || 'text').toLowerCase();
  if (format === 'pdf') {
    const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content || '');
    const text = await extractPdfText(buffer);
    return buildContestRecords({ ...options, text, format: 'text' });
  }
  const text = Buffer.isBuffer(content) ? content.toString('utf8') : String(content ?? '');
  if (format === 'html' || format === 'htm') {
    return buildContestRecords({ ...options, text, format: 'html' });
  }
  if (format === 'tex' || format === 'latex') {
    return buildContestRecords({ ...options, text, format: 'tex' });
  }
  return buildContestRecords({ ...options, text, format: 'text' });
}

export default {
  decodeHtmlEntities,
  htmlToText,
  parseContestText,
  parseContestHtml,
  parseContestLatex,
  mergeProblemAndSolutionSets,
  buildContestRecords,
  parseContestArchive,
};
