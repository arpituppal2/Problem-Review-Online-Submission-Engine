import { useEffect, useRef, useState } from 'react';
import {
  GREETINGS,
  GREETINGS_BY_ID,
  GREETING_BUCKETS,
  WILDCARD_BUCKET,
} from '../data/greetings.js';

/*
  Greeting selection.

  • 80% of draws come from the current time bucket, 20% from the wildcards.
  • Each bucket and the wildcards keep their own persistent shuffle queue, per
    signed-in user, so a line never repeats until its pool is used up.
  • The last 100 shown ids are remembered and skipped while alternatives exist.
    Day-restricted lines that are not eligible today stay in the queue for the
    day they do match.
  • If storage is blocked, an in-memory store keeps the visit usable.

  All date math is browser-local: `new Date()` hours and calendar weekday.
*/

export { GREETING_BUCKETS, WILDCARD_BUCKET };

export const WILDCARD_SHARE = 0.2;
export const HISTORY_LIMIT = 100;

const STORAGE_PREFIX = 'prose:greeting:v1:';
const CHECK_INTERVAL = 60 * 1000;
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const memoryStore = new Map();
/* The greeting chosen for this browser visit. Route changes unmount Home but
   must not reroll it; a full reload clears this and starts a fresh visit. */
const visitCache = new Map();

function stateKey(userId) {
  return `${STORAGE_PREFIX}${userId || 'anon'}`;
}

function normaliseState(raw) {
  const state = raw && typeof raw === 'object' ? raw : {};
  const queues = state.queues && typeof state.queues === 'object' ? state.queues : {};
  const history = Array.isArray(state.history)
    ? state.history.filter((id) => typeof id === 'string')
    : [];
  return { queues, history: history.slice(-HISTORY_LIMIT) };
}

function readState(userId) {
  const key = stateKey(userId);
  try {
    const raw = window.localStorage.getItem(key);
    if (raw) return normaliseState(JSON.parse(raw));
  } catch {
    /* Blocked or corrupt storage: fall through to the in-memory copy. */
  }
  return normaliseState(memoryStore.get(key));
}

function writeState(userId, state) {
  const key = stateKey(userId);
  const next = normaliseState(state);
  memoryStore.set(key, next);
  try {
    window.localStorage.setItem(key, JSON.stringify(next));
  } catch {
    /* The memory copy already has this visit covered. */
  }
}

/** 00:00–04:59 predawn, 05:00–08:59 early, 09:00–11:59 late_am,
    12:00–16:59 afternoon, 17:00–20:59 evening, 21:00–23:59 night. */
export function bucketForHour(hour) {
  const value = ((Number(hour) || 0) % 24 + 24) % 24;
  if (value < 5) return 'predawn';
  if (value < 9) return 'early';
  if (value < 12) return 'late_am';
  if (value < 17) return 'afternoon';
  if (value < 21) return 'evening';
  return 'night';
}

export function localDayKey(date) {
  return DAY_KEYS[date.getDay()];
}

export function daysMatch(days, date) {
  if (!days || days === 'any') return true;
  if (days === 'weekday') return date.getDay() >= 1 && date.getDay() <= 5;
  if (days === 'weekend') return date.getDay() === 0 || date.getDay() === 6;
  return days === localDayKey(date);
}

export function isGreetingEligible(entry, date) {
  if (!entry) return false;
  if (entry.bucket !== WILDCARD_BUCKET && entry.bucket !== bucketForHour(date.getHours())) {
    return false;
  }
  return daysMatch(entry.days, date);
}

/** Replace {name}; with no first name, drop the comma and placeholder whole. */
export function formatGreeting(text, firstName) {
  const name = typeof firstName === 'string' ? firstName.trim() : '';
  const source = String(text);
  if (name) return source.replace(/\{name\}/g, name);
  return source
    .replace(/,\s*\{name\}/g, '')
    .replace(/\{name\}/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([?.!,])/g, '$1')
    .trim();
}

export function chooseSource(bucket, random = Math.random) {
  return random() < WILDCARD_SHARE ? WILDCARD_BUCKET : bucket;
}

function shuffle(items, random) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

function dedupe(ids) {
  const seen = new Set();
  return ids.filter((id) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** Draw one eligible greeting for this user and local time. */
export function pickGreeting({ userId, firstName, now = new Date(), random = Math.random } = {}) {
  const state = readState(userId);
  const bucket = bucketForHour(now.getHours());
  const eligible = GREETINGS.filter((entry) => isGreetingEligible(entry, now));

  let source = chooseSource(bucket, random);
  let pool = eligible.filter((entry) => entry.bucket === source);
  if (!pool.length) {
    source = WILDCARD_BUCKET;
    pool = eligible.filter((entry) => entry.bucket === WILDCARD_BUCKET);
  }
  if (!pool.length) {
    pool = eligible.length ? eligible : GREETINGS.filter((entry) => entry.bucket === WILDCARD_BUCKET);
  }

  const fallback = pool[0] || GREETINGS[0];
  if (!fallback) {
    return { id: '', text: '', entry: null };
  }

  const recent = new Set(state.history.slice(-HISTORY_LIMIT));
  const poolIds = new Set(pool.map((entry) => entry.id));
  const queued = Array.isArray(state.queues[source]) ? state.queues[source] : [];

  let chosenId = null;
  let nextQueue = queued.filter((id) => GREETINGS_BY_ID.has(id));

  const queuedIndex = nextQueue.findIndex((id) => poolIds.has(id) && !recent.has(id));
  if (queuedIndex >= 0) {
    chosenId = nextQueue[queuedIndex];
    nextQueue.splice(queuedIndex, 1);
  } else {
    const fresh = pool.filter((entry) => !recent.has(entry.id));
    if (fresh.length) {
      const order = shuffle(fresh.map((entry) => entry.id), random);
      chosenId = order[0];
      nextQueue = dedupe([...nextQueue, ...order.slice(1)]);
    } else {
      /* Every eligible line has been shown inside the last 100: the oldest
         one is the least recent, which is the closest we can get to fresh. */
      const positions = new Map(state.history.map((id, position) => [id, position]));
      const shown = pool
        .filter((entry) => positions.has(entry.id))
        .sort((a, b) => positions.get(a.id) - positions.get(b.id));
      chosenId = (shown[0] || pool[0]).id;
      const rest = shuffle(pool.map((entry) => entry.id).filter((id) => id !== chosenId), random);
      nextQueue = dedupe([...nextQueue, ...rest]);
    }
  }

  const entry = GREETINGS_BY_ID.get(chosenId) || fallback;
  const history = [...state.history.filter((id) => id !== entry.id), entry.id].slice(-HISTORY_LIMIT);
  writeState(userId, {
    queues: { ...state.queues, [source]: nextQueue.filter((id) => id !== entry.id) },
    history,
  });

  return { id: entry.id, text: formatGreeting(entry.text, firstName), entry };
}

/** The greeting selected for this visit; it only changes if time makes it invalid. */
export function useGreeting(firstName, userId) {
  const [greeting, setGreeting] = useState(() => {
    const cached = visitCache.get(userId || 'anon');
    if (cached?.entry && isGreetingEligible(cached.entry, new Date())) return cached;
    const next = pickGreeting({ firstName, userId });
    visitCache.set(userId || 'anon', next);
    return next;
  });
  const latest = useRef(greeting);
  latest.current = greeting;

  useEffect(() => {
    const check = () => {
      if (latest.current?.entry && isGreetingEligible(latest.current.entry, new Date())) return;
      const next = pickGreeting({ firstName, userId });
      visitCache.set(userId || 'anon', next);
      latest.current = next;
      setGreeting(next);
    };

    const onVisibility = () => {
      if (typeof document === 'undefined' || !document.hidden) check();
    };

    const timer = window.setInterval(check, CHECK_INTERVAL);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', check);
    };
  }, [firstName, userId]);

  return greeting;
}
