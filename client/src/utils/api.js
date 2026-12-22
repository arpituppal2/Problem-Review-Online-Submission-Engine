import axios from 'axios';
import { createGetCache } from './getCache.js';
import { createEncryptedStore, createIndexedDbBackend } from './offlineCache.js';

/* ── Session lifetime ─────────────────────────────────────────────────────
   The app token is persisted in localStorage with a 15-minute departure window:
     • Navigating away or closing the tab preserves the session for 15 minutes.
     • Returning within 15 minutes keeps the person seamlessly signed in.
     • After 15 minutes of inactivity / leaving, the session expires and the
       client clears the token and HttpOnly cookie.
     • Manual sign-out (Logout button) immediately purges all credentials.
   Active user interactions and network traffic continually refresh the 15-minute window. */
export const SESSION_STORAGE_KEY = 'prose_session_token';
export const SESSION_LAST_ACTIVE_KEY = 'prose_session_last_active';
export const SESSION_IDLE_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes

/* Short-lived read cache shared by every page. Cleared on any successful
   mutation and whenever the session changes, so it can never serve another
   person's rows or hide an edit this tab just made. */
const apiGetCache = createGetCache({
  storage: createEncryptedStore({ backend: createIndexedDbBackend() }),
});

const LEGACY_TOKEN_KEYS = ['proseToken', 'proseSessionToken'];
const LEGACY_TEAM_CODE_KEY = 'proseLastTeamCode';

let sessionToken = null;
let lastActivityRecorded = 0;

export const recordSessionActivity = (force = false) => {
  const now = Date.now();
  if (!force && now - lastActivityRecorded < 10000) return; // throttle to at most once per 10s
  lastActivityRecorded = now;
  try {
    if (localStorage.getItem(SESSION_STORAGE_KEY)) {
      localStorage.setItem(SESSION_LAST_ACTIVE_KEY, String(now));
    }
  } catch {}
};

export const isStoredSessionFresh = () => {
  try {
    const token = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!token) return false;
    const lastActiveStr = localStorage.getItem(SESSION_LAST_ACTIVE_KEY);
    const lastActive = Number(lastActiveStr) || 0;
    if (!lastActive) return false;
    return Date.now() - lastActive <= SESSION_IDLE_TIMEOUT_MS;
  } catch {
    return false;
  }
};

export const getStoredToken = () => {
  if (sessionToken) {
    if (!isStoredSessionFresh()) {
      purgeSession();
      return null;
    }
    return sessionToken;
  }
  try {
    if (isStoredSessionFresh()) {
      sessionToken = localStorage.getItem(SESSION_STORAGE_KEY);
      return sessionToken;
    }
  } catch {}
  return null;
};

export const setStoredToken = (token) => {
  sessionToken = token || null;
  apiGetCache.clear();
  try {
    if (token) {
      localStorage.setItem(SESSION_STORAGE_KEY, token);
      localStorage.setItem(SESSION_LAST_ACTIVE_KEY, String(Date.now()));
      lastActivityRecorded = Date.now();
    } else {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      localStorage.removeItem(SESSION_LAST_ACTIVE_KEY);
    }
  } catch {
    // Storage can be unavailable in private browsing
  }
};

export const purgeSession = ({ revoke = true } = {}) => {
  sessionToken = null;
  apiGetCache.clear();
  try {
    localStorage.removeItem(SESSION_STORAGE_KEY);
    localStorage.removeItem(SESSION_LAST_ACTIVE_KEY);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('prose:session-invalid'));
    }
  } catch {}
  // beginFreshSession already awaits one device-scoped logout; do not send a
  // second, never-awaited copy for the same fresh document.
  if (revoke) api.post('/auth/logout', { scope: 'device' }).catch(() => {});
};

const purgeLegacySessionStorage = () => {
  try {
    for (const key of LEGACY_TOKEN_KEYS) {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    }
    localStorage.removeItem(LEGACY_TEAM_CODE_KEY);
  } catch {
    // Storage can be unavailable
  }
};

export const defaultApiBase = () => {
  // Same-origin /api works for local Vite, Docker nginx, previews and custom
  // hosts. A build that needs another API origin must set VITE_API_URL; it
  // must never silently fall back to the production Railway deployment.
  return '/api';
};

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || defaultApiBase(),
  withCredentials: true,
  timeout: 30000, // 30s — generous for serverless cold starts
});

/* The origin that actually serves /api for this browser session. A relative
   base ('/api' behind the Docker nginx) resolves to the page origin. */
export const apiOrigin = () => {
  try {
    return new URL(api.defaults.baseURL || '/api', window.location.origin).origin;
  } catch {
    return window.location.origin;
  }
};

/* Compile routes return an absolute PDF URL built from the request Host, which
   is the internal proxy address behind nginx, Railway or the demo proxy. The
   PDF is always served by the API, so re-home any URL on the API origin instead
   of trusting the host the server happened to see. Drops the hash: callers add
   their own #page. */
export const resolvePdfUrl = (url) => {
  if (!url) return '';
  try {
    const { pathname, search } = new URL(String(url), window.location.origin);
    return `${apiOrigin()}${pathname}${search}`;
  } catch {
    return url;
  }
};

/*
  Initialize session state for this document.
  If a valid session exists and the user left less than 15 minutes ago, restore
  it without signing them out. Only if the session has expired (>15 mins) or
  was cleared does this purge credentials and invoke device-scoped logout.
*/
let freshSessionPromise = null;

export const beginFreshSession = () => {
  if (freshSessionPromise) return freshSessionPromise;
  purgeLegacySessionStorage();

  if (isStoredSessionFresh()) {
    sessionToken = localStorage.getItem(SESSION_STORAGE_KEY);
    recordSessionActivity(true);
    // Seed the read cache from the last visit before the first surface
    // mounts, but never hold the app behind a slow disk.
    freshSessionPromise = Promise.race([
      Promise.resolve(apiGetCache.hydrate()).catch(() => 0),
      new Promise((resolve) => setTimeout(resolve, 250)),
    ]);
    return freshSessionPromise;
  }

  // Session expired (>15 minutes of departure) or never set:
  purgeSession({ revoke: false });
  freshSessionPromise = api.post('/auth/logout', { scope: 'device' }).catch(() => null);
  return freshSessionPromise;
};

beginFreshSession();

api.interceptors.request.use((config) => {
  const token = getStoredToken();
  if (token) {
    recordSessionActivity();
    const headers = config.headers || {};
    const hasExplicitAuth = Boolean(headers.Authorization || headers.authorization);
    if (!hasExplicitAuth) {
      config.headers = { ...headers, Authorization: `Bearer ${token}` };
    }
  }
  return config;
});

/* ── Automatic retry for transient failures (cold start, network flap) ── */
const MAX_RETRIES = 2;
const RETRYABLE_STATUSES = new Set([0, 408, 429, 502, 503, 504]);

/* ── Global cold-start signal ── */
// Only true Railway/serverless "server not yet up" statuses — NOT generic network
// errors like CORS failures, ad blockers, or cancelled requests, which are
// indistinguishable from a cold start by status code alone but should never lock
// the entire UI behind the waiting screen.
const COLD_START_STATUSES = new Set([502, 503, 504]);

// Automatic cold-start recovery: while the backend is down, poll a lightweight
// public endpoint. The first success fires clearColdStart() through the response
// interceptor, which stops the poll and warms every listening surface
// (LoadingFallback + ErrorBoundary). Previously the "server is starting up"
// screen only cleared after a manual reload.
let coldStartRecoveryTimer = null;

function startColdStartRecovery() {
  if (coldStartRecoveryTimer) return;
  coldStartRecoveryTimer = setInterval(async () => {
    try {
      await api.get('/public/pricing');
    } catch {
      // Backend still cold — keep polling.
    }
  }, 3000);
}

function signalColdStart() {
  window.__proseServerColdStart = true;
  window.dispatchEvent(new CustomEvent('prose:cold-start', { detail: { retryable: true } }));
  startColdStartRecovery();
}

/* One failing request behind a healthy origin is not a cold start. The owner
   desk fires five reads at once; when one of them returns a gateway error
   while the public origin answers, replacing the whole app with the waiting
   screen made two screens alternate: panel, waiting screen, panel, … The
   probe below asks the public origin first, and the app only stands down when
   that probe fails too. */
const COLD_START_PROBE_PATH = '/public/pricing';
let coldStartProbe = null;
let coldStartProbeOkAt = 0;
/* A burst of five failed reads asks the same question five times. One answer
   is reused for a few seconds so the probe itself never adds load to an
   origin that is already struggling. */
const COLD_START_PROBE_TRUST_MS = 5000;

function backendReachable() {
  if (Date.now() - coldStartProbeOkAt < COLD_START_PROBE_TRUST_MS) return Promise.resolve(true);
  if (coldStartProbe) return coldStartProbe;
  coldStartProbe = api
    .get(COLD_START_PROBE_PATH, {
      __noRetry: true,
      __coldStartProbe: true,
      cache: false,
      timeout: 8000,
    })
    .then(() => true)
    .catch(() => false)
    .then((reachable) => {
      coldStartProbe = null;
      if (reachable) coldStartProbeOkAt = Date.now();
      return reachable;
    });
  return coldStartProbe;
}

async function signalColdStartWhenUnreachable() {
  if (window.__proseServerColdStart) {
    startColdStartRecovery();
    return;
  }
  if (await backendReachable()) {
    // The origin is up: this was one route failing, not a spinning server.
    clearColdStart();
    return;
  }
  signalColdStart();
}

function clearColdStart() {
  if (coldStartRecoveryTimer) {
    clearInterval(coldStartRecoveryTimer);
    coldStartRecoveryTimer = null;
  }
  if (!window.__proseServerColdStart) return; // already clear — skip event noise
  window.__proseServerColdStart = false;
  window.dispatchEvent(new Event('prose:server-warm'));
}

// Any successful response clears the cold-start flag
api.interceptors.response.use(
  (response) => {
    clearColdStart();
    // Exempt auth/owner successes do not mean maintenance was lifted.
    // Only the explicit maintenance-status response may unlock the client.
    if (response?.data?.maintenance === true) {
      window.__proseMaintenance = true;
      window.dispatchEvent(new Event('prose:maintenance-on'));
    }
    const ok = response?.config?.url?.includes('/public/maintenance');
    if (ok && response?.data?.maintenance === false) {
      window.__proseMaintenance = false;
      window.dispatchEvent(new Event('prose:maintenance-off')); // late unlock while polling
    }
    return response;
  },
  async (error) => {
    const config = error.config;
    const status = error.response?.status || 0;
    const isTimeout = error.code === 'ECONNABORTED';
    // A true network error means no HTTP response at all — but we only treat it
    // as a cold-start candidate AFTER at least one retry has already failed, so
    // a single flaky request doesn't immediately lock the UI.
    const isNetwork = !error.response && !isTimeout;

    // 4xx responses mean the server is up and responding — always clear the flag.
    if (error.response && status >= 400 && status < 500) {
      clearColdStart();
    }

    // A 401 that names the token as invalid means no stored session can work:
    // expired, revoked, or minted for a different environment. Clear it
    // centrally so the guards route to a clean re-login instead of the first
    // failing page surfacing a raw "Invalid token" banner. AuthContext owns
    // the actual token clear and ignores this while a demo session is active
    // (the demo token is rejected by the live API by design).
    if (status === 401) {
      const code = error.response?.data?.error?.code;
      if (code === 'INVALID_TOKEN' || code === 'AUTHENTICATION_REQUIRED') {
        window.dispatchEvent(new Event('prose:session-invalid'));
      }
    }

    if (status === 429) {
      const data = error.response?.data;
      const retryAfterSeconds = Number(
        error.response?.headers?.['retry-after'] ??
          data?.retryAfter ??
          data?.error?.details?.retryAfterSeconds
      );
      if (retryAfterSeconds > 0) {
        window.dispatchEvent(
          new CustomEvent('prose:rate-limit-countdown', {
            detail: { retryAfterSeconds },
          })
        );
      }
    }

    // Maintenance gate tripped: flip the app to the maintenance screen. Any
    // API surface returning 503 MAINTENANCE_MODE locks the whole client.
    if (
      status === 503 &&
      error.response?.data?.error?.code === 'MAINTENANCE_MODE'
    ) {
      window.__proseMaintenance = true;
      window.dispatchEvent(new Event('prose:maintenance-on'));
    }

    // Signal cold-start only for true gateway/upstream errors, and only once
    // a retry has already been attempted (retryCount >= 1) to avoid false positives
    // from a single transient blip.
    const retryCount = config?.__retryCount || 0;
    const isMaintenance = error.response?.data?.error?.code === 'MAINTENANCE_MODE';
    const isColdStartProbe = Boolean(config?.__coldStartProbe);
    if (isMaintenance) return Promise.reject(error);
    if (!isColdStartProbe && COLD_START_STATUSES.has(status) && retryCount >= 1) {
      void signalColdStartWhenUnreachable();
    }
    // For network errors, require both retries to have failed before signalling.
    if (!isColdStartProbe && isNetwork && retryCount >= MAX_RETRIES) {
      void signalColdStartWhenUnreachable();
    }

    // Probes answer for themselves and must never wait on the retry ladder.
    if (config?.__noRetry) return Promise.reject(error);

    // Only retry idempotent requests (GET) — mutations could cause duplicates
    if ((config?.method || 'get').toLowerCase() !== 'get') return Promise.reject(error);
    if (!config || config.__retryCount >= MAX_RETRIES) return Promise.reject(error);

    // Only retry on timeouts, connection errors, or cold-start server errors
    if (!isTimeout && !isNetwork && !RETRYABLE_STATUSES.has(status)) {
      return Promise.reject(error);
    }

    config.__retryCount = (config.__retryCount || 0) + 1;

    // Exponential backoff: 1s, 2s
    const delay = config.__retryCount * 1000;
    await new Promise((resolve) => setTimeout(resolve, delay));

    return api(config);
  }
);

/* ── Cached reads ──────────────────────────────────────────────────────
   A page mount used to mean a fresh round trip even when the same rows had
   just been on screen. A repeated stable GET resolves from the last response
   for the route session, refreshes behind the paint, and identical requests
   already on the wire share one promise. Every successful mutation clears the
   cache, so an edit is always followed by a real read. Auth and public config
   endpoints opt out because their freshness drives gating (sign-out,
   maintenance, cold start), as do chat and search where a live query is the
   contract. Binary responses are never cached, and live pollers opt out with
   `cache: false`. */
const UNCACHED_PREFIXES = [
  '/ai/scout/',
  '/auth/',
  '/public/',
  '/discussions/team-chat',
  '/search',
];
const isVolatileRead = (url) =>
  String(url || '').startsWith('/problems?search=');
const isBinaryRead = (config) => {
  const responseType = config?.responseType;
  return Boolean(responseType && responseType !== 'json' && responseType !== 'text');
};
const shouldCacheRead = (url, config) =>
  config?.cache !== false &&
  !isBinaryRead(config) &&
  !isVolatileRead(url) &&
  !UNCACHED_PREFIXES.some((prefix) => String(url || '').startsWith(prefix));

const rawGet = api.get.bind(api);

/* A cached read answers immediately so the page paints, and always refreshes
   behind the paint. Peek used to skip this refresh, so a page that only called
   peek kept showing the previous visit's rows until the five-minute TTL ran
   out. A failed refresh leaves the snapshot in place. */
const refreshingReads = new Set();
const revalidateRead = (key, url, config) => {
  if (refreshingReads.has(key)) return;
  refreshingReads.add(key);
  rawGet(url, config)
    .then((response) => {
      if (!response || response.status < 200 || response.status >= 300) return;
      apiGetCache.write(key, response);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('prose:data-refreshed', { detail: { url: key } }));
      }
    })
    .catch(() => {})
    .finally(() => refreshingReads.delete(key));
};

export const peekCachedGet = (url, config = {}) => {
  if (!shouldCacheRead(url, config)) return null;
  const key = apiGetCache.keyFor(url, config);
  const cached = apiGetCache.entry(key);
  if (!cached) return null;
  revalidateRead(key, url, config);
  return cached.value;
};

api.peek = function peekCached(url, config = {}) {
  return peekCachedGet(url, config);
};

api.get = function cachedGet(url, config = {}) {
  if (!shouldCacheRead(url, config)) return rawGet(url, config);
  const key = apiGetCache.keyFor(url, config);
  // `refresh: true` is used by paginated views that must read the live pages
  // (and not accept a cached first page as the whole answer).
  if (config?.refresh !== true) {
    const cached = apiGetCache.entry(key);
    if (cached) {
      revalidateRead(key, url, config);
      return Promise.resolve(cached.value);
    }
    const pending = apiGetCache.pending(key);
    if (pending) return pending;
  }
  const request = rawGet(url, config).then((response) => {
    if (response && response.status >= 200 && response.status < 300) {
      apiGetCache.write(key, response);
    }
    return response;
  });
  return apiGetCache.track(key, request);
};

/* A render preview (TikZ, LaTeX) is a POST that changes nothing the list could
   read back. Clearing the read cache for one of those would defeat the cache on
   every Inventory load; a real edit still clears everything. The demo adapter
   rewrites every call to /demo/proxy, so the logical path lives in __demoPath. */
const READ_ONLY_POST_PREFIXES = ['/preview/'];
const effectivePath = (config) =>
  String(config?.params?.__demoPath || config?.url || '');

for (const method of ['post', 'put', 'patch', 'delete']) {
  const send = api[method].bind(api);
  api[method] = (...args) =>
    send(...args).then((response) => {
      const renderOnly =
        method === 'post' &&
        READ_ONLY_POST_PREFIXES.some((prefix) =>
          effectivePath(response?.config).startsWith(prefix)
        );
      if (!renderOnly) apiGetCache.clear();
      return response;
    });
}

if (typeof window !== 'undefined') {
  window.addEventListener('prose:auth-changed', () => {
    apiGetCache.clear();
  });
}

/**
 * Streaming POST for Scout turns. The server answers with `text/event-stream`:
 * `delta` events carry text as the model writes and the final `done` event
 * carries the same JSON body as the ordinary route. Tests and older servers
 * without SSE fall back to the ordinary axios POST in the caller.
 */
export async function streamPost(url, body = {}, { onDelta = null, onEvent = null, signal } = {}) {
  const token = getStoredToken();
  const base = String(api.defaults.baseURL || defaultApiBase() || '/api').replace(/\/+$/, '');
  let target = new URL(`${base}/${String(url || '').replace(/^\/+/, '')}`, window.location.origin).toString();
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  };
  let demoOrigin = '';
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const stored = JSON.parse(sessionStorage.getItem('prose-demo-session') || 'null');
    if (stored?.token && token && stored.token === token) {
      demoOrigin = new URL(base, window.location.origin).origin;
      target = `${demoOrigin}/api/demo/proxy?__demoPath=${encodeURIComponent(url)}`;
      headers['X-PROSE-Demo'] = 'server';
    }
  } catch {
    /* not a demo session */
  }
  let response = await fetch(target, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...body, stream: true }),
    signal,
  });
  // The demo session lives in the server process: a code update or restart
  // expires it. Streamed Scout turns use fetch (not the axios interceptor), so
  // re-enter the demo here once instead of leaving the composer stuck on
  // "Demo session expired."
  if (!response.ok && response.status === 401 && demoOrigin) {
    try {
      const created = await fetch(`${demoOrigin}/api/demo/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const data = await created.json();
      if (created.ok && data?.token) {
        const session = { token: data.token, user: data.user, organization: data.organization };
        try {
          sessionStorage.setItem('prose-demo', 'true');
          sessionStorage.setItem('prose-demo-session', JSON.stringify(session));
        } catch { /* private mode */ }
        setStoredToken(data.token);
        headers.Authorization = `Bearer ${data.token}`;
        response = await fetch(target, {
          method: 'POST',
          headers,
          body: JSON.stringify({ ...body, stream: true }),
          signal,
        });
      }
    } catch {
      /* keep the original 401 below */
    }
  }
  const contentType = String(response.headers.get('content-type') || '');
  const parseJson = (text) => {
    try { return JSON.parse(text); } catch { return null; }
  };
  const readError = async () => {
    const text = await response.text().catch(() => '');
    const parsed = parseJson(text);
    const doneMatch = text.match(/event: done\s*\ndata: (.*)/);
    const payload = parsed || (doneMatch ? parseJson(doneMatch[1]) : null) || { error: 'Request failed.' };
    const err = new Error(payload?.error?.message || payload?.error || 'Request failed.');
    err.response = {
      status: response.status,
      data: payload,
      headers: { 'retry-after': response.headers.get('retry-after') },
    };
    throw err;
  };
  if (!response.ok) return readError();
  if (!contentType.includes('text/event-stream') || !response.body) {
    const data = await response.json();
    return { data };
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let donePayload = null;
  const handleBlock = (block) => {
    let event = 'message';
    const data = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
    }
    const raw = data.join('\n').trim();
    if (!raw) return;
    const payload = parseJson(raw);
    if (payload === null) return;
    if (typeof onEvent === 'function') {
      try { onEvent({ event, payload }); } catch { /* UI trace never breaks the stream */ }
    }
    if (event === 'delta') {
      if (typeof payload?.text === 'string' && payload.text && typeof onDelta === 'function') onDelta(payload.text);
    } else if (event === 'done') {
      donePayload = payload;
    }
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let cut = buffer.indexOf('\n\n');
    while (cut !== -1) {
      handleBlock(buffer.slice(0, cut));
      buffer = buffer.slice(cut + 2);
      cut = buffer.indexOf('\n\n');
    }
  }
  if (buffer.trim()) handleBlock(buffer);
  if (!donePayload) {
    const err = new Error('The stream ended without a reply.');
    err.response = { status: 502, data: { error: { code: 'STREAM_ENDED', message: err.message } }, headers: {} };
    throw err;
  }
  if (donePayload.error && donePayload.success !== true && !donePayload.threadId && !donePayload.thread && !donePayload.reply) {
    const err = new Error(donePayload.error?.message || donePayload.error || 'Request failed.');
    err.response = { status: response.status, data: donePayload, headers: {} };
    throw err;
  }
  return { data: donePayload };
}

api.streamPost = streamPost;

export { getApiErrorMessage } from '../lib/apiError.js';
export default api;
