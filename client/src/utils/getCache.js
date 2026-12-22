/*
  A small, bounded GET cache with in-flight dedupe and an optional disk tier.

  Pages fetch their own data on mount. Without a cache, walking
  Inventory → Inbox → Inventory re-issued every request and repainted the whole
  surface from nothing, which multiplies read load for rows the browser already
  had. This module keeps the last response for a short window, coalesces
  identical requests that are still on the wire, and exposes a clear() that the
  API layer calls after every successful mutation so an edit is never masked by
  stale reads.

  When `storage` is supplied (api.js passes the encrypted IndexedDB store),
  every write is mirrored to disk and hydrate() restores the last visit's
  responses into memory. A restored entry is marked `seeded`, so the API layer
  can answer from it immediately and refresh behind the paint instead of
  blocking the page on a cold round trip. Responses persist as
  `{ status, data, headers }`; the axios object itself is not serialisable.

  It is deliberately not a query library: no subscriptions, no tag
  invalidation. Pages stay the owners of their own state.
*/

const DEFAULT_TTL_MS = 5 * 60_000;
const DEFAULT_MAX_ENTRIES = 80;

/** Normalise query params so key order never splits one resource in two. */
export function stableParams(params) {
  if (!params) return '';
  if (typeof params === 'string') return params;
  if (typeof URLSearchParams !== 'undefined' && params instanceof URLSearchParams) {
    return params.toString();
  }
  const search = new URLSearchParams();
  Object.keys(params)
    .sort()
    .forEach((key) => {
      const value = params[key];
      if (value == null) return;
      if (Array.isArray(value)) {
        value.forEach((entry) => search.append(key, String(entry)));
      } else {
        search.append(key, String(value));
      }
    });
  return search.toString();
}

const isBinaryData = (data) => {
  if (typeof Blob !== 'undefined' && data instanceof Blob) return true;
  if (
    typeof ArrayBuffer !== 'undefined' &&
    (data instanceof ArrayBuffer || ArrayBuffer.isView(data))
  ) {
    return true;
  }
  if (typeof FormData !== 'undefined' && data instanceof FormData) return true;
  return false;
};

/* A page reads `response.data`; a few read headers. Neither the XHR nor the
   request config survives JSON, and neither is needed to paint. Binary bodies
   would serialise to `{}` on disk and come back as a broken image/PDF, so they
   are never snapshotted. */
function snapshot(response) {
  if (!response || typeof response !== 'object') return null;
  try {
    if (isBinaryData(response.data)) return null;
    return {
      status: response.status ?? 200,
      data: response.data,
      headers: response.headers ? { ...response.headers } : {},
    };
  } catch {
    return null;
  }
}

function restored(saved) {
  return {
    data: saved?.data,
    status: saved?.status ?? 200,
    statusText: '',
    headers: saved?.headers || {},
    config: {},
  };
}

export function createGetCache({
  ttl = DEFAULT_TTL_MS,
  max = DEFAULT_MAX_ENTRIES,
  now = () => Date.now(),
  storage = null,
} = {}) {
  const entries = new Map();
  const inFlight = new Map();

  const keyFor = (url, config = {}) => {
    const query = stableParams(config?.params);
    return query ? `${url}?${query}` : String(url);
  };

  const trim = () => {
    while (entries.size > max) {
      entries.delete(entries.keys().next().value);
    }
  };

  const entry = (key) => {
    const found = entries.get(key);
    if (!found) return null;
    if (now() - found.at > ttl) {
      entries.delete(key);
      storage?.remove(key);
      return null;
    }
    // Re-insert so the Map's iteration order stays least-recently-used first.
    entries.delete(key);
    entries.set(key, found);
    return found;
  };

  const read = (key) => entry(key)?.value ?? null;

  const write = (key, value) => {
    entries.delete(key);
    entries.set(key, { at: now(), value, seeded: false });
    trim();
    const body = storage ? snapshot(value) : null;
    return body ? storage.save(key, body) : undefined;
  };

  /* Restore the previous visit's responses. Bounded by the same TTL and size
     limits as memory, so a stale or oversized entry is dropped rather than
     shown. Returns how many entries were seeded. */
  const hydrate = async () => {
    if (!storage) return 0;
    const saved = await storage.load();
    let seeded = 0;
    for (const [key, row] of saved) {
      if (now() - (row?.at || 0) > ttl) {
        storage.remove(key);
        continue;
      }
      if (entries.has(key)) continue;
      entries.set(key, { at: row.at, value: restored(row.value), seeded: true });
      seeded += 1;
    }
    trim();
    return seeded;
  };

  const track = (key, promise) => {
    inFlight.set(key, promise);
    const settle = () => {
      if (inFlight.get(key) === promise) inFlight.delete(key);
    };
    promise.then(settle, settle);
    return promise;
  };

  return {
    keyFor,
    entry,
    read,
    write,
    hydrate,
    track,
    pending: (key) => inFlight.get(key) || null,
    clear: () => {
      entries.clear();
      return storage ? storage.clear() : undefined;
    },
    size: () => entries.size,
  };
}
