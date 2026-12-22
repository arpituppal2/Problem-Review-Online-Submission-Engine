// The maintenance gate is checked on every request and polled by every open
// browser, so its read path is the hottest DB-touching code in the product. It is
// cached for a short TTL, and the properties that matter are all about counts and
// ordering rather than about a response body:
//
//   1. many requests inside one TTL cost ONE query (the whole point);
//   2. concurrent requests on a cold cache cost one query, not one each;
//   3. a write is observed immediately by the writer, not a TTL later;
//   4. a read that started before a flip cannot commit its stale result after;
//   5. a dead database retains the last-known state and backs the retry off.
//
// DB-free: `lib/db.js` is mocked, so this runs in the default suite.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import jwt from 'jsonwebtoken';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const findUnique = vi.fn();
const findUser = vi.fn();

vi.mock('../lib/db.js', () => ({
  default: { platformSetting: { findUnique: (...args) => findUnique(...args) },
    user: { findUnique: (...args) => findUser(...args) } },
}));

vi.mock('../lib/security.js', async (original) => ({
  ...(await original()), isOwnerEmail: (email) => email === 'owner@example.test',
}));

const {
  loadMaintenanceFlag,
  invalidateMaintenanceFlag,
  maintenanceGate,
} = await import('../middleware/maintenance.js');

const TTL_MS = 2000;
const rowFor = (active) => ({ value: active ? 'true' : 'false' });

const gate = async (locals = {}, overrides = {}) => {
  // Minimal shape the gate reads: a path to exempt-check, headers for the
  // owner-token check, and a requestId for the block log line.
  const req = {
    path: '/api/exams',
    method: 'GET',
    originalUrl: '/api/exams',
    headers: {},
    requestId: 'test',
    ...overrides,
  };
  const res = { locals, statusCode: null, body: null };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (body) => {
    res.body = body;
    return res;
  };
  let passed = false;
  await maintenanceGate(req, res, () => {
    passed = true;
  });
  return { passed, res };
};

describe('maintenance flag cache', () => {
  beforeEach(async () => {
    findUnique.mockReset();
    findUnique.mockResolvedValue(rowFor(false));
    invalidateMaintenanceFlag();
    // `invalidateMaintenanceFlag` deliberately keeps the last known VALUE (so a
    // write followed by a failed read cannot silently open the platform), which
    // means it is not a reset. Prime the cache to a known OFF and start counting
    // from there, so call counts are per test.
    await loadMaintenanceFlag({ fresh: true });
    // Invalidate again to leave the cache COLD (`at: 0`) while keeping that last
    // known value — a warm start would make every "reads the row" assertion
    // vacuous.
    invalidateMaintenanceFlag();
    findUnique.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('costs one query for many requests inside a single TTL', async () => {
    findUnique.mockResolvedValue(rowFor(false));
    for (let i = 0; i < 200; i += 1) {
      await loadMaintenanceFlag();
    }
    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it('collapses concurrent requests into one query', async () => {
    findUnique.mockResolvedValue(rowFor(false));
    await Promise.all(Array.from({ length: 50 }, () => loadMaintenanceFlag()));
    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it('collapses a live-round poll storm into a handful of queries', async () => {
    vi.useFakeTimers();
    findUnique.mockResolvedValue(rowFor(false));

    // The shape this protects: ~4,000 students with the app open, each polling
    // /api/public/maintenance every 5s = ~800 requests/second, every one of which
    // used to be a Postgres round trip. Five simulated seconds of that traffic:
    // 50 ticks x 800 requests.
    for (let tick = 0; tick < 50; tick += 1) {
      for (let i = 0; i < 800; i += 1) await loadMaintenanceFlag();
      vi.setSystemTime(Date.now() + 100);
    }

    // 40,000 requests, one read per 2s TTL across five seconds: three, measured.
    expect(findUnique.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(findUnique.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it('re-reads once the TTL has passed', async () => {
    vi.useFakeTimers();
    findUnique.mockResolvedValue(rowFor(false));
    await loadMaintenanceFlag();
    expect(findUnique).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + TTL_MS - 1);
    await loadMaintenanceFlag();
    expect(findUnique).toHaveBeenCalledTimes(1); // still warm

    vi.setSystemTime(Date.now() + 2);
    await loadMaintenanceFlag();
    expect(findUnique).toHaveBeenCalledTimes(2); // cold again
  });

  it('observes a write immediately when the writer invalidates', async () => {
    findUnique.mockResolvedValue(rowFor(false));
    expect(await loadMaintenanceFlag()).toBe(false);
    expect(findUnique).toHaveBeenCalledTimes(1);

    // The owner route writes the row, then invalidates.
    findUnique.mockResolvedValue(rowFor(true));
    invalidateMaintenanceFlag();
    expect(await loadMaintenanceFlag()).toBe(true);
    expect(findUnique).toHaveBeenCalledTimes(2);
  });

  it('does not let a read that predates a flip commit its stale answer', async () => {
    let resolveRead;
    findUnique.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRead = resolve;
        })
    );

    const inFlight = loadMaintenanceFlag(); // read starts while the row says false
    invalidateMaintenanceFlag(); // the flip happens before that read resolves
    resolveRead(rowFor(false)); // ...and the read comes back with the old value
    expect(await inFlight).toBe(false);

    // The cache must be cold, so the next request reads the new state rather
    // than serving the pre-flip answer for a full TTL.
    findUnique.mockResolvedValue(rowFor(true));
    expect(await loadMaintenanceFlag()).toBe(true);
    expect(findUnique).toHaveBeenCalledTimes(2);
  });

  it('retains a known OFF state on a database error and backs off by one TTL', async () => {
    vi.useFakeTimers();
    findUnique.mockRejectedValue(new Error('connection refused'));
    expect(await loadMaintenanceFlag()).toBe(false);

    // A dead database must not be queried once per request...
    for (let i = 0; i < 100; i += 1) await loadMaintenanceFlag();
    expect(findUnique).toHaveBeenCalledTimes(1);

    // ...but the next miss retries rather than pinning a stale answer forever.
    findUnique.mockResolvedValue(rowFor(false));
    vi.setSystemTime(Date.now() + TTL_MS + 1);
    await loadMaintenanceFlag();
    expect(findUnique).toHaveBeenCalledTimes(2);
  });

  it('keeps a cached ON sticky while the database is unreachable', async () => {
    findUnique.mockResolvedValue(rowFor(true));
    expect(await loadMaintenanceFlag({ fresh: true })).toBe(true);

    vi.useFakeTimers();
    findUnique.mockRejectedValue(new Error('connection refused'));
    vi.setSystemTime(Date.now() + TTL_MS + 1);
    expect(await loadMaintenanceFlag()).toBe(true);
  });

  /* A cross-file invariant with no behavioural test behind it: the cache is only
     safe because the writer invalidates it. Delete that one call and a flip
     silently takes up to a TTL to reach the instance that made it — the exact
     promise the owner panel makes to whoever is holding the kill switch. A route
     test would need owner auth, a real row and a live database; this asserts the
     ordering directly. */
  it('invalidates the cache after the owner writes the flag', () => {
    const source = readFileSync(join(repoRoot, 'src/routes/proseOwner.js'), 'utf8');
    const write = source.indexOf('platformSetting.upsert');
    const invalidate = source.indexOf('invalidateMaintenanceFlag()');
    expect(write).toBeGreaterThan(-1);
    expect(invalidate).toBeGreaterThan(write);
  });

  describe('through the gate', () => {
    it('blocks a normal request while the cached flag is on', async () => {
      findUnique.mockResolvedValue(rowFor(true));
      await loadMaintenanceFlag({ fresh: true });

      const { passed, res } = await gate();
      expect(passed).toBe(false);
      expect(res.statusCode).toBe(503);
      expect(res.body.error.code).toBe('MAINTENANCE_MODE');
    });

    it('only allows a current session belonging to the real owner to bypass maintenance', async () => {
      process.env.JWT_SECRET = process.env.JWT_SECRET || 'maintenance-test-secret';
      const token = jwt.sign({ userId: 'owner', ownerMode: true, sessionVersion: 0 }, process.env.JWT_SECRET);
      const account = { id: 'owner', email: 'owner@example.test', disabled: false, sessionVersion: 0 };
      findUser.mockResolvedValue(account);
      expect((await gate({ maintenanceMode: true }, { headers: { authorization: `Bearer ${token}` } })).passed).toBe(true);
      for (const invalid of [{ ...account, email: 'member@example.test' }, { ...account, disabled: true }, { ...account, sessionVersion: 1 }]) {
        findUser.mockResolvedValue(invalid);
        expect((await gate({ maintenanceMode: true }, { headers: { authorization: `Bearer ${token}` } })).res.statusCode).toBe(503);
      }
    });

    it('lets requests through while the flag is off', async () => {
      findUnique.mockResolvedValue(rowFor(false));
      const { passed, res } = await gate();
      expect(passed).toBe(true);
      expect(res.statusCode).toBeNull();
    });

    it('honours a flag already loaded onto res.locals without querying again', async () => {
      findUnique.mockResolvedValue(rowFor(true));
      const { passed, res } = await gate({ maintenanceMode: true });
      expect(passed).toBe(false);
      expect(res.statusCode).toBe(503);
      expect(findUnique).not.toHaveBeenCalled();
    });

    /* The gate is a hard kill-switch with exactly one exit: the owner panel.
       Reaching it needs an owner-mode token, tokens are minted only at
       /api/auth/login, and the client only decides who is signed in after
       /api/auth/me. Block either and the platform cannot be reopened from the
       product at all — only by editing PlatformSetting in the database. These
       pin that the exit exists. */
    it('lets the owner sign in while maintenance is on', async () => {
      findUnique.mockResolvedValue(rowFor(true));
      await loadMaintenanceFlag({ fresh: true });

      const { passed, res } = await gate(
        {},
        { path: '/api/auth/login', method: 'POST', originalUrl: '/api/auth/login' }
      );
      expect(passed).toBe(true);
      expect(res.statusCode).toBeNull();
    });

    it('lets the session bootstrap through while maintenance is on', async () => {
      findUnique.mockResolvedValue(rowFor(true));
      await loadMaintenanceFlag({ fresh: true });

      const { passed } = await gate(
        {},
        { path: '/api/auth/me', method: 'GET', originalUrl: '/api/auth/me' }
      );
      expect(passed).toBe(true);
    });

    it('keeps the owner panel reachable so the lock can be lifted', async () => {
      findUnique.mockResolvedValue(rowFor(true));
      await loadMaintenanceFlag({ fresh: true });

      const { passed } = await gate(
        {},
        {
          path: '/api/prose-owner/maintenance',
          method: 'POST',
          originalUrl: '/api/prose-owner/maintenance',
        }
      );
      expect(passed).toBe(true);
    });

    it('still closes everything else, including the demo and public join', async () => {
      findUnique.mockResolvedValue(rowFor(true));
      await loadMaintenanceFlag({ fresh: true });

      for (const path of ['/api/demo/session', '/api/live/ABC123/join', '/api/portal/join']) {
        const { passed, res } = await gate({}, { path, method: 'POST', originalUrl: path });
        expect(passed, `${path} should stay blocked`).toBe(false);
        expect(res.statusCode).toBe(503);
      }
    });
  });
});
