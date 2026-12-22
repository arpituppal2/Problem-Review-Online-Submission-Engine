#!/usr/bin/env node
// Seed the ExternalProblem corpus from official public contest archives.
//
// Usage:
//   node scripts/seed-contest-archives.ts --contest aime [--limit N] [--seed]
//   node scripts/seed-contest-archives.ts --all [--seed]
//
// Downloads are cached under /tmp/prose-contest-seed/cache. Normalized archive
// records are written per contest under /tmp/prose-contest-seed/out/.

import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';

const execFileAsync = promisify(execFile);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WORK_DIR = process.env.CONTEST_SEED_DIR || '/tmp/prose-contest-seed';
const CACHE_DIR = resolve(WORK_DIR, 'cache');
const TEXT_DIR = resolve(WORK_DIR, 'text');
const OUT_DIR = resolve(WORK_DIR, 'out');
for (const dir of [CACHE_DIR, TEXT_DIR, OUT_DIR]) mkdirSync(dir, { recursive: true });

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 PROSE-corpus-bot/1.0';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha1 = (value) => createHash('sha1').update(String(value)).digest('hex');

const cleanText = (value) =>
  String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\f/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

async function fetchCached(url, { binary = false, timeoutMs = 30000 } = {}) {
  const key = sha1(url);
  const path = resolve(CACHE_DIR, `${key}${binary ? '.bin' : '.txt'}`);
  if (existsSync(path)) {
    return binary ? readFileSync(path) : readFileSync(path, 'utf8');
  }
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: {
          'User-Agent': UA,
          Accept: 'text/html,application/xhtml+xml,application/pdf,text/plain,*/*;q=0.8',
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        const error = new Error(`HTTP ${response.status} for ${url}`);
        error.status = response.status;
        throw error;
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      if (binary) {
        writeFileSync(path, buffer);
        return buffer;
      }
      const text = buffer.toString('utf8');
      writeFileSync(path, text);
      return text;
    } catch (error) {
      lastError = error;
      if (attempt < 3) {
        const wait = error?.status === 429 ? 2500 * attempt : 400 * attempt;
        await sleep(wait);
      }
    }
  }
  throw lastError;
}

async function pdfText(url) {
  const key = sha1(`pdf:${url}`);
  const path = resolve(TEXT_DIR, `${key}.txt`);
  if (existsSync(path)) return readFileSync(path, 'utf8');
  const isPs = /\.ps(?:[?#]|$)/i.test(url);
  let pdfPath = resolve(CACHE_DIR, `${sha1(url)}.bin`);
  if (!existsSync(pdfPath)) await fetchCached(url, { binary: true, timeoutMs: 45000 });
  if (isPs) {
    const converted = resolve(CACHE_DIR, `${sha1(url)}.converted.pdf`);
    if (!existsSync(converted)) {
      await execFileAsync('ps2pdf', [pdfPath, converted], { timeout: 30000 });
    }
    pdfPath = converted;
  }
  const { stdout } = await execFileAsync('pdftotext', ['-layout', pdfPath, '-'], {
    timeout: 30000,
    maxBuffer: 20 * 1024 * 1024,
    encoding: 'utf8',
  });
  const text = stdout || '';
  writeFileSync(path, text);
  return text;
}

async function localPdfText(filePath) {
  const { stdout } = await execFileAsync('pdftotext', ['-layout', filePath, '-'], {
    timeout: 30000,
    maxBuffer: 20 * 1024 * 1024,
    encoding: 'utf8',
  });
  return stdout || '';
}

const HEADING_RE = /^\s*(?:problem|question)\s*#?\s*(\d+)\s*[.:)\-–—]?\s*(.*)$|^\s*(\d+)\s*[.)](?!\d)\s*(.*)$/i;
const WORD_NUMBERS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20,
};

function matchHeading(line) {
  const decimal = line.match(/^\s*(?:Problem|Question)\s+(\d+)\.(\d+)\s*[.:)]?\s*(.*)$/i);
  if (decimal) return { slot: Number(decimal[1]) * 1000 + Number(decimal[2]), rest: decimal[3] ?? '' };
  const plainDecimal = line.match(/^\s*(\d+)\.(\d+)\s*[.)]\s+(.*)$/);
  if (plainDecimal) return { slot: Number(plainDecimal[1]) * 1000 + Number(plainDecimal[2]), rest: plainDecimal[3] ?? '' };
  const hyphenated = line.match(/^\s*(\d+)-(\d+)\s*[.)]\s*(.*)$/);
  if (hyphenated) return { slot: Number(hyphenated[1]) * 1000 + Number(hyphenated[2]), rest: hyphenated[3] ?? '' };
  const match = line.match(HEADING_RE);
  if (match) return { slot: Number(match[1] ?? match[3]), rest: match[2] ?? match[4] ?? '' };
  const solutionHeading = line.match(/^\s*Solution\s+(\d+)\s*[.)]\s*(.*)$/i);
  if (solutionHeading) return { slot: Number(solutionHeading[1]), rest: solutionHeading[2] ?? '' };
  const coded = line.match(/^\s*[A-Z]{2,6}\d{0,4}\s+(\d+)\s*[.)]\s*(.*)$/);
  if (coded) return { slot: Number(coded[1]), rest: coded[2] ?? '' };
  const lettered = line.match(/^\s*Problem\s+[A-Za-z]*(\d+)\s*(?:\[[^\]]*\])?\s*(.*)$/i);
  if (lettered) return { slot: Number(lettered[1]), rest: lettered[2] ?? '' };
  const worded = line.match(/^\s*Question\s+([A-Za-z]+)\s*[.:]?\s*(?:\[[^\]]*\])?\s*(.*)$/i);
  if (worded && WORD_NUMBERS[worded[1].toLowerCase()]) {
    return { slot: WORD_NUMBERS[worded[1].toLowerCase()], rest: worded[2] ?? '' };
  }
  return null;
}

function splitNumberedBlocks(text, { expectedSlots = null, maxIndent = 4, acceptAny = false } = {}) {
  const lines = cleanText(text).split('\n');
  const expected = expectedSlots
    ? [...new Set(expectedSlots.map(Number).filter(Number.isFinite))].sort((a, b) => a - b)
    : null;
  const blocks = [];
  let current = null;
  for (const line of lines) {
    const indent = (line.match(/^\s*/) || [''])[0].length;
    const match = matchHeading(line);
    if (match && indent <= maxIndent) {
      const slot = match.slot;
      const rest = match.rest || '';
      let accept = acceptAny;
      if (!accept) {
        if (!current) {
          accept = expected ? slot === expected[0] : slot === 1 || slot === 1001;
        } else if (expected) {
          const next = expected.find((value) => value > current.slot);
          accept = next != null && slot === next;
        } else if (slot >= 1000 && current.slot >= 1000) {
          const prevSection = Math.floor(current.slot / 1000);
          const prevNumber = current.slot % 1000;
          const nextSection = Math.floor(slot / 1000);
          const nextNumber = slot % 1000;
          accept =
            (nextSection === prevSection && nextNumber === prevNumber + 1) ||
            (nextSection === prevSection + 1 && nextNumber === 1);
        } else {
          accept = slot === current.slot + 1;
        }
      }
      if (accept) {
        if (current) blocks.push(current);
        current = { slot, lines: [rest] };
        continue;
      }
    }
    if (current) current.lines.push(line);
  }
  if (current) blocks.push(current);
  return blocks.map((block) => ({ slot: block.slot, text: cleanText(block.lines.join('\n')) }));
}

const SOLUTION_MARKER_RE = /^[ \t]*(?:official\s+)?solutions?(?:\s+\d+)?\s*[:.\-–—]?[ \t]*/im;
const ANSWER_RE = /^[ \t]*(?:final\s+)?answer\s*[:.]\s*(.+)$/gim;

function stripProposedBy(text) {
  return cleanText(String(text || '').replace(/^[ \t]*proposed by\b.*$/gim, ''));
}

function extractSolutionBlock(text) {
  const cleaned = stripProposedBy(text);
  const marker = cleaned.match(SOLUTION_MARKER_RE);
  let statement = '';
  let solution = cleaned;
  if (marker && marker.index != null) {
    statement = cleanText(cleaned.slice(0, marker.index));
    solution = cleanText(cleaned.slice(marker.index + marker[0].length));
  }
  const answers = [...cleaned.matchAll(ANSWER_RE)].map((m) => cleanText(m[1]));
  const beforeAnswers = [...statement.matchAll(ANSWER_RE)].map((m) => cleanText(m[1]));
  return {
    statement,
    solution,
    answer: beforeAnswers[0] || answers[0] || null,
  };
}

function hasHyphenHeadings(text) {
  return /^\s*\d+-\d+\s*[.)]/m.test(String(text || ''));
}

const COVER_CUE_RE = /instructions|answer sheet|do not open|do not flip|do not detach|do not look at the test|good luck|write your name|this test consists|there are \d+ (?:questions|problems)|you may not collaborate|time limit|rules and directions|you have \d+ minutes|proctor/gi;

function stripCoverPrefix(text) {
  const cleaned = cleanText(text);
  const head = cleaned.slice(0, 3000);
  COVER_CUE_RE.lastIndex = 0;
  if (!COVER_CUE_RE.test(head)) return cleaned;
  let lastCueEnd = 0;
  COVER_CUE_RE.lastIndex = 0;
  for (const match of head.matchAll(COVER_CUE_RE)) lastCueEnd = match.index + match[0].length;
  const lines = cleaned.split('\n');
  const cueLine = cleaned.slice(0, lastCueEnd).split('\n').length - 1;
  const hasLater = (start, re) => {
    const limit = Math.min(lines.length, start + 250);
    for (let i = start; i < limit; i += 1) {
      if (re.test(lines[i])) return true;
    }
    return false;
  };
  const starts = [
    {
      re: /^\s*(?:Problem|Question)\s+1\.1\s*[.:)]?\s+\S/i,
      next: /^\s*(?:Problem|Question)\s+\d+\.\d+\s*[.:)]?\s+\S/i,
    },
    {
      re: /^\s*(?:Problem|Question)\s+1\s*[.:)\-–—]?\s+\S/i,
      next: /^\s*(?:Problem|Question)\s+2\s*[.:)\-–—]?\s+\S/i,
    },
    {
      re: /^\s*1-\d+\s*[.)]\s+\S/,
      next: /^\s*\d+-\d+\s*[.)]\s+\S/,
    },
    {
      re: /^\s*1\s*\.\s+\S/,
      next: /^\s*2\s*\.\s+\S/,
    },
  ];
  for (const kind of starts) {
    for (let i = cueLine; i < lines.length; i += 1) {
      if (kind.re.test(lines[i]) && hasLater(i + 1, kind.next)) {
        return lines.slice(i).join('\n');
      }
    }
  }
  return cleaned;
}

function parseProblemPdf(text) {
  return splitNumberedBlocks(stripCoverPrefix(text), { maxIndent: 70, acceptAny: hasHyphenHeadings(text) })
    .map((block) => ({ slot: block.slot, statement: cleanText(block.text) }))
    .filter((row) => row.statement);
}

function parseSolutionPdf(text, problemSlots = []) {
  const blocks = splitNumberedBlocks(text, { expectedSlots: problemSlots.length ? problemSlots : null, maxIndent: 70 });
  return blocks.map((block) => ({
    slot: block.slot,
    ...extractSolutionBlock(block.text),
  }));
}

function pairRound({ contest, year, round, sourceUrl, problemText, solutionText }) {
  const cleanProblem = String(problemText || '').replace(/^\s*\/\d+\s*pts?\s+/gm, '');
  const cleanSolution = String(solutionText || '').replace(/^\s*\/\d+\s*pts?\s+/gm, '');
  const problemBlocks = parseProblemPdf(cleanProblem);
  const problemBySlot = new Map(problemBlocks.map((row) => [row.slot, row.statement]));
  const slots = problemBlocks.map((row) => row.slot);
  const solutionBlocks = cleanSolution
    ? splitNumberedBlocks(cleanSolution, { expectedSlots: slots.length ? slots : null, maxIndent: 70, acceptAny: hasHyphenHeadings(cleanSolution) }).map((block) => ({
        slot: block.slot,
        ...extractSolutionBlock(block.text),
      }))
    : [];
  const solutionBySlot = new Map(solutionBlocks.map((row) => [row.slot, row]));
  const allSlots = slots.length
    ? slots
    : solutionBlocks.filter((row) => row.statement).map((row) => row.slot);
  const base = new URL(sourceUrl);
  return allSlots
    .map((slot) => {
      const solution = solutionBySlot.get(slot);
      const statement = cleanText(problemBySlot.get(slot) || solution?.statement || '');
      const solutionBody = cleanText(solution?.solution || '');
      const answer = cleanText(solution?.answer || '');
      const anchor = new URL(base);
      anchor.hash = `problem-${slot}`;
      return {
        contest,
        year,
        round,
        slot,
        sourceUrl: anchor.toString(),
        statement,
        solution: solutionBody || null,
        answer: answer || null,
      };
    })
    .filter((row) => row.statement || row.solution);
}

const COVER_STATEMENT_RE = /^(?:Answer\s*:|DO NOT\b|Do not (?:look at the test|flip|open|detach|turn|submit)|Write your (?:name|team|answers?|team ID)|Answers must be reasonably simplified|This test consists|Instructions\b|Good luck\b|If you believe|No computational aids|No collaboration\b|You may not (?:collaborate|use)|You may collaborate\b|You may freely assume results|You may use both sides|Partial credit may be given|Throughout this round|When you see a product|Calculators? (?:are|is) not allowed|This power round deals|This round will count|You have \d+ minutes? (?:to|on)\b|You are, however, permitted|You can message an organizer|The top \d+ (?:teams|individuals) will be|All the answers to each problem are integers|Each problem is worth up to|Your team needs to submit proofs|Start your work on|The time limit of this test|On the back side|Students will be ranked|Proposed by\b|If you make partial progress|You may use (?:the result|without proof)|All problems require justification|When a problem asks you to|You are permitted to use ruler|The following are instructions|Please do not|Turn in your)/i;

function cleanRecords(records) {
  const filtered = records.filter((row) => {
    if (/^tcs$/i.test(String(row.round || ''))) {
      if (process.env.DEBUG_CLEAN) console.log(`CLEAN_DROP | ${row.contest} | ${row.year} | ${row.round} | slot ${row.slot} | tcs-unpaired`);
      return false;
    }
    const dropped = Boolean(row.statement && COVER_STATEMENT_RE.test(row.statement.trim()));
    if (dropped && process.env.DEBUG_CLEAN) {
      console.log(`CLEAN_DROP | ${row.contest} | ${row.year} | ${row.round} | slot ${row.slot} | pair=${Boolean(row.statement && row.solution)} | ${row.statement.trim().replace(/\s+/g, ' ').slice(0, 100)}`);
    }
    return !dropped;
  });
  const byRound = new Map();
  for (const row of filtered) {
    const key = `${row.year} ${row.round}`;
    if (!byRound.has(key)) byRound.set(key, { total: 0, pairs: 0 });
    const entry = byRound.get(key);
    entry.total += 1;
    if (row.statement && row.solution) entry.pairs += 1;
  }
  const skip = new Set();
  for (const [key, entry] of byRound) {
    if (entry.total > 1 && entry.pairs > 0 && entry.pairs / entry.total < 0.5) {
      skip.add(key);
      if (process.env.DEBUG_CLEAN) console.log(`CLEAN_SKIP_ROUND | ${key} | pairs ${entry.pairs}/${entry.total}`);
    }
  }
  return filtered.filter((row) => !skip.has(`${row.year} ${row.round}`));
}

function summarize(contest, records, attempted = [], errors = []) {
  const pairs = records.filter((row) => row.statement && row.solution);
  const statements = records.filter((row) => row.statement);
  const byRound = new Map();
  for (const row of records) {
    const key = `${row.year} ${row.round}`;
    if (!byRound.has(key)) byRound.set(key, { total: 0, pairs: 0 });
    const entry = byRound.get(key);
    entry.total += 1;
    if (row.statement && row.solution) entry.pairs += 1;
  }
  const missingRounds = attempted.filter((row) => {
    const key = `${row.year} ${row.round}`;
    return !(byRound.get(key)?.pairs > 0);
  });
  return {
    contest,
    records: records.length,
    pairs: pairs.length,
    statements: statements.length,
    rounds: byRound.size,
    attemptedRounds: attempted.length,
    missingRounds,
    errors,
    byRound: Object.fromEntries(byRound),
  };
}

// ── AIME (official MAA problems and solutions, published by Po-Shen Loh LIVE) ──
async function fetchAime() {
  const indexHtml = await fetchCached('https://live.poshenloh.com/past-contests/aime');
  const examPaths = [...new Set(
    [...indexHtml.matchAll(/href="(\/past-contests\/aime\/[0-9]+(?:I|II)?)(?:\/answers|\/solutions)?"/g)]
      .map((m) => m[1])
  )].sort();
  const records = [];
  const attempted = [];
  const errors = [];
  for (const path of examPaths) {
    const match = path.match(/\/past-contests\/aime\/(\d+)(I|II)?$/);
    if (!match) continue;
    const year = Number(match[1]);
    const part = match[2] || '';
    const round = part ? `AIME ${part}` : 'AIME';
    attempted.push({ year, round });
    try {
      const url = `https://live.poshenloh.com${path}`;
      const html = await fetchCached(url);
      const next = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
      if (!next) throw new Error('missing __NEXT_DATA__');
      const data = JSON.parse(next[1]);
      const questions = data?.props?.pageProps?.baseQuestions;
      if (!Array.isArray(questions) || !questions.length) throw new Error('missing baseQuestions');
      questions.forEach((question, index) => {
        const statement = cleanText(question.question || '');
        const solution = cleanText(question.solutions || '');
        const answer = cleanText(question.answer || '');
        if (!statement) return;
        records.push({
          contest: 'AIME',
          year,
          round,
          slot: index + 1,
          sourceUrl: `${url}#problem-${index + 1}`,
          statement,
          solution: solution || null,
          answer: answer || null,
          eloAnchor: Number.isFinite(Number(question.seedElo)) ? Number(question.seedElo) : null,
        });
      });
    } catch (error) {
      errors.push({ year, round, url: `https://live.poshenloh.com${path}`, message: error?.message || String(error) });
    }
  }
  return { records, attempted, errors };
}

// ── Generic PDF archive round parser ────────────────────────────────────────
function sliceSolutionSection(text, heading) {
  const lines = cleanText(text).split('\n');
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const startRe = new RegExp(`^(?:\\s*${escaped}\\s*)$`, 'i');
  const nextRe = /^\s*(?:(?:Power|Team|Individual|Tiebreaker|Mixer|Proof|TCS)\s+Round(?:\s+Solutions)?)\s*$/i;
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (startRe.test(lines[i])) { start = i; break; }
  }
  if (start < 0) return text;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (nextRe.test(lines[i])) { end = i; break; }
  }
  return lines.slice(start, end).join('\n');
}

function isAnswerKeySolutionText(text) {
  const lines = cleanText(text || '').split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 2);
  const head = lines.join(' ').slice(0, 350).toLowerCase();
  if (!head) return false;
  if (/answer\s*key/.test(head)) return true;
  if (/\bsolutions?\b/.test(head)) return false;
  return /\banswers\b/.test(head);
}

function splitSequentialBlocks(text, { maxIndent = 6, afterPattern = null } = {}) {
  const lines = cleanText(text || '').split('\n');
  let start = 0;
  if (afterPattern) {
    const index = lines.findIndex((line) => afterPattern.test(line));
    if (index >= 0) start = index + 1;
  }
  const blocks = [];
  let current = null;
  for (let i = start; i < lines.length; i += 1) {
    const line = lines[i];
    const indent = (line.match(/^\s*/) || [''])[0].length;
    const match = line.trim().match(/^(\d+)\s*[.)]\s+(.*)$/);
    if (match && indent <= maxIndent) {
      if (current) blocks.push(current);
      current = { lines: [match[2] ?? ''] };
      continue;
    }
    if (current) current.lines.push(line);
  }
  if (current) blocks.push(current);
  return blocks.map((block, index) => ({ slot: index + 1, text: cleanText(block.lines.join('\n')) }));
}

function parseCmimc2016Power({ problemText, solutionText, sourceUrl, year = 2016, round = 'Power' }) {
  const problemBlocks = splitSequentialBlocks(problemText, {
    maxIndent: 6,
    afterPattern: /^\s*9\s*[.)]\s+If you believe/i,
  });
  const solutionBlocks = splitSequentialBlocks(solutionText, { maxIndent: 6 });
  const base = new URL(sourceUrl);
  const records = [];
  for (let i = 0; i < Math.min(problemBlocks.length, solutionBlocks.length); i += 1) {
    const solutionData = extractSolutionBlock(solutionBlocks[i].text);
    if (!problemBlocks[i].text || !solutionData.solution) continue;
    const anchor = new URL(base);
    anchor.hash = `problem-${i + 1}`;
    records.push({
      contest: 'CMIMC',
      year,
      round,
      slot: i + 1,
      sourceUrl: anchor.toString(),
      statement: cleanText(problemBlocks[i].text),
      solution: solutionData.solution,
      answer: solutionData.answer,
    });
  }
  return records;
}

function parseHmmt1998Team({ problemText, solutionText, sourceUrl, year = 1998, round = 'February 1998 — Team' }) {
  const splitParts = (text, isSolution) => {
    const lines = cleanText(text || '').split('\n');
    const partRe = isSolution ? /^\s*([IVX]+)\.\s*(.*)$/ : /^\s*Part\s+([IVX]+)\s*[-–—:]?\s*(.*)$/i;
    const blocks = [];
    let part = null;
    let block = null;
    const flush = () => { if (block) { blocks.push(block); block = null; } };
    for (const line of lines) {
      const partMatch = line.match(partRe);
      if (partMatch) {
        flush();
        part = partMatch[1].toUpperCase();
        continue;
      }
      const indent = (line.match(/^\s*/) || [''])[0].length;
      const letterMatch = line.match(/^\s*([a-e])\.\s+(.*)$/);
      if (part && letterMatch && indent <= 4) {
        flush();
        block = { part, letter: letterMatch[1].toLowerCase(), lines: [letterMatch[2] || ''] };
        continue;
      }
      if (block) block.lines.push(line);
    }
    flush();
    return blocks.map((row) => ({ part: row.part, letter: row.letter, text: cleanText(row.lines.join('\n')) }));
  };
  const solutions = new Map(splitParts(solutionText, true).map((row) => [`${row.part}:${row.letter}`, row.text]));
  const base = new URL(sourceUrl);
  const records = [];
  for (const row of splitParts(problemText, false)) {
    const solution = solutions.get(`${row.part}:${row.letter}`);
    if (!row.text || !solution) continue;
    const slot = records.length + 1;
    const anchor = new URL(base);
    anchor.hash = `problem-${slot}`;
    records.push({
      contest: 'HMMT',
      year,
      round,
      slot,
      sourceUrl: anchor.toString(),
      statement: `Part ${row.part} — ${row.text}`,
      solution,
      answer: null,
    });
  }
  return records;
}

async function parseTask(task) {
  if (task.parser === 'cmimc2016Power') {
    const [problemText, solutionText] = await Promise.all([
      pdfText(task.problemUrl),
      task.solutionUrl ? pdfText(task.solutionUrl) : Promise.resolve(''),
    ]);
    return parseCmimc2016Power({ problemText, solutionText, sourceUrl: task.sourceUrl || task.problemUrl, year: task.year, round: task.round });
  }
  if (task.parser === 'hmmt1998Team') {
    const [problemText, solutionText] = await Promise.all([
      pdfText(task.problemUrl),
      task.solutionUrl ? pdfText(task.solutionUrl) : Promise.resolve(''),
    ]);
    return parseHmmt1998Team({ problemText, solutionText, sourceUrl: task.problemUrl, year: task.year, round: task.round });
  }
  return parsePdfRound(task);
}

async function parsePdfRound({ contest, year, round, problemUrl, solutionUrl, sourceUrl, solutionSection }) {
  const [problemText, rawSolutionText] = await Promise.all([
    pdfText(problemUrl),
    solutionUrl ? pdfText(solutionUrl) : Promise.resolve(''),
  ]);
  const solutionText = solutionSection ? sliceSolutionSection(rawSolutionText, solutionSection) : rawSolutionText;
  let records = pairRound({
    contest,
    year,
    round,
    sourceUrl: sourceUrl || problemUrl,
    problemText,
    solutionText,
  });
  if (rawSolutionText && records.length) {
    const solutions = records.filter((row) => row.solution).map((row) => String(row.solution).trim());
    const sorted = [...solutions].sort((a, b) => a.length - b.length);
    const median = sorted.length ? sorted[Math.floor(sorted.length / 2)].length : 0;
    const mentions = (rawSolutionText.match(/solution/gi) || []).length;
    const answerOnly =
      isAnswerKeySolutionText(rawSolutionText) || (solutions.length >= 20 && median < 15 && mentions <= 2);
    if (answerOnly) records = records.map((row) => ({ ...row, solution: null }));
  }
  return records;
}

async function runPdfTasks(contest, tasks, concurrency = 3) {
  const results = await mapLimit(tasks, concurrency, async (task) => {
    try {
      const records = await parseTask(task);
      const pairs = records.filter((row) => row.statement && row.solution).length;
      console.log(`  ${contest} ${task.year} ${task.round}: ${pairs}/${records.length} pairs`);
      return { records, error: null };
    } catch (error) {
      console.log(`  ${contest} ${task.year} ${task.round}: ERROR ${error?.message || error}`);
      return {
        records: [],
        error: { year: task.year, round: task.round, url: task.problemUrl, message: error?.message || String(error) },
      };
    }
  });
  return {
    records: results.flatMap((row) => row.records || []),
    errors: results.map((row) => row.error).filter(Boolean),
  };
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      try {
        results[index] = await worker(items[index], index);
      } catch (error) {
        results[index] = { error };
      }
    }
  });
  await Promise.all(runners);
  return results;
}

// ── HMMT (official HMMT archive and S3 PDFs) ────────────────────────────────
async function fetchHmmt() {
  const indexHtml = await fetchCached('https://www.hmmt.org/www/archive/problems');
  const archiveLinks = new Map();
  for (const match of indexHtml.matchAll(/href="(\/www\/archive\/(\d+))"[^>]*>\s*([^<]*)/g)) {
    const id = match[2];
    if (!archiveLinks.has(id)) archiveLinks.set(id, new URL(match[1], 'https://www.hmmt.org').toString());
  }
  const tasks = [];
  const attempted = [];
  const preliminaryErrors = [];
  for (const [id, url] of archiveLinks) {
    try {
      const html = await fetchCached(url);
      const title = (html.match(/<h1>\s*Archive of ([^<]+)<\/h1>/i) || [])[1]?.trim() || '';
      const yearMatch = title.match(/(\d{4})/);
      const year = yearMatch ? Number(yearMatch[1]) : Number((html.match(/<title>\s*[^<]*?(\d{4})/) || [])[1]);
      const rows = html.split(/<tr\b/i).slice(1);
      for (const rawRow of rows) {
        const row = rawRow.split(/<\/table>/i)[0];
        if (!/problems\.pdf/i.test(row)) continue;
        const labelMatch = row.match(/<td[^>]*class="[^"]*font-weight-bold[^"]*"[^>]*>([\s\S]*?)(?=<td|$)/i);
        const label = cleanText((labelMatch?.[1] || '').replace(/<[^>]+>/g, ' ')) || 'Round';
        const urls = [...row.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
        const problemLink = urls.find((value) => /problems\.pdf$/i.test(value));
        const solutionLink = urls.find((value) => /solutions\.pdf$/i.test(value));
        if (!problemLink) continue;
        const toHttps = (value) => (value.startsWith('//') ? `https:${value}` : new URL(value, url).toString());
        const round = `${title || year} — ${label}`;
        attempted.push({ year, round });
        tasks.push({
          contest: 'HMMT',
          year,
          round,
          problemUrl: toHttps(problemLink),
          solutionUrl: solutionLink ? toHttps(solutionLink) : null,
          parser: year === 1998 && /Team$/i.test(round) ? 'hmmt1998Team' : null,
        });
      }
    } catch (error) {
      preliminaryErrors.push({ archiveId: id, url, message: error?.message || String(error) });
    }
  }
  const results = await mapLimit(tasks, 3, async (task) => {
    try {
      const records = await parseTask(task);
      const pairs = records.filter((row) => row.statement && row.solution).length;
      console.log(`  HMMT ${task.year} ${task.round}: ${pairs}/${records.length} pairs`);
      return { records, error: null };
    } catch (error) {
      console.log(`  HMMT ${task.year} ${task.round}: ERROR ${error?.message || error}`);
      return { records: [], error: { year: task.year, round: task.round, url: task.problemUrl, message: error?.message || String(error) } };
    }
  });
  const records = results.flatMap((row) => row.records || []);
  const errors = [...preliminaryErrors, ...results.map((row) => row.error).filter(Boolean)];
  return { records, attempted, errors };
}


// ── BMT (official Berkeley Math Tournament archive) ─────────────────────────
async function fetchBmt() {
  const indexUrl = 'https://berkeley.mt/archives/bmt/';
  const indexHtml = await fetchCached(indexUrl);
  const years = [...new Set([...indexHtml.matchAll(/archives\/bmt-(\d{4})\/?/g)].map((m) => Number(m[1])))].sort();
  const tasks = [];
  const attempted = [];
  const errors = [];
  for (const year of years) {
    const url = `https://berkeley.mt/archives/bmt-${year}/`;
    try {
      const html = await fetchCached(url);
      const rows = html.split(/<tr\b/i).slice(1);
      for (const rawRow of rows) {
        const row = rawRow.split(/<\/tr>/i)[0];
        const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
        if (!cells.length) continue;
        const label = cleanText(cells[0].replace(/<[^>]+>/g, ' '));
        const hrefs = [...row.matchAll(/href="([^"]+\.pdf)"/gi)].map((m) => m[1]);
        if (!hrefs.length) continue;
        const round = label || 'Round';
        attempted.push({ year, round });
        // A single "...A.pdf" or "...S.pdf" file is an answer/solution key, not
        // a problem set. Leave the round in attempted so it is reported missing.
        if (hrefs.length === 1 && /[0-9][AS]\.pdf$/i.test(hrefs[0])) continue;
        const problemLink = hrefs[0];
        const solutionLink = hrefs[1] || null;
        tasks.push({
          contest: 'BMT',
          year,
          round,
          problemUrl: new URL(problemLink, url).toString(),
          solutionUrl: solutionLink ? new URL(solutionLink, url).toString() : null,
        });
      }
    } catch (error) {
      errors.push({ year, round: 'archive index', url, message: error?.message || String(error) });
    }
  }
  const results = await mapLimit(tasks, 2, async (task) => {
    try {
      const records = await parseTask(task);
      const pairs = records.filter((row) => row.statement && row.solution).length;
      console.log(`  BMT ${task.year} ${task.round}: ${pairs}/${records.length} pairs`);
      return { records, error: null };
    } catch (error) {
      console.log(`  BMT ${task.year} ${task.round}: ERROR ${error?.message || error}`);
      return { records: [], error: { year: task.year, round: task.round, url: task.problemUrl, message: error?.message || String(error) } };
    }
  });
  return {
    records: results.flatMap((row) => row.records || []),
    attempted,
    errors: [...errors, ...results.map((row) => row.error).filter(Boolean)],
  };
}

// ── Shared link and round helpers ───────────────────────────────────────────
function decodeHtml(value) {
  return String(value || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
}

function collectPdfLinks(html, baseUrl, includePs = false) {
  const links = [];
  const re = /<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = re.exec(html))) {
    const href = match[1];
    if (!(includePs ? /\.(?:pdf|ps)(?:[?#]|$)/i : /\.pdf(?:[?#]|$)/i).test(href)) continue;
    let url;
    try {
      url = new URL(href, baseUrl).toString();
    } catch {
      continue;
    }
    links.push({
      href,
      url,
      text: cleanText(decodeHtml(match[2].replace(/<[^>]+>/g, ' '))),
    });
  }
  return links;
}

function isSolutionFile(href) {
  const raw = decodeURIComponent(String(href).split('/').pop() || '');
  const stem = raw.replace(/\.(?:pdf|ps)$/i, '');
  return /(?:solutions?|solns?|soln|answers?|ans)$/i.test(stem)
    || /(?:^|[-_ .])sol$/i.test(stem)
    || /[a-z]S$/.test(stem)
    || /_S$/.test(stem);
}

function roundKeyFromHref(href) {
  let name = decodeURIComponent(String(href).split('/').pop() || '');
  name = name.replace(/\.(?:pdf|ps)$/i, '');
  name = name.replace(/(?<=[a-z])Q$/, '').replace(/(?<=[a-z])S$/, '').replace(/_S$/, '');
  name = name.replace(/(?:^|[-_ ])(?:problems?|questions?|tests?|tst|probs|ques|solutions?|solns?|soln|sol|answers?|ans)$/i, '');
  name = name.replace(/(?:questions?|solutions?|solns?|soln|problems?|probs|ques|tst|test|sol|answers?|ans)$/i, '');
  return name.replace(/[-_ ]+/g, ' ').trim().toLowerCase();
}

function prettyRound(key) {
  return String(key || 'Round')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => (/^[ivx]+$/.test(word) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ');
}

function linkedPdfTasks({ contest, year, links, attempted, roundPrefix = '', skipPattern = null }) {
  const problems = new Map();
  const solutions = new Map();
  for (const link of links) {
    const key = roundKeyFromHref(link.href);
    if (!key || (skipPattern && skipPattern.test(key))) continue;
    if (isSolutionFile(link.href)) {
      if (!solutions.has(key)) solutions.set(key, link);
    } else if (!problems.has(key)) {
      problems.set(key, link);
    }
  }
  const tasks = [];
  for (const [key, problem] of problems) {
    const round = `${roundPrefix}${prettyRound(key)}`.trim();
    attempted.push({ year, round });
    const solution = solutions.get(key);
    tasks.push({
      contest,
      year,
      round,
      problemUrl: problem.url,
      solutionUrl: solution ? solution.url : null,
    });
  }
  return tasks;
}

// ── SMT (official Stanford Math Tournament archive) ─────────────────────────
async function fetchSmtYearPage({ year, url, roundPrefix = '', includePs = false }) {
  const html = await fetchCached(url);
  const links = collectPdfLinks(html, url, includePs);
  const attempted = [];
  const tasks = linkedPdfTasks({
    contest: 'SMT',
    year,
    links,
    attempted,
    roundPrefix,
    skipPattern: /bibliography|results|scores|statistics|invitation|registration/i,
  });
  return { tasks, attempted };
}

async function fetchSmtDirectoryPair({ year, problemPath, solutionPath }) {
  const problemUrl = new URL(problemPath, 'https://sumo.stanford.edu/old/smt/').toString();
  const solutionUrl = new URL(solutionPath, 'https://sumo.stanford.edu/old/smt/').toString();
  const [problemHtml, solutionHtml] = await Promise.all([fetchCached(problemUrl), fetchCached(solutionUrl)]);
  const problems = collectPdfLinks(problemHtml, problemUrl, true);
  const solutions = collectPdfLinks(solutionHtml, solutionUrl, true);
  const solutionByKey = new Map(solutions.map((link) => [roundKeyFromHref(link.href), link]));
  const attempted = [];
  const tasks = [];
  const seen = new Set();
  for (const problem of problems) {
    const key = roundKeyFromHref(problem.href);
    if (!key || seen.has(key) || /bibliography|results/i.test(key)) continue;
    seen.add(key);
    const round = prettyRound(key);
    attempted.push({ year, round });
    const solution = solutionByKey.get(key);
    tasks.push({
      contest: 'SMT',
      year,
      round,
      problemUrl: problem.url,
      solutionUrl: solution ? solution.url : null,
    });
  }
  return { tasks, attempted };
}

function splitSmtSections(text) {
  const sections = new Map();
  let current = null;
  for (const line of cleanText(text).split('\n')) {
    const match = line.trim().match(/^(Advanced Topics|Algebra|Calculus|Geometry|General(?: Test)?|Team(?: Test)?)(?: Solutions)?$/i);
    if (match) {
      let key = match[1].toLowerCase().replace(/\s+test$/, '').trim();
      if (key === 'advanced topics') key = 'advanced';
      current = key;
      if (!sections.has(current)) sections.set(current, []);
      continue;
    }
    if (current) sections.get(current).push(line);
  }
  return sections;
}

async function fetchSmtConsolidatedYear(year, problemUrl, solutionUrl) {
  const [problemText, solutionText] = await Promise.all([pdfText(problemUrl), pdfText(solutionUrl)]);
  const problemSections = splitSmtSections(problemText);
  const solutionSections = splitSmtSections(solutionText);
  const attempted = [];
  const tasks = [];
  const names = { advanced: 'Advanced Topics', algebra: 'Algebra', calculus: 'Calculus', geometry: 'Geometry', general: 'General', team: 'Team' };
  for (const [key, lines] of problemSections) {
    const round = names[key] || prettyRound(key);
    attempted.push({ year, round });
    const solutionLines = solutionSections.get(key) || [];
    if (!lines.join('').trim()) continue;
    tasks.push({
      contest: 'SMT',
      year,
      round,
      problemUrl: `${problemUrl}?round=${key}`,
      problemTextOverride: lines.join('\n'),
      solutionTextOverride: solutionLines.join('\n'),
    });
  }
  return { tasks, attempted };
}

async function fetchSmt() {
  const attempted = [];
  const tasks = [];
  const add = (result) => {
    tasks.push(...result.tasks);
    attempted.push(...result.attempted);
  };
  const currentYears = [2011, 2012, 2013, 2014, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025];
  for (const year of currentYears) {
    add(await fetchSmtYearPage({ year, url: `https://www.stanfordmathtournament.org/past-tests/SMT/${year}` }));
  }
  for (const year of [2015, 2016]) {
    add(await fetchSmtYearPage({ year, url: `https://www.stanfordmathtournament.org/past-tests/ASMT/${year}`, roundPrefix: 'ASMT ' }));
  }
  for (const [year, path] of [[2002, '2002/'], [2004, '2004/'], [2006, '2006/'], [2007, '2007/']]) {
    add(await fetchSmtYearPage({ year, url: `https://sumo.stanford.edu/old/smt/${path}`, includePs: true }));
  }
  add(await fetchSmtDirectoryPair({ year: 2008, problemPath: '2008/Questions/', solutionPath: '2008/Solutions/' }));
  add(await fetchSmtDirectoryPair({ year: 2009, problemPath: '2009/Questions/', solutionPath: '2009/Solutions/' }));
  add(await fetchSmtDirectoryPair({ year: 2010, problemPath: '2010/Problems/', solutionPath: '2010/Solutions/' }));
  add(await fetchSmtConsolidatedYear(2000, 'https://sumo.stanford.edu/old/smt/2000/tests.pdf', 'https://sumo.stanford.edu/old/smt/2000/sols.pdf'));
  add(await fetchSmtConsolidatedYear(2001, 'https://sumo.stanford.edu/old/smt/2001/smt-questions.pdf', 'https://sumo.stanford.edu/old/smt/2001/smt-solutions.pdf'));
  for (const year of [1999, 2003, 2005, 2017]) {
    attempted.push({ year, round: 'All rounds (no papers in official archive)' });
  }
  const results = await mapLimit(tasks, 3, async (task) => {
    try {
      let records;
      if (task.problemTextOverride != null) {
        records = pairRound({
          contest: task.contest,
          year: task.year,
          round: task.round,
          sourceUrl: task.problemUrl,
          problemText: task.problemTextOverride,
          solutionText: task.solutionTextOverride,
        });
      } else {
        records = await parsePdfRound(task);
      }
      const pairs = records.filter((row) => row.statement && row.solution).length;
      console.log(`  SMT ${task.year} ${task.round}: ${pairs}/${records.length} pairs`);
      return { records, error: null };
    } catch (error) {
      console.log(`  SMT ${task.year} ${task.round}: ERROR ${error?.message || error}`);
      return { records: [], error: { year: task.year, round: task.round, url: task.problemUrl, message: error?.message || String(error) } };
    }
  });
  return {
    records: results.flatMap((row) => row.records || []),
    attempted,
    errors: results.map((row) => row.error).filter(Boolean),
  };
}

// ── BrUMO (official Brown University Math Olympiad archive) ─────────────────
async function fetchBrumo() {
  const base = 'https://www.brumo.org';
  const specs = [
    [2026, 'Individual A', '/s/individual-A.pdf', '/s/BrUMO-2026-Indiv-A-Solutions.pdf'],
    [2026, 'Individual B', '/s/individual-B.pdf', '/s/BrUMO-2026-Indiv-B-Solutions.pdf'],
    [2026, 'Team A', '/s/team-A.pdf', '/s/BrUMO-2026-Team-A-Solutions.pdf'],
    [2026, 'Team B', '/s/team-B.pdf', '/s/BrUMO-2026-Team-B-Solutions.pdf'],
    [2026, 'Mystery', '/s/mystery.pdf', '/s/BrUMO-2026-Redpoint-Solutions.pdf'],
    [2026, 'Guts', '/s/guts-acmp.pdf', '/s/BrUMO-2026-Guts-Solutions.pdf'],
    [2025, 'Individual', '/s/individual.pdf', '/s/individual-solutions.pdf'],
    [2025, 'Team', '/s/team.pdf', '/s/team-solutions.pdf'],
    [2025, 'Guts', '/s/guts.pdf', '/s/guts-solutions.pdf'],
  ];
  const attempted = [];
  const tasks = specs.map(([year, round, p, s]) => {
    attempted.push({ year, round });
    return { contest: 'BrUMO', year, round, problemUrl: base + p, solutionUrl: base + s };
  });
  const result = await runPdfTasks('BrUMO', tasks, 3);
  return { ...result, attempted };
}

// ── CUBRMC (official Big Red Math Competition archive) ──────────────────────
async function fetchCubrmc() {
  const base = 'https://www.bigredmathcomp.org/archive';
  const tasks = [];
  const attempted = [];
  for (const [year, round, problem, solution] of [
    [2026, 'Individual', 'assets/archive/Individual.pdf', null],
    [2026, 'Team', 'assets/archive/Team.pdf', null],
    [2026, 'Proof', 'assets/archive/Proof.pdf', null],
    [2025, 'Individual', 'assets/archive/Individual Round.pdf', null],
    [2025, 'Team', 'assets/archive/Team Round.pdf', null],
    [2025, 'Proof', 'assets/archive/Proof Round.pdf', null],
    [2024, 'Individual', 'assets/archive/2024-indiv.pdf', 'assets/archive/2024-indiv-sol.pdf'],
    [2024, 'Team', 'assets/archive/2024-team-round.pdf', 'assets/archive/2024-team-sol.pdf'],
    [2024, 'Proof', 'assets/archive/2024-proof.pdf', 'assets/archive/2024-proof-sol.pdf'],
  ]) {
    attempted.push({ year, round });
    tasks.push({
      contest: 'CUBRMC',
      year,
      round,
      problemUrl: new URL(problem, base).toString(),
      solutionUrl: solution ? new URL(solution, base).toString() : null,
    });
  }
  attempted.push({ year: 2023, round: 'All rounds (no question papers in official archive)' });
  const result = await runPdfTasks('CUBRMC', tasks, 2);
  return { ...result, attempted };
}

// ── LAMT (official LAMT archive) ────────────────────────────────────────────
async function fetchLamt() {
  const base = 'https://lamt.net/lamt2026/';
  const specs = [
    [2026, 'Shopping Round', 'Shopping Round.pdf', 'Shopping Round Solutions.pdf'],
    [2026, 'Algebra & Number Theory', 'AlgNT.pdf', 'AlgNT Solutions.pdf'],
    [2026, 'Combinatorics', 'Combo.pdf', 'Combo Solutions.pdf'],
    [2026, 'Geometry', 'Geo.pdf', 'Geo Solutions.pdf'],
    [2026, 'Guts', 'Guts.pdf', 'Guts Solutions.pdf'],
    [2026, 'Integration Bee', 'IntegrationBee2026.pdf', 'lamt26_intbee_qualSolns.pdf'],
  ];
  const attempted = [];
  const tasks = specs.map(([year, round, p, s]) => {
    attempted.push({ year, round });
    return {
      contest: 'LAMT',
      year,
      round,
      problemUrl: new URL(p, base).toString(),
      solutionUrl: new URL(s, base).toString(),
    };
  });
  const result = await runPdfTasks('LAMT', tasks, 2);
  return { ...result, attempted };
}

// ── SCMC (official USC SCMC Google Drive archive) ───────────────────────────
function parseScmcSolutionText(text, sessionLabel, year, problemViewUrl) {
  const cleaned = cleanText(text);
  const records = [];
  const roundRecords = new Map();
  const pushRecord = (slot, round, statement, solution) => {
    const anchor = new URL(problemViewUrl);
    anchor.hash = `${round.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-problem-${slot}`;
    const row = {
      contest: 'SCMC',
      year,
      round,
      slot,
      sourceUrl: anchor.toString(),
      statement: cleanText(statement),
      solution: cleanText(solution) || null,
      answer: null,
    };
    if (!row.statement) return;
    records.push(row);
    if (!roundRecords.has(round)) roundRecords.set(round, 0);
    roundRecords.set(round, roundRecords.get(round) + 1);
  };
  const sectionMap = new Map();
  const majorSectionMap = new Map();
  for (const line of cleaned.split('\n')) {
    const sub = line.trim().match(/^§\s*(\d+\.\d+)\s+(.+)$/);
    if (sub) sectionMap.set(sub[1], cleanText(sub[2]));
    const major = line.trim().match(/^§\s*(\d+)\s+([^\n]+)$/);
    if (major) majorSectionMap.set(major[1], cleanText(major[2]));
  }
  const detailed3 = [...cleaned.matchAll(/(?:^|\n)\s*Problem\s+(\d+\.\d+\.\d+)\.\s*/g)];
  const detailed2 = detailed3.length ? [] : [...cleaned.matchAll(/(?:^|\n)\s*Problem\s+(\d+\.\d+)\.\s*/g)];
  if (detailed3.length || detailed2.length) {
    const detailed = detailed3.length ? detailed3 : detailed2;
    const threeLevel = detailed3.length > 0;
    for (let i = 0; i < detailed.length; i += 1) {
      const match = detailed[i];
      const number = match[1];
      const start = match.index + match[0].length;
      const end = i + 1 < detailed.length ? detailed[i + 1].index : cleaned.length;
      const body = cleaned.slice(start, end);
      const escaped = number.replace(/\./g, '\\.');
      const solutionMatch = body.match(new RegExp(`(?:^|\\n)\\s*Solution\\s+${escaped}\\.\\s*`));
      if (!solutionMatch) continue;
      const statement = stripProposedBy(body.slice(0, solutionMatch.index));
      const solution = body.slice(solutionMatch.index + solutionMatch[0].length);
      const parts = number.split('.');
      const prefix = threeLevel ? parts.slice(0, 2).join('.') : parts[0];
      const roundTitle = (threeLevel ? sectionMap.get(prefix) : majorSectionMap.get(prefix)) || `Round ${prefix}`;
      const round = `${sessionLabel} — ${roundTitle}`;
      const slot = Number(threeLevel ? parts[2] : parts[1]);
      pushRecord(Number.isFinite(slot) ? slot : i + 1, round, statement, solution);
    }
    return records;
  }
  const simple = [...cleaned.matchAll(/(?:^|\n)\s*Problem\s+(\d+)(?:,\s*proposed by[^\n]*)?\.?\s*/g)];
  for (let i = 0; i < simple.length; i += 1) {
    const match = simple[i];
    const number = match[1];
    const start = match.index + match[0].length;
    const end = i + 1 < simple.length ? simple[i + 1].index : cleaned.length;
    const body = cleaned.slice(start, end);
    const numbered = body.match(new RegExp(`(?:^|\\n)\\s*Solution\\s+${number}\\.\\s*`));
    const bare = numbered ? null : body.match(/(?:^|\n)\s*Solution\b\s*/);
    const solutionMatch = numbered || bare;
    if (!solutionMatch) continue;
    const statement = stripProposedBy(body.slice(0, solutionMatch.index));
    const solution = body.slice(solutionMatch.index + solutionMatch[0].length);
    const round = `${sessionLabel} — Full Exam`;
    pushRecord(Number(number), round, statement, solution);
  }
  return records;
}

async function fetchScmc() {
  const drive = (id) => `https://drive.google.com/uc?export=download&id=${id}`;
  const specs = [
    [2023, 'SCMC I (Spring 2023)', '1t_5dujHHIJUvhy0NxF2z3sIXa9aZwXn-', '1KQ-8J-YDTS64vFkDjqMUGkX0sTUhItcT'],
    [2023, 'SCMC II (Fall 2023)', '1wuRZbvHEEMAcDbgoFmgHf0UcUEDGcHKH', '1QiJTP4g9_SgQQ-qgMtXccmnHk8ARHuzf'],
    [2024, 'SCMC III (Spring 2024)', '1UTrhUhGJgq_AnhqCgA0AzdtOnj_-zSey', '1eVZpr2hwk0uhGNhKW52d1NtZAUb3GJov'],
    [2024, 'SCMC IV (Fall 2024)', '1cxd9BMipLX6Wz9RzeOGqp-L5y4kA3VlR', '1yZ0s7Nh2xo9tb619wQrDcy1Zu1MNPBmw'],
    [2025, 'SCMC V (Spring 2025)', '1f_QI_U3iip--oyRnggvLf-Wt2W9yvquL', '1Y9V9jBLalOqJjbH3Ljll85RjYmYuopYH'],
    [2025, 'SCMC VI (Fall 2025)', '1twNTHqZWNgNjz_FksblrkAd8dFgIT92z', '1EequLZSE7otioZwIC3Pka6jd_HaN7Gn9'],
    [2026, 'SCMC VII (Spring 2026)', '1HYbSW7b6uVSKSLAv5kHA-Tf2xvkWIQCz', '1zeeeILhNnY8xTRZ_X8ZaEVI8iw8UV2s-'],
    [2026, 'SCMC VIII (Fall 2026)', '12_S7a69Uqh9nlIauBSPTtwODSUJvWRKI', '1PHtidFT7MKfWmPF34IdkLJ_7P4IMuX2b'],
  ];
  const records = [];
  const attempted = [];
  const errors = [];
  for (const [year, sessionLabel, problemId, solutionId] of specs) {
    try {
      const solutionText = await pdfText(drive(solutionId));
      const parsed = parseScmcSolutionText(solutionText, sessionLabel, year, `https://drive.google.com/file/d/${problemId}/view`);
      for (const row of parsed) records.push(row);
      const rounds = [...new Set(parsed.map((row) => row.round))];
      if (rounds.length) {
        for (const round of rounds) attempted.push({ year, round });
      } else {
        attempted.push({ year, round: `${sessionLabel} — Full Exam` });
      }
      const pairs = parsed.filter((row) => row.statement && row.solution).length;
      console.log(`  SCMC ${year} ${sessionLabel}: ${pairs}/${parsed.length} pairs`);
    } catch (error) {
      console.log(`  SCMC ${year} ${sessionLabel}: ERROR ${error?.message || error}`);
      errors.push({ year, round: sessionLabel, url: drive(solutionId), message: error?.message || String(error) });
    }
  }
  return { records, attempted, errors };
}

// ── CMIMC (official CMIMC archive) ──────────────────────────────────────────
async function fetchCmimc() {
  const url = 'https://cmimc.com/archive';
  const html = await fetchCached(url);
  const attempted = [];
  const tasks = [];
  const sections = [...html.matchAll(/<h2[^>]*>([^<]+)<\/h2>([\s\S]*?)(?=<h2|$)/gi)];
  for (const section of sections) {
    const title = cleanText(section[1]);
    const yearMatch = title.match(/^CMIMC\s+(\d{4})$/i);
    if (!yearMatch) continue;
    const year = Number(yearMatch[1]);
    const links = collectPdfLinks(section[2], url);
    let pending = null;
    const flush = () => {
      if (!pending) return;
      const key = roundKeyFromHref(pending.href) || 'round';
      const round = prettyRound(key.replace(new RegExp(`\\b${year}\\b`, 'g'), '').replace(/cmimc/gi, '').trim());
      attempted.push({ year, round });
      tasks.push({
        contest: 'CMIMC',
        year,
        round,
        problemUrl: pending.url,
        solutionUrl: null,
        parser: year === 2016 && /^Power$/i.test(round) ? 'cmimc2016Power' : null,
      });
      pending = null;
    };
    for (const link of links) {
      const sol = isSolutionFile(link.href) || /^solutions?$/i.test(link.text);
      if (!sol) {
        flush();
        pending = link;
      } else if (pending) {
        const key = roundKeyFromHref(pending.href) || 'round';
        const round = prettyRound(key.replace(new RegExp(`\\b${year}\\b`, 'g'), '').replace(/cmimc/gi, '').trim());
        attempted.push({ year, round });
        tasks.push({
          contest: 'CMIMC',
          year,
          round,
          problemUrl: pending.url,
          solutionUrl: link.url,
          parser: year === 2016 && /^Power$/i.test(round) ? 'cmimc2016Power' : null,
        });
        pending = null;
      }
    }
    flush();
  }
  const result = await runPdfTasks('CMIMC', tasks, 3);
  return { ...result, attempted };
}

// ── CMM (official Caltech Math Meet archive) ────────────────────────────────
async function fetchCmm() {
  const indexUrl = 'https://caltechmathmeet.org/problems/';
  const indexHtml = await fetchCached(indexUrl);
  const slugs = [...new Set([...indexHtml.matchAll(/href="\/problems\/([^"\/]+)\/"/g)].map((m) => m[1]))];
  const attempted = [];
  const tasks = [];
  for (const slug of slugs) {
    const yearMatch = slug.match(/(\d{4})/);
    if (!yearMatch) continue;
    const year = Number(yearMatch[1]);
    const seasonMatch = slug.match(/-(winter|spring|fall)$/i);
    const seasonPrefix = seasonMatch ? `${seasonMatch[1][0].toUpperCase()}${seasonMatch[1].slice(1).toLowerCase()} ` : '';
    const roundName = (key) => `${seasonPrefix}${prettyRound(key)}`;
    const pageUrl = `https://caltechmathmeet.org/problems/${slug}/`;
    let html;
    try {
      html = await fetchCached(pageUrl);
    } catch (error) {
      continue;
    }
    const headings = ['Tests', 'Solutions', 'Integration Bee Qualifying Test', 'Finals', 'Ceremonies'];
    const anchors = [...html.matchAll(/<a[^>]*href="([^"]+\.pdf)"[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => ({
      index: m.index,
      url: new URL(m[1], pageUrl).toString(),
      text: cleanText(decodeHtml(m[2].replace(/<[^>]+>/g, ' '))),
    }));
    const headingPositions = [];
    for (const heading of headings) {
      const re = new RegExp(`>${heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}<`, 'i');
      const match = re.exec(html);
      if (match) headingPositions.push({ heading, index: match.index });
    }
    headingPositions.sort((a, b) => a.index - b.index);
    const sectionOf = (index) => {
      let current = 'Tests';
      for (const item of headingPositions) {
        if (item.index < index) current = item.heading;
        else break;
      }
      return current;
    };
    const testProblems = new Map();
    const testSolutions = new Map();
    const others = new Map();
    for (const anchor of anchors) {
      const section = sectionOf(anchor.index);
      if (section === 'Ceremonies') continue;
      if (section === 'Tests' || section === 'Solutions') {
        const label = anchor.text.replace(/\b(?:round|test)$/i, '').trim() || anchor.text;
        const key = label.toLowerCase();
        if (/answer/i.test(anchor.text) && !/solution/i.test(anchor.text)) continue;
        if (section === 'Solutions') {
          if (!testSolutions.has(key)) testSolutions.set(key, anchor);
        } else if (!testProblems.has(key)) {
          testProblems.set(key, anchor);
        }
      } else {
        const key = section === 'Integration Bee Qualifying Test' ? 'Integration Bee Qualifying Test' : section;
        if (!others.has(key)) others.set(key, []);
        others.get(key).push(anchor);
      }
    }
    for (const [key, problem] of testProblems) {
      const round = roundName(key);
      attempted.push({ year, round });
      let solution = testSolutions.get(key);
      let solutionSection = null;
      if (!solution) {
        for (const [solutionKey, candidate] of testSolutions) {
          const parts = solutionKey.replace(/\brounds?\b/g, '').split(/\s*(?:&|and)\s*/i).map((part) => part.trim()).filter(Boolean);
          if (parts.length > 1 && parts.some((part) => key === part || key.includes(part) || part.includes(key))) {
            solution = candidate;
            solutionSection = `${prettyRound(key)} Round`;
            break;
          }
        }
      }
      tasks.push({
        contest: 'CMM',
        year,
        round,
        problemUrl: problem.url,
        solutionUrl: solution ? solution.url : null,
        solutionSection,
      });
    }
    for (const [key, anchorsForSection] of others) {
      let pending = null;
      for (const anchor of anchorsForSection) {
        if (/problem/i.test(anchor.text) || !/solution/i.test(anchor.text)) {
          if (pending) {
            attempted.push({ year, round: `${roundName(key)} A` });
            tasks.push({ contest: 'CMM', year, round: `${roundName(key)} A`, problemUrl: pending.url, solutionUrl: null });
            pending = null;
          }
          pending = anchor;
        } else if (pending) {
          const round = roundName(key);
          attempted.push({ year, round });
          tasks.push({ contest: 'CMM', year, round, problemUrl: pending.url, solutionUrl: anchor.url });
          pending = null;
        }
      }
      if (pending) {
        attempted.push({ year, round: roundName(key) });
        tasks.push({ contest: 'CMM', year, round: roundName(key), problemUrl: pending.url, solutionUrl: null });
      }
    }
  }
  const result = await runPdfTasks('CMM', tasks, 2);
  return { ...result, attempted };
}

// ── JHMT (official Johns Hopkins archive; public 2025 Drive ZIPs) ───────────
async function fetchJhmt() {
  const attempted = [];
  const tasks = [];
  const errors = [];
  try {
    await fetchCached('https://math.jhu.edu/~mathclub/archive.html');
  } catch (error) {
    errors.push({ year: null, round: 'Archive index', url: 'https://math.jhu.edu/~mathclub/archive.html', message: error?.message || String(error) });
  }
  for (let year = 2005; year <= 2024; year += 1) {
    attempted.push({ year, round: 'All rounds (official JHU archive blocked/gated)' });
  }
  const zipDir = resolve(WORK_DIR, 'jhmt-zips');
  mkdirSync(zipDir, { recursive: true });
  const zips = [
    { id: '1aYbEtmahRHD3lQMkrTuSfcxPz-XYvRht', year: 2025, label: 'Homewood' },
    { id: '1YPpIwynzxwvCEZ7KbZPm3k8bfBpPoJeW', year: 2025, label: 'China rerun' },
  ];
  for (const zip of zips) {
    try {
      const zipPath = resolve(zipDir, `${zip.id}.zip`);
      if (!existsSync(zipPath)) {
        const buffer = await fetchCached(`https://drive.google.com/uc?export=download&id=${zip.id}`, { binary: true, timeoutMs: 60000 });
        writeFileSync(zipPath, buffer);
      }
      const outDir = resolve(zipDir, zip.id);
      mkdirSync(outDir, { recursive: true });
      await execFileAsync('unzip', ['-o', zipPath, '-d', outDir], { timeout: 60000 });
      const files = [];
      const walk = (dir) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = resolve(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (/\.pdf$/i.test(entry.name)) files.push(full);
        }
      };
      walk(outDir);
      const find = (re) => files.find((file) => re.test(file));
      const pairs = [];
      if (zip.label === 'Homewood') {
        for (const [prefix, round] of [['MS Relay', 'Middle School Relay'], ['MS Indiv', 'Middle School Individual'], ['HS Relay', 'High School Relay'], ['HS Indiv', 'High School Individual']]) {
          const problem = find(new RegExp(`${prefix} Questions\.pdf$`, 'i'));
          const solution = find(new RegExp(`${prefix} Solutions\.pdf$`, 'i'));
          if (problem) pairs.push([round, problem, solution || null]);
        }
      } else {
        for (const [prefix, round] of [
          ['MS Individual', 'MS Individual'],
          ['HS Individual', 'HS Individual'],
          ['MS Theme', 'MS Theme'],
          ['HS Power', 'HS Power'],
        ]) {
          const tag = prefix.toLowerCase().split(' ')[0] + '-' + prefix.toLowerCase().split(' ')[1];
          const problem = find(new RegExp(`${tag.replace('-', '-')}-problems\.pdf$`, 'i'));
          const solution = find(new RegExp(`${tag}-solutions\.pdf$`, 'i'));
          if (problem) pairs.push([round, problem, solution || null]);
        }
        const hsRelaySolution = find(/hs-relay-solutions\.pdf$/i);
        const msRelaySolution = find(/ms-relay-solutions\.pdf$/i);
        if (hsRelaySolution) pairs.push(['HS Relay', null, hsRelaySolution]);
        if (msRelaySolution) pairs.push(['MS Relay', null, msRelaySolution]);
      }
      for (const [roundName, problemPath, solutionPath] of pairs) {
        attempted.push({ year: zip.year, round: `${zip.label} — ${roundName}` });
        try {
          const [problemText, solutionText] = await Promise.all([
            problemPath ? localPdfText(problemPath) : Promise.resolve(''),
            solutionPath ? localPdfText(solutionPath) : Promise.resolve(''),
          ]);
          const records = pairRound({
            contest: 'JHMT',
            year: zip.year,
            round: `${zip.label} — ${roundName}`,
            sourceUrl: `https://drive.google.com/file/d/${zip.id}/view?round=${encodeURIComponent(roundName)}`,
            problemText,
            solutionText,
          });
          tasks.push({ records });
        } catch (error) {
          errors.push({ year: zip.year, round: `${zip.label} — ${roundName}`, message: error?.message || String(error) });
        }
      }
    } catch (error) {
      errors.push({ year: zip.year, round: `${zip.label} ZIP`, message: error?.message || String(error) });
    }
  }
  return { records: tasks.flatMap((row) => row.records || []), attempted, errors };
}

const ADAPTERS = {
  aime: fetchAime,
  hmmt: fetchHmmt,
  bmt: fetchBmt,
  smt: fetchSmt,
  brumo: fetchBrumo,
  cubrmc: fetchCubrmc,
  lamt: fetchLamt,
  scmc: fetchScmc,
  cmimc: fetchCmimc,
  cmm: fetchCmm,
  jhmt: fetchJhmt,
};

function loadServerEnv() {
  const envPath = resolve(ROOT, 'server/.env');
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    const key = match[1];
    let value = match[2];
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

async function seedContests(contests) {
  loadServerEnv();
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set (expected in server/.env).');
  const corpusMod = await import(pathToFileURL(resolve(ROOT, 'server/src/lib/externalCorpus.js')).href);
  const taggerMod = await import(pathToFileURL(resolve(ROOT, 'server/src/lib/problemTechniqueTagger.js')).href);
  const dbMod = await import(pathToFileURL(resolve(ROOT, 'server/src/lib/db.js')).href);
  const db = dbMod.privilegedDb;
  const rows = [];
  const seenUrls = new Map();
  for (const contest of contests) {
    const path = resolve(OUT_DIR, `${contest}.json`);
    if (!existsSync(path)) throw new Error(`Missing archive output: ${path}`);
    const archive = JSON.parse(readFileSync(path, 'utf8'));
    const pairs = archive.records.filter((row) => row.statement && row.solution);
    for (let index = 0; index < pairs.length; index += 1) {
      const normalized = corpusMod.normalizeExternalProblemRecord(pairs[index], index);
      if (seenUrls.has(normalized.sourceUrl)) {
        throw new Error(`Duplicate sourceUrl: ${normalized.sourceUrl} (${seenUrls.get(normalized.sourceUrl)} and ${contest})`);
      }
      seenUrls.set(normalized.sourceUrl, contest);
      const tagged = await taggerMod.tagExternalProblemRecord(normalized, { useModel: false });
      rows.push({
        contest: tagged.contest,
        year: tagged.year,
        round: tagged.round,
        slot: tagged.slot,
        sourceUrl: tagged.sourceUrl,
        eloAnchor: tagged.eloAnchor,
        statement: tagged.statement,
        answer: tagged.answer,
        solution: tagged.solution,
        abstractCore: tagged.abstractCore,
        keyMechanism: tagged.keyMechanism,
        techniqueTags: tagged.techniqueTags,
        solutionStepCount: tagged.solutionStepCount,
        computationalHeaviness: tagged.computationalHeaviness,
      });
    }
  }
  const contestNames = [...new Set(rows.map((row) => row.contest))];
  let pruned = 0;
  for (const contest of contestNames) {
    const keep = new Set(rows.filter((row) => row.contest === contest).map((row) => row.sourceUrl));
    const existing = await db.externalProblem.findMany({ where: { contest }, select: { id: true, sourceUrl: true } });
    const staleIds = existing.filter((row) => !keep.has(row.sourceUrl)).map((row) => row.id);
    for (let i = 0; i < staleIds.length; i += 200) {
      const result = await db.externalProblem.deleteMany({ where: { id: { in: staleIds.slice(i, i + 200) } } });
      pruned += result.count;
    }
  }
  if (pruned) console.log(`Pruned ${pruned} stale ExternalProblem rows not in the current archive outputs.`);
  console.log(`Seeding ${rows.length} normalized problem+solution pairs into ExternalProblem...`);
  const batchSize = 50;
  let done = 0;
  for (let start = 0; start < rows.length; start += batchSize) {
    const batch = rows.slice(start, start + batchSize);
    await db.$transaction(
      batch.map((row) =>
        db.externalProblem.upsert({
          where: { sourceUrl: row.sourceUrl },
          create: row,
          update: row,
        })
      )
    );
    done += batch.length;
    if (done % 1000 < batchSize) console.log(`  seeded ${done}/${rows.length}`);
  }
  const total = await db.externalProblem.count();
  const withSolution = await db.externalProblem.count({ where: { solution: { not: null } } });
  const grouped = await db.externalProblem.groupBy({ by: ['contest'], _count: { _all: true } });
  const byContest = Object.fromEntries(grouped.map((row) => [row.contest, row._count._all]).sort(([a], [b]) => a.localeCompare(b)));
  console.log(JSON.stringify({ seeded: rows.length, dbTotal: total, dbWithSolution: withSolution, byContest }, null, 2));
  await db.$disconnect();
}

async function main() {
  const argv = process.argv.slice(2);
  const options = { contest: '', all: false, limit: null, seed: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--all') options.all = true;
    else if (arg === '--contest') options.contest = String(argv[++i] || '').toLowerCase();
    else if (arg === '--limit') options.limit = Number(argv[++i]);
    else if (arg === '--seed') options.seed = true;
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/seed-contest-archives.ts --contest <name>|--all [--limit N] [--seed]');
      return;
    }
  }
  const contests = options.all ? Object.keys(ADAPTERS) : [options.contest].filter(Boolean);
  if (!contests.length) throw new Error('Pass --contest <name> or --all.');
  for (const contest of contests) {
    const adapter = ADAPTERS[contest];
    if (!adapter) throw new Error(`Unknown contest adapter: ${contest}`);
    console.log(`\n=== ${contest} ===`);
    const { records, attempted = [], errors = [] } = await adapter({ limit: options.limit });
    const cleaned = cleanRecords(records);
    const summary = summarize(contest, cleaned, attempted, errors);
    writeFileSync(resolve(OUT_DIR, `${contest}.json`), JSON.stringify({ summary, records: cleaned }, null, 2));
    console.log(JSON.stringify(summary, null, 2));
  }
  if (options.seed) await seedContests(contests);
}

main().catch((error) => {
  console.error(error?.stack || error);
  process.exitCode = 1;
});
