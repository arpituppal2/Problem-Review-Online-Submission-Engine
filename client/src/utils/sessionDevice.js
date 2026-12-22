/*
  Session device label.

  PROSE sessions are stateless JWTs, so the server cannot enumerate devices.
  The one session it can describe honestly is the browser making the request:
  this module reads the user agent, the browser time zone and the UI locale and
  turns them into "Chrome on macOS" plus a coarse "Los Angeles, US" hint. It is
  presentation only — nothing here is stored or sent to the server.
*/

const BROWSER_PATTERNS = [
  [/Edg\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/Chrome\//, 'Chrome'],
  [/Safari\//, 'Safari'],
  [/Firefox\//, 'Firefox'],
];

const OS_PATTERNS = [
  [/Windows/, 'Windows'],
  [/Android/, 'Android'],
  [/iPhone|iPad/, 'iOS'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/CrOS/, 'ChromeOS'],
  [/Linux/, 'Linux'],
];

const matchLabel = (ua, patterns) => {
  for (const [pattern, label] of patterns) {
    if (pattern.test(ua)) return label;
  }
  return '';
};

const regionFromLocale = (locale) => {
  if (!locale) return '';
  try {
    return new Intl.Locale(String(locale)).region || '';
  } catch {
    const parts = String(locale).split(/[-_]/);
    return parts.length > 1 ? parts[1].toUpperCase() : '';
  }
};

const cityFromTimeZone = (timeZone) => {
  if (!timeZone) return '';
  const city = String(timeZone).split('/').pop().replace(/_/g, ' ').trim();
  return city === 'UTC' || city === 'GMT' ? '' : city;
};

export function describeSessionDevice({ userAgent = '', timeZone = '', locale = '' } = {}) {
  const ua = String(userAgent || '');
  // Safari's UA also contains "Chrome" only in spoofed strings; the real
  // Safari token is Version/ plus Safari/, so Chrome is checked first and
  // Safari stays a fallback, matching the server's passkey device labels.
  const browser = matchLabel(ua, BROWSER_PATTERNS);
  const os = matchLabel(ua, OS_PATTERNS);
  const label = browser && os ? `${browser} on ${os}` : browser || os || 'This device';
  const location = [cityFromTimeZone(timeZone), regionFromLocale(locale)]
    .filter(Boolean)
    .join(', ');
  return { browser, os, label, location };
}

export function currentSessionDevice() {
  if (typeof navigator === 'undefined') return describeSessionDevice({});
  let timeZone = '';
  let locale = '';
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions();
    timeZone = resolved.timeZone || '';
    locale = resolved.locale || '';
  } catch {
    /* keep the browser/OS label without a location hint */
  }
  return describeSessionDevice({ userAgent: navigator.userAgent, timeZone, locale });
}
