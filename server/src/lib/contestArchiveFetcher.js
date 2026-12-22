// Polite, manifest-driven contest archive fetcher.
//
// Each manifest source names an official public problem set and optional
// solution set. The fetcher checks robots.txt, rate-limits requests, caps
// response size and parses HTML, PDF, LaTeX or plain text. It never bypasses
// logins or paywalls and never invents missing statements or solutions.

import {
  mergeProblemAndSolutionSets,
  parseContestArchive,
  parseContestHtml,
  parseContestLatex,
  parseContestText,
} from './contestArchiveParser.js';

export const DEFAULT_USER_AGENT = 'PROSE-corpus-bot/1.0 (+https://prose.local/corpus)';
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_MAX_BYTES = 20 * 1024 * 1024;
const DEFAULT_DELAY_MS = 1500;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const normalizeFormat = (value) => {
  const format = String(value || 'html').toLowerCase();
  if (['html', 'htm'].includes(format)) return 'html';
  if (['pdf'].includes(format)) return 'pdf';
  if (['tex', 'latex'].includes(format)) return 'tex';
  if (['text', 'txt', 'plain'].includes(format)) return 'text';
  throw new Error(`Unsupported contest source format: ${value}`);
};

/** Validate and normalize a contest source manifest. */
export function normalizeContestManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('Contest manifest must be a JSON object with a sources array.');
  }
  const rawSources = Array.isArray(manifest.sources) ? manifest.sources : [];
  if (!rawSources.length) throw new Error('Contest manifest has no sources.');
  const sources = rawSources.map((raw, index) => {
    const label = `source ${index + 1}`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error(`${label}: expected an object.`);
    }
    const contest = String(raw.contest ?? '').trim();
    if (!contest) throw new Error(`${label}: contest is required.`);
    const year = Number(raw.year);
    if (!Number.isInteger(year) || year < 1000 || year > 3000) {
      throw new Error(`${label}: year must be a four-digit contest year.`);
    }
    const round = String(raw.round ?? '').trim();
    if (!round) throw new Error(`${label}: round is required.`);
    const format = normalizeFormat(raw.format || 'html');
    const problemUrl = String(raw.problemUrl || raw.url || '').trim();
    if (!problemUrl) throw new Error(`${label}: url or problemUrl is required.`);
    const solutionUrl = String(raw.solutionUrl || '').trim();
    const sourceUrl = String(raw.sourceUrl || problemUrl).trim();
    for (const [name, value] of [
      ['problemUrl', problemUrl],
      ['solutionUrl', solutionUrl],
      ['sourceUrl', sourceUrl],
    ]) {
      if (!value) continue;
      let parsed;
      try {
        parsed = new URL(value);
      } catch {
        throw new Error(`${label}: ${name} must be a valid URL.`);
      }
      if (!/^https?:$/i.test(parsed.protocol)) {
        throw new Error(`${label}: ${name} must use http or https.`);
      }
    }
    const allowedHosts = Array.isArray(raw.allowedHosts)
      ? raw.allowedHosts.map((host) => String(host).trim().toLowerCase()).filter(Boolean)
      : [];
    return {
      contest,
      year,
      round,
      format,
      problemUrl,
      solutionUrl: solutionUrl || null,
      sourceUrl,
      allowedHosts,
      license: String(raw.license || '').trim(),
      delayMs: Number.isFinite(Number(raw.delayMs)) && Number(raw.delayMs) >= 0
        ? Number(raw.delayMs)
        : null,
    };
  });
  return { ...manifest, sources };
}

/** Parse robots.txt into user-agent groups with Allow/Disallow rules. */
export function parseRobotsTxt(text) {
  const groups = [];
  let current = null;
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (field === 'user-agent') {
      if (!current || current.rules.length) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
    } else if (current && (field === 'allow' || field === 'disallow')) {
      if (value) current.rules.push({ allow: field === 'allow', path: value });
    }
  }
  return groups;
}

const ruleMatches = (rulePath, pathname) => {
  if (rulePath === '*') return true;
  const pattern = rulePath
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\\\$$/, '$');
  try {
    return new RegExp(`^${pattern}`).test(pathname);
  } catch {
    return pathname.startsWith(rulePath);
  }
};

/** Longest-match robots.txt check for the bot token and the wildcard group. */
export function isAllowedByRobots(robotsText, pathname, userAgent = DEFAULT_USER_AGENT) {
  const groups = parseRobotsTxt(robotsText);
  if (!groups.length) return true;
  const token = String(userAgent || '').split('/')[0].toLowerCase();
  const matching = groups.filter((group) =>
    group.agents.some((agent) => agent === '*' || token.includes(agent) || agent.includes(token))
  );
  const rules = matching.flatMap((group) => group.rules);
  if (!rules.length) return true;
  let best = null;
  for (const rule of rules) {
    if (!ruleMatches(rule.path, pathname)) continue;
    if (!best || rule.path.length > best.path.length) best = rule;
  }
  return best ? best.allow : true;
}

const fetchRobots = async (url, { fetchImpl, userAgent, timeoutMs, robotsCache }) => {
  const origin = new URL(url).origin;
  if (robotsCache.has(origin)) return robotsCache.get(origin);
  let result = { allowed: true, text: '' };
  try {
    const response = await fetchImpl(`${origin}/robots.txt`, {
      headers: { 'User-Agent': userAgent, Accept: 'text/plain' },
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined,
    });
    if (response.status === 404) {
      result = { allowed: true, text: '' };
    } else if (response.ok) {
      const text = await response.text();
      result = { allowed: true, text };
    } else {
      result = { allowed: false, text: '', reason: `robots.txt returned HTTP ${response.status}` };
    }
  } catch (error) {
    result = { allowed: false, text: '', reason: `robots.txt unavailable: ${error?.message || error}` };
  }
  robotsCache.set(origin, result);
  return result;
};

/**
 * Fetch one URL with robots.txt enforcement, a size cap and a timeout.
 * Returns { buffer, text, contentType, url }.
 */
export async function fetchContestUrl(
  url,
  {
    fetchImpl = fetch,
    userAgent = DEFAULT_USER_AGENT,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxBytes = DEFAULT_MAX_BYTES,
    checkRobots = true,
    robotsCache = new Map(),
  } = {}
) {
  const parsed = new URL(url);
  if (!/^https?:$/i.test(parsed.protocol)) throw new Error('Contest URL must use http or https.');
  if (checkRobots) {
    const robots = await fetchRobots(url, { fetchImpl, userAgent, timeoutMs, robotsCache });
    if (!robots.allowed) {
      const error = new Error(robots.reason || 'robots.txt disallows this fetch.');
      error.code = 'ROBOTS_DISALLOWED';
      throw error;
    }
    if (!isAllowedByRobots(robots.text, `${parsed.pathname}${parsed.search}`, userAgent)) {
      const error = new Error(`robots.txt disallows ${parsed.pathname}.`);
      error.code = 'ROBOTS_DISALLOWED';
      throw error;
    }
  }
  const response = await fetchImpl(url, {
    headers: {
      'User-Agent': userAgent,
      Accept: 'text/html,application/xhtml+xml,application/pdf,text/plain,application/x-tex,*/*;q=0.8',
    },
    signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined,
  });
  if (!response.ok) {
    throw new Error(`Fetch failed with HTTP ${response.status} for ${url}.`);
  }
  const declaredLength = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new Error(`Response is larger than the ${maxBytes}-byte limit.`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > maxBytes) {
    throw new Error(`Response is larger than the ${maxBytes}-byte limit.`);
  }
  const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase();
  return {
    buffer,
    text: buffer.toString('utf8'),
    contentType,
    url: response.url || url,
  };
}

const parseFetched = async (fetched, { format, ...options }) => {
  if (format === 'pdf') {
    return parseContestArchive(fetched.buffer, { ...options, format: 'pdf' });
  }
  if (format === 'html') return parseContestHtml(fetched.text, options);
  if (format === 'tex') return parseContestLatex(fetched.text, options);
  return parseContestText(fetched.text, options);
};

const assertAllowedHost = (url, allowedHosts) => {
  if (!Array.isArray(allowedHosts) || !allowedHosts.length) return;
  const host = new URL(url).hostname.toLowerCase();
  if (!allowedHosts.includes(host)) {
    throw new Error(`Host ${host} is not in allowedHosts.`);
  }
};

/**
 * Fetch and parse every source in a manifest. A failed source is recorded in
 * `errors` and does not stop the rest of the batch.
 */
export async function collectContestArchive(
  manifest,
  {
    fetchImpl = fetch,
    userAgent = DEFAULT_USER_AGENT,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxBytes = DEFAULT_MAX_BYTES,
    delayMs = DEFAULT_DELAY_MS,
    checkRobots = true,
    limit = null,
    sleepImpl = sleep,
    onProgress = null,
  } = {}
) {
  const normalized = normalizeContestManifest(manifest);
  const sources = limit != null && Number.isFinite(Number(limit))
    ? normalized.sources.slice(0, Math.max(0, Math.floor(Number(limit))))
    : normalized.sources;
  const robotsCache = new Map();
  const records = [];
  const errors = [];
  let requests = 0;

  for (let index = 0; index < sources.length; index += 1) {
    const source = sources[index];
    try {
      assertAllowedHost(source.problemUrl, source.allowedHosts);
      if (source.solutionUrl) assertAllowedHost(source.solutionUrl, source.allowedHosts);
      if (requests > 0) {
        const wait = source.delayMs ?? delayMs;
        if (wait > 0) await sleepImpl(wait);
      }
      const problemFetch = await fetchContestUrl(source.problemUrl, {
        fetchImpl, userAgent, timeoutMs, maxBytes, checkRobots, robotsCache,
      });
      requests += 1;
      let parsed;
      if (source.solutionUrl) {
        const wait = source.delayMs ?? delayMs;
        if (wait > 0) await sleepImpl(wait);
        const solutionFetch = await fetchContestUrl(source.solutionUrl, {
          fetchImpl, userAgent, timeoutMs, maxBytes, checkRobots, robotsCache,
        });
        requests += 1;
        const problems = await parseFetched(problemFetch, {
          format: source.format,
          contest: source.contest,
          year: source.year,
          round: source.round,
          sourceUrl: source.sourceUrl,
          defaultSection: 'statement',
        });
        const solutions = await parseFetched(solutionFetch, {
          format: source.format,
          contest: source.contest,
          year: source.year,
          round: source.round,
          sourceUrl: source.sourceUrl,
          defaultSection: 'solution',
        });
        parsed = mergeProblemAndSolutionSets(problems, solutions);
      } else {
        parsed = await parseFetched(problemFetch, {
          format: source.format,
          contest: source.contest,
          year: source.year,
          round: source.round,
          sourceUrl: source.sourceUrl,
        });
      }
      const normalizedRecords = parsed.map((record) => {
        const anchored = new URL(source.sourceUrl);
        anchored.hash = `problem-${record.slot}`;
        return {
          contest: source.contest,
          year: source.year,
          round: source.round,
          slot: record.slot,
          sourceUrl: record.sourceUrl || anchored.toString(),
          statement: record.statement,
          solution: record.solution,
          answer: record.answer,
        };
      });
      records.push(...normalizedRecords);
      if (typeof onProgress === 'function') {
        onProgress({
          index: index + 1,
          total: sources.length,
          source,
          records: normalizedRecords.length,
        });
      }
    } catch (error) {
      errors.push({
        source: `${source.contest} ${source.year} ${source.round}`,
        url: source.problemUrl,
        message: error?.message || String(error),
        code: error?.code || null,
      });
    }
  }
  return { records, errors, sources: sources.length, requests };
}

export default {
  DEFAULT_USER_AGENT,
  normalizeContestManifest,
  parseRobotsTxt,
  isAllowedByRobots,
  fetchContestUrl,
  collectContestArchive,
};
