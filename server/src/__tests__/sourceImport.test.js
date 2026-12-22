import { describe, expect, it } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import {
  extractPdfText,
  parseProblemIds,
  parseTexProblem,
  parseZipProblems,
  readZipEntries,
  splitTexProblems,
} from '../lib/sourceImport.js';

/* Build a real ZIP in memory: one deflated file per entry. */
const makeZip = (files) => {
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBytes = Buffer.from(name, 'utf8');
    const raw = Buffer.from(content, 'utf8');
    const packed = deflateRawSync(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, packed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);

    offset += 30 + nameBytes.length + packed.length;
  }

  const localBytes = Buffer.concat(locals);
  const centralBytes = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(centralBytes.length, 12);
  end.writeUInt32LE(localBytes.length, 16);

  return Buffer.concat([localBytes, centralBytes, end]);
};

describe('TeX source import', () => {
  it('keeps the authored source verbatim', () => {
    const source = '  Let $n$ be odd.\n\nProve that $n^2$ is odd.  ';
    const problem = parseTexProblem(source, { fileName: 'odd.tex' });
    expect(problem.latex).toBe('Let $n$ be odd.\n\nProve that $n^2$ is odd.');
    expect(problem.topics).toEqual(['Imported']);
    expect(problem.difficulty).toBe(5);
    expect(problem.sourceFile).toBe('odd.tex');
  });

  it('pulls metadata commands out of the statement', () => {
    const problem = parseTexProblem(
      '\\tags{Algebra, Number Theory}\\difficulty{8}\\answer{7}\\solution{Count them.}\nFind $x$.',
      { fileName: 'meta.tex' }
    );
    expect(problem.topics).toEqual(['Algebra', 'Number Theory']);
    expect(problem.difficulty).toBe(8);
    expect(problem.answer).toBe('7');
    expect(problem.solution).toBe('Count them.');
    expect(problem.latex).toBe('Find $x$.');
  });

  it('keeps nested braces in metadata values and removes the whole command', () => {
    const problem = parseTexProblem(
      '\\tags{Algebra}\\answer{\\frac{1}{2}}\\solution{Since \\frac{1}{2} works, done.}\nFind $x$.',
      { fileName: 'nested.tex' }
    );
    expect(problem.answer).toBe('\\frac{1}{2}');
    expect(problem.solution).toBe('Since \\frac{1}{2} works, done.');
    expect(problem.latex).toBe('Find $x$.');
  });

  it('splits multiple problem blocks and honors block options', () => {
    const problems = splitTexProblems(
      [
        '\\documentclass{article}',
        '\\begin{problem}[tags=Geometry, difficulty=7]',
        'Find the area.',
        '\\end{problem}',
        '\\begin{problem}',
        'Find the perimeter.',
        '\\end{problem}',
      ].join('\n'),
      { fileName: 'pack.tex' }
    );
    expect(problems).toHaveLength(2);
    expect(problems[0].latex).toBe('Find the area.');
    expect(problems[0].topics).toEqual(['Geometry']);
    expect(problems[0].difficulty).toBe(7);
    expect(problems[1].latex).toBe('Find the perimeter.');
  });

  it('rejects a paper with no problem blocks instead of copying its preamble', () => {
    expect(() =>
      splitTexProblems('\\documentclass{article}\\begin{document}\\problem{TW-0001}\\end{document}', {
        fileName: 'paper.tex',
      })
    ).toThrow(/paper, not a problem source/i);
  });
});

describe('ZIP source import', () => {
  it('reads exact file contents', () => {
    const zip = makeZip({ 'a.tex': 'Problem A', 'b.tex': 'Problem B' });
    const entries = readZipEntries(zip);
    expect(entries.map((entry) => entry.name)).toEqual(['a.tex', 'b.tex']);
    expect(entries[1].content.toString()).toBe('Problem B');
  });

  it('imports one problem per TeX file and ignores other files', () => {
    const zip = makeZip({
      'round1/one.tex': 'First statement',
      'round1/two.tex': '\\tags{Algebra}\nSecond statement',
      'notes.md': 'ignore me',
    });
    const problems = parseZipProblems(zip);
    expect(problems).toHaveLength(2);
    expect(problems[0].sourceFile).toBe('round1/one.tex');
    expect(problems[1].topics).toEqual(['Algebra']);
  });

  it('rejects a ZIP with no TeX files', () => {
    expect(() => parseZipProblems(makeZip({ 'readme.md': 'nothing' }))).toThrow(/no \.tex files/i);
  });
});

describe('PDF bank-first parsing', () => {
  it('finds printed problem IDs in reading order and deduplicates', () => {
    const text = 'P-101 ... TW-0007 ... P-101 ... 3-4-5 ... I-0002';
    expect(parseProblemIds(text)).toEqual(['P-101', 'TW-0007', 'I-0002']);
  });

  it('returns no IDs for prose alone', () => {
    expect(parseProblemIds('Find all integers n such that n divides 24.')).toEqual([]);
  });

  it('reports a missing pdftotext binary as an actionable 503', async () => {
    await expect(
      extractPdfText(Buffer.from('%PDF-1.4'), { bin: 'definitely-not-pdftotext' })
    ).rejects.toMatchObject({ statusCode: 503, code: 'PDF_TEXT_UNAVAILABLE' });
  });
});
