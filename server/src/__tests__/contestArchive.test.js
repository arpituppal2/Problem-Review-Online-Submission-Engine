// Contest archive parsing and polite manifest fetching.
import { describe, it, expect, vi } from 'vitest';
import {
  htmlToText,
  parseContestText,
  parseContestHtml,
  parseContestLatex,
  mergeProblemAndSolutionSets,
  buildContestRecords,
  parseContestArchive,
} from '../lib/contestArchiveParser.js';
import {
  normalizeContestManifest,
  parseRobotsTxt,
  isAllowedByRobots,
  fetchContestUrl,
  collectContestArchive,
} from '../lib/contestArchiveFetcher.js';

const base = {
  contest: 'Example Olympiad',
  year: 2025,
  round: 'Round 1',
  sourceUrl: 'https://example.org/contest/2025/round-1/problems',
};

describe('contest archive parser', () => {
  it('parses combined HTML problem and solution sections', () => {
    const html = `
      <html><body>
        <h2>Problem 1</h2>
        <p>Find the remainder when $3^{100}$ is divided by $7$.</p>
        <h2>Solution 1</h2>
        <p>Use the multiplicative order modulo 7.</p>
        <p>Answer: 4</p>
        <h2>Problem 2</h2>
        <p>How many positive divisors does 12 have?</p>
        <h2>Solution 2</h2>
        <p>The divisors are 1, 2, 3, 4, 6 and 12.</p>
        <p>Answer: 6</p>
      </body></html>`;
    const records = parseContestHtml(html, base);
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      slot: 1,
      answer: '4',
      statement: expect.stringContaining('remainder'),
      solution: expect.stringContaining('multiplicative order'),
    });
    expect(records[1].slot).toBe(2);
    expect(records[1].answer).toBe('6');
  });

  it('parses combined numbered problems with inline solutions', () => {
    const records = parseContestText(
      '1. Find x.\nSolution. x=1.\nAnswer: 1\n2. Find y.\nSolution. y=2.\nAnswer: 2'
    );
    expect(records).toEqual([
      { slot: 1, statement: 'Find x.', solution: 'x=1.', answer: '1' },
      { slot: 2, statement: 'Find y.', solution: 'y=2.', answer: '2' },
    ]);
  });

  it('parses ordered HTML lists and LaTeX item lists', () => {
    const htmlRecords = parseContestHtml('<ol><li>Find x.</li><li>Find y.</li></ol>', base);
    expect(htmlRecords.map((row) => row.statement)).toEqual(['Find x.', 'Find y.']);
    const texRecords = parseContestLatex(
      '\\begin{enumerate}\n\\item Find x.\n\\item Find y.\n\\end{enumerate}',
      base
    );
    expect(texRecords.map((row) => row.statement)).toEqual(['Find x.', 'Find y.']);
  });

  it('pairs separate problem and solution sets by slot', () => {
    const problems = parseContestText(
      'Problem 1\nFind x.\n\nProblem 2\nFind y.',
      { defaultSection: 'statement' }
    );
    const solutions = parseContestText(
      'Solution 1\nx = 1.\nAnswer: 1\n\nSolution 2\ny = 2.\nAnswer: 2',
      { defaultSection: 'solution' }
    );
    const merged = mergeProblemAndSolutionSets(problems, solutions);
    expect(merged).toEqual([
      { slot: 1, statement: 'Find x.', solution: 'x = 1.', answer: '1' },
      { slot: 2, statement: 'Find y.', solution: 'y = 2.', answer: '2' },
    ]);
  });

  it('parses LaTeX problem and solution environments', () => {
    const tex = `
      \\begin{problem}
      Find the sum of the roots of $x^2-5x+6$.
      \\end{problem}
      \\begin{solution}
      By Vieta's formulas the sum is $5$.
      \\end{solution}
      \\begin{answer}
      5
      \\end{answer}`;
    const records = parseContestLatex(tex, base);
    expect(records).toHaveLength(1);
    expect(records[0].statement).toContain('sum of the roots');
    expect(records[0].solution).toContain("Vieta's formulas");
    expect(records[0].answer).toBe('5');
  });

  it('builds records with unique sourceUrl anchors and validates metadata', () => {
    const records = buildContestRecords({
      ...base,
      text: 'Problem 1\nFind x.\nProblem 2\nFind y.',
    });
    expect(records.map((row) => row.sourceUrl)).toEqual([
      'https://example.org/contest/2025/round-1/problems#problem-1',
      'https://example.org/contest/2025/round-1/problems#problem-2',
    ]);
    expect(() => buildContestRecords({ ...base, contest: '', text: 'Problem 1\nx' })).toThrow(
      'contest is required'
    );
    expect(() => buildContestRecords({ ...base, year: 99, text: 'Problem 1\nx' })).toThrow(
      'four-digit contest year'
    );
    expect(() => buildContestRecords({ ...base, sourceUrl: 'ftp://example.org/x', text: 'Problem 1\nx' })).toThrow(
      'http or https'
    );
  });

  it('parses plain text and HTML through parseContestArchive', async () => {
    const textRecords = await parseContestArchive('Problem 1\nFind x.\nSolution 1\nx=1.', {
      ...base,
      format: 'text',
    });
    expect(textRecords[0].statement).toBe('Find x.');
    expect(textRecords[0].solution).toBe('x=1.');
    const htmlRecords = await parseContestArchive('<h2>Problem 1</h2><p>Find z.</p>', {
      ...base,
      format: 'html',
    });
    expect(htmlRecords[0].statement).toBe('Find z.');
    expect(htmlToText('<p>Hello&nbsp;world</p>')).toBe('Hello world');
  });
});

describe('contest archive fetcher', () => {
  it('validates manifests and normalizes formats', () => {
    const manifest = normalizeContestManifest({
      sources: [
        {
          contest: 'Example Olympiad',
          year: 2025,
          round: 'Round 1',
          format: 'pdf',
          problemUrl: 'https://example.org/problems.pdf',
          solutionUrl: 'https://example.org/solutions.pdf',
          allowedHosts: ['example.org'],
        },
      ],
    });
    expect(manifest.sources[0]).toMatchObject({
      contest: 'Example Olympiad',
      year: 2025,
      round: 'Round 1',
      format: 'pdf',
      problemUrl: 'https://example.org/problems.pdf',
      solutionUrl: 'https://example.org/solutions.pdf',
      sourceUrl: 'https://example.org/problems.pdf',
      allowedHosts: ['example.org'],
    });
    expect(() => normalizeContestManifest({ sources: [] })).toThrow('no sources');
    expect(() =>
      normalizeContestManifest({
        sources: [{ contest: 'X', year: 2025, round: 'R', problemUrl: 'https://example.org/p', format: 'docx' }],
      })
    ).toThrow('Unsupported contest source format');
  });

  it('parses robots.txt and applies longest-match rules', () => {
    const robots = `
      User-agent: *
      Disallow: /private/
      Allow: /private/public/
      Disallow: /secret
    `;
    expect(parseRobotsTxt(robots)).toHaveLength(1);
    expect(isAllowedByRobots(robots, '/contest/2025')).toBe(true);
    expect(isAllowedByRobots(robots, '/private/page')).toBe(false);
    expect(isAllowedByRobots(robots, '/private/public/page')).toBe(true);
    expect(isAllowedByRobots(robots, '/secret/page')).toBe(false);
  });

  it('refuses a URL disallowed by robots.txt before fetching it', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).endsWith('/robots.txt')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'text/plain' }),
          text: async () => 'User-agent: *\nDisallow: /private/',
        };
      }
      throw new Error('page fetch should not run');
    });
    await expect(
      fetchContestUrl('https://example.org/private/page', { fetchImpl })
    ).rejects.toMatchObject({ code: 'ROBOTS_DISALLOWED' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('collects problem and solution pages with provenance and continues after errors', async () => {
    const pages = {
      'https://example.org/problems': '<h2>Problem 1</h2><p>Find x.</p><h2>Problem 2</h2><p>Find y.</p>',
      'https://example.org/solutions': '<h2>Solution 1</h2><p>x=1.</p><p>Answer: 1</p><h2>Solution 2</h2><p>y=2.</p><p>Answer: 2</p>',
    };
    const sleepImpl = vi.fn(async () => {});
    const fetchImpl = vi.fn(async (url) => {
      const key = String(url);
      if (key.endsWith('/robots.txt')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'text/plain' }),
          text: async () => 'User-agent: *\nAllow: /',
        };
      }
      if (!pages[key]) {
        return {
          ok: false,
          status: 404,
          headers: new Headers(),
          arrayBuffer: async () => new ArrayBuffer(0),
        };
      }
      const body = pages[key];
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'text/html', 'content-length': String(body.length) }),
        arrayBuffer: async () => new TextEncoder().encode(body).buffer,
        text: async () => body,
      };
    });
    const result = await collectContestArchive(
      {
        sources: [
          {
            contest: 'Example Olympiad',
            year: 2025,
            round: 'Round 1',
            format: 'html',
            problemUrl: 'https://example.org/problems',
            solutionUrl: 'https://example.org/solutions',
            allowedHosts: ['example.org'],
          },
          {
            contest: 'Broken Contest',
            year: 2025,
            round: 'Round 1',
            format: 'html',
            problemUrl: 'https://example.org/missing',
            allowedHosts: ['example.org'],
          },
        ],
      },
      { fetchImpl, delayMs: 10, sleepImpl }
    );
    expect(sleepImpl.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(result.records).toHaveLength(2);
    expect(result.records[0]).toMatchObject({
      contest: 'Example Olympiad',
      year: 2025,
      round: 'Round 1',
      slot: 1,
      statement: 'Find x.',
      solution: 'x=1.',
      answer: '1',
      sourceUrl: 'https://example.org/problems#problem-1',
    });
    expect(result.records[1].sourceUrl).toBe('https://example.org/problems#problem-2');
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].source).toContain('Broken Contest');
  });

  it('collects a single combined page and anchors each problem', async () => {
    const html = '<h2>Problem 1</h2><p>Find x.</p><h2>Solution 1</h2><p>x=1.</p><p>Answer: 1</p>';
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).endsWith('/robots.txt')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'text/plain' }),
          text: async () => 'User-agent: *\nAllow: /',
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'text/html' }),
        arrayBuffer: async () => new TextEncoder().encode(html).buffer,
        text: async () => html,
      };
    });
    const result = await collectContestArchive(
      {
        sources: [
          {
            contest: 'Example Olympiad',
            year: 2025,
            round: 'Round 1',
            format: 'html',
            url: 'https://example.org/combined',
          },
        ],
      },
      { fetchImpl, delayMs: 0, sleepImpl: async () => {} }
    );
    expect(result.errors).toEqual([]);
    expect(result.records).toHaveLength(1);
    expect(result.records[0]).toMatchObject({
      statement: 'Find x.',
      solution: 'x=1.',
      answer: '1',
      sourceUrl: 'https://example.org/combined#problem-1',
    });
  });
});
