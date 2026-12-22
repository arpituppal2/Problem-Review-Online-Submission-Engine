/** Shared URL and display helpers for inline citations and source rows. */
const GITHUB_HOSTS = new Set(['github.com', 'raw.githubusercontent.com', 'api.github.com', 'gist.github.com']);
const PROSE_REPO_PATH_RE = /\/arpituppal2\/(?:prose|problem-review-online-submission-engine)(?:\/|$)/i;
const GITHUB_HOST_LABEL_RE = /^(?:www\.)?(?:github\.com|raw\.githubusercontent\.com|api\.github\.com|gist\.github\.com)$/i;

/** True for GitHub URLs that point back at PROSE's own repository. */
export const isSelfReferentialProseGithubUrl = (raw) => {
  const value = String(raw || '').trim();
  if (!value) return false;
  try {
    const url = new URL(value, 'https://prose.local');
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (!GITHUB_HOSTS.has(host)) return false;
    const path = decodeURIComponent(url.pathname);
    return PROSE_REPO_PATH_RE.test(path);
  } catch {
    return /github\.com\/arpituppal2\/(?:prose|problem-review-online-submission-engine)(?:\/|$)/i.test(value);
  }
};

export const safeSourceHref = (raw) => {
  const value = String(raw || '').trim();
  if (!/^(?:https?:\/\/|\/(?!\/))[^\s"'<>]*$/i.test(value)) return '';
  if (isSelfReferentialProseGithubUrl(value)) return '';
  return value;
};

export const sourceHostname = (raw) => {
  const value = String(raw || '').trim();
  if (!value || value.startsWith('/') || isSelfReferentialProseGithubUrl(value)) return '';
  try {
    return new URL(value).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

export const isExternalSourceHref = (
  raw,
  origin = typeof window !== 'undefined' ? window.location.origin : ''
) => {
  const value = String(raw || '').trim();
  if (!/^https?:\/\//i.test(value) || isSelfReferentialProseGithubUrl(value)) return false;
  if (!origin) return true;
  try {
    return new URL(value, origin).origin !== origin;
  } catch {
    return true;
  }
};

export const sourceDisplayTitle = ({ title, label, href } = {}) => {
  const selfGithub = isSelfReferentialProseGithubUrl(href);
  const pick = (value) => {
    const text = String(value || '').trim();
    if (!text || isSelfReferentialProseGithubUrl(text)) return '';
    if (selfGithub && GITHUB_HOST_LABEL_RE.test(text)) return '';
    return text;
  };
  return pick(title) || pick(label) || pick(href);
};
