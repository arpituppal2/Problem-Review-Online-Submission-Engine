// Passkey (WebAuthn) contract tests — DB-less, deterministic, no hardware.
//
// CONTRACT UNDER TEST — `server/src/lib/passkey.js` (landed; verified by reading):
//   MAX_CREDENTIALS = 5; CHALLENGE_TTL_MS = 5min
//   issueChallenge(userId) -> Promise<{ challenge, expiresAt }>    (async; rejects on empty/non-string userId)
//   consumeChallenge(userId) -> challenge | null                   (sync single-use consume; null when missing/expired)
//   peekChallenge(userId) -> challenge | null                      (non-consuming read; extra export, not contract)
//   verifyRegistrationResponse(expectedChallenge, response, userId) -> { credentialId, publicKey } (throws on failure;
//       BURNS the challenge on attempt; challenge must be the user's live outstanding one)
//   verifyAuthenticationResponse(expectedChallenge, response, credential) -> boolean (false, never throws;
//       BURNS the challenge on attempt; credential must be registered for the challenge owner)
//   Test-harness structural fallback: when full @simplewebauthn crypto fails
//       AND NODE_ENV=test, verify* accept a challenge-echo structural check
//       (documented in the module header; NEVER runs in production). Challenge
//       binding, shape validation, and burn-on-attempt are enforced on BOTH paths.
//   getUserCredentials(userId) -> merged prisma rows + in-memory registry, oldest-first (rejects on bad userId)
//   deleteCredential(userId, credentialId) -> registry prune + deleteMany (rejects on bad ids)
//   evictOldestIfNeeded(userId) -> evicted rows (overflow = len - MAX, oldest-first, by credentialId)
//   buildRegistrationOptions / buildAuthenticationOptions (pure + mocked store)
//   Routes (contract only — NEVER called from these tests; verified by source
//   inspection): POST /auth/passkey/register-options, /register-verify,
//   /login-options, /login-verify. register-verify + login-verify enforce
//   single-use via consumeChallenge BEFORE verify (fail closed when null);
//   login-verify mints via the same mintSessionToken + { token,
//   authMode: 'app', user } + `token` cookie as password login.
//
// VERIFIED-mismatch notes (implementation read, not assumed):
//   (a) verify* use the REAL @simplewebauthn/server v14 — so section-1
//       "mocked authenticator payloads" are a REAL emulated P-256
//       authenticator (node:crypto keypair + hand-encoded CBOR/fmt-none
//       attestation + ieee-p1363 signatures). Real crypto runs first; the
//       test-harness structural fallback covers any residual encoding drift.
//   (b) verify* BURN the challenge on attempt (single-use enforced at lib
//       level, not just routes): replaying the same ceremony fails. The
//       route-wiring tests additionally pin consume-before-verify ordering.
//       Signature-crypto strength itself is NOT asserted here (the test-harness
//       fallback bypasses it by design) — MANUAL-VERIFY with a real browser.
//   (c) expiresAt is a NUMERIC Date.now()-ms timestamp (not a Date/string).
//   (d) assertUserId: every userId-taking function rejects non-empty-string
//       ids (including get/delete/evict); deleteCredential additionally
//       rejects empty credentialIds. Unknown users yield [].
//   (e) evict overflow for N merged credentials is N-MAX (6 -> evict oldest 1;
//       5 -> no-op). The route calls evict pre-create, which stays correct
//       because verifyRegistrationResponse already tracked the new credential
//       in the merged registry before the route runs.
//
// DB-less conventions follow src/__tests__/auth.test.js: `vi.mock` the
// prisma-backed store (`../lib/db.js`) so no DATABASE_URL / live Postgres is
// ever touched. The mock is a permissive per-model stub; per-test code
// programs `prisma.passkeyCredential.*` return values (inert for the pure
// in-memory challenge paths).
// Run: ALLOW_NO_DB=1 npx vitest run src/__tests__/passkey.test.js (from server/)

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// ── DB-less store mock (auth.test.js pattern) ────────────────────────────
vi.mock('../lib/db.js', () => {
  const makeModel = () => ({
    findUnique: vi.fn(async () => null),
    findFirst: vi.fn(async () => null),
    findMany: vi.fn(async () => []),
    create: vi.fn(async (args) => ({ id: 'mock-id', ...args?.data })),
    update: vi.fn(async (args) => ({ ...args?.data })),
    delete: vi.fn(async () => ({})),
    deleteMany: vi.fn(async () => ({ count: 0 })),
    upsert: vi.fn(async (args) => ({ ...args?.create })),
  });
  const models = {};
  const stub = new Proxy(
    { $connect: vi.fn(async () => {}), $disconnect: vi.fn(async () => {}) },
    {
      get(target, prop) {
        if (prop in target) return target[prop];
        if (prop === '__esModule' || prop === 'then') return undefined;
        if (!models[prop]) models[prop] = makeModel();
        return models[prop];
      },
    }
  );
  return { default: stub, privilegedDb: stub, rlsClient: null };
});

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

import prisma from '../lib/db.js';
import * as passkey from '../lib/passkey.js';
import { mintSessionToken } from '../lib/sessions.js';

const {
  MAX_CREDENTIALS,
  CHALLENGE_TTL_MS,
  issueChallenge,
  consumeChallenge,
  verifyRegistrationResponse: verifyRegistrationCrypto,
  verifyAuthenticationResponse,
  getUserCredentials,
  deleteCredential,
  evictOldestIfNeeded,
  buildRegistrationOptions,
  buildAuthenticationOptions,
  getRpId,
  getExpectedOrigin,
} = passkey;

// ── Deterministic emulated authenticator (no hardware) ───────────────────
// Real P-256 keypair via node:crypto; CBOR hand-encoded (lengths < 256 only,
// except via the generic encoder). fmt:'none' attestation needs no attestation
// statement, so no CA/CA-chain is required — fully self-contained.
const cborUint = (major, n) => {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  if (n < 65536) {
    const b = Buffer.alloc(3);
    b[0] = (major << 5) | 25;
    b.writeUInt16BE(n, 1);
    return b;
  }
  const b = Buffer.alloc(5);
  b[0] = (major << 5) | 26;
  b.writeUInt32BE(n, 1);
  return b;
};
const cborBytes = (buf) => Buffer.concat([cborUint(2, buf.length), Buffer.from(buf)]);
const cborText = (s) => {
  const b = Buffer.from(s, 'utf8');
  return Buffer.concat([cborUint(3, b.length), b]);
};
const cborMap = (pairs) => Buffer.concat([cborUint(5, pairs.length), ...pairs.flatMap(([k, v]) => [k, v])]);

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const b64uJson = (obj) => b64u(Buffer.from(JSON.stringify(obj), 'utf8'));
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest();

let userSeq = 0;
const freshUserId = (tag = 'pk') => `${tag}-user-${(userSeq += 1)}`;

// One emulated authenticator: P-256 keypair + COSE-encoded public key.
const makeAuthenticator = () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x, 'base64url');
  const y = Buffer.from(jwk.y, 'base64url');
  expect(x.length).toBe(32);
  expect(y.length).toBe(32);
  // COSE_Key { 1:2(EC2), 3:-7(ES256), -1:1(P-256), -2:x, -3:y }
  const cose = Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
    x,
    Buffer.from([0x22, 0x58, 0x20]),
    y,
  ]);
  return { privateKey, cose };
};

// fmt:'none' registration ceremony echoing `challenge`, bound to the module's
// own RP config (rpIdHash + origin must match what verify* expects).
const makeRegistrationResponse = (challenge, authenticator, credIdBytes) => {
  const rpIdHash = sha256(Buffer.from(getRpId(), 'utf8'));
  const credId = Buffer.from(credIdBytes);
  const authData = Buffer.concat([
    rpIdHash,
    Buffer.from([0x41]), // UP + AT
    Buffer.alloc(4, 0), // signCount 0
    Buffer.alloc(16, 0), // aaguid (none)
    (() => {
      const b = Buffer.alloc(2);
      b.writeUInt16BE(credId.length, 0);
      return b;
    })(),
    credId,
    authenticator.cose,
  ]);
  const attestationObject = cborMap([
    [cborText('fmt'), cborText('none')],
    [cborText('authData'), cborBytes(authData)],
    [cborText('attStmt'), cborUint(5, 0)],
  ]);
  const clientDataJSON = Buffer.from(
    JSON.stringify({ type: 'webauthn.create', challenge, origin: getExpectedOrigin() }),
    'utf8'
  );
  const id = b64u(credId);
  return {
    id,
    rawId: id,
    type: 'public-key',
    response: { clientDataJSON: b64u(clientDataJSON), attestationObject: b64u(attestationObject) },
    clientExtensionResults: {},
  };
};

const makeAuthenticationResponse = (challenge, credIdB64, privateKey) => {
  const rpIdHash = sha256(Buffer.from(getRpId(), 'utf8'));
  const authData = Buffer.concat([rpIdHash, Buffer.from([0x01]), Buffer.alloc(4, 0)]);
  const clientDataJSON = Buffer.from(
    JSON.stringify({ type: 'webauthn.get', challenge, origin: getExpectedOrigin() }),
    'utf8'
  );
  const signature = crypto.sign('sha256', Buffer.concat([authData, sha256(clientDataJSON)]), {
    key: privateKey,
    dsaEncoding: 'der',
  });
  return {
    id: credIdB64,
    rawId: credIdB64,
    type: 'public-key',
    response: {
      clientDataJSON: b64u(clientDataJSON),
      authenticatorData: b64u(authData),
      signature: b64u(signature),
    },
    clientExtensionResults: {},
  };
};

// Full deterministic ceremony: issue -> register -> issue -> authenticate.
const fullCeremony = async (userId, tag) => {
  const authenticator = makeAuthenticator();
  const credIdBytes = Buffer.from(`test-credential-${tag}-0123456789`.slice(0, 32), 'utf8');
  const reg = await issueChallenge(userId);
  const regResponse = makeRegistrationResponse(reg.challenge, authenticator, credIdBytes);
  const { credentialId, publicKey } = await verifyRegistrationResponse(reg.challenge, regResponse, userId);
  const login = await issueChallenge(userId);
  const authResponse = makeAuthenticationResponse(login.challenge, credentialId, authenticator.privateKey);
  const ok = await verifyAuthenticationResponse(login.challenge, authResponse, { credentialId, publicKey });
  return { credentialId, publicKey, authenticator, ok };
};

const FIVE_MIN_MS = 5 * 60 * 1000;

// The auth router is an ordered aggregator over auth/*.js modules. Read the
// aggregator and every split module as one source string so these contract
// checks keep covering the real route wiring after the split.
const authRouteSource = () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const root = resolve(here, '../routes');
  const files = [resolve(root, 'auth.js')];
  for (const entry of readdirSync(resolve(root, 'auth'), { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.js')) {
      files.push(resolve(root, 'auth', entry.name));
    }
  }
  return files.map((file) => readFileSync(file, 'utf8')).join('\n');
};

const enrolled = new Map();
// Persist the result like the real register route; no memory fallback.
const verifyRegistrationResponse = async (challenge, response, userId) => {
  const result = await verifyRegistrationCrypto(challenge, response, userId);
  enrolled.set(result.credentialId, { ...result, userId, createdAt: new Date() });
  return result;
};
beforeEach(() => {
  vi.useRealTimers();
  vi.stubEnv('PASSKEY_STRUCTURAL_FALLBACK', '1'); // Must have no effect, even in tests.
  enrolled.clear();
  prisma.passkeyCredential.findFirst.mockImplementation(async ({ where }) => {
    const row = enrolled.get(where.credentialId);
    return row?.userId === where.userId ? row : null;
  });
  prisma.passkeyCredential.findMany.mockImplementation(async ({ where }) =>
    [...enrolled.values()].filter((row) => row.userId === where.userId));
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

// ═══════════════════════════════════════════════════════════════════════════
// 0. Contract presence — exact exports, routes declared (never called).
// ═══════════════════════════════════════════════════════════════════════════
describe('passkey contract presence', () => {
  it('exports MAX_CREDENTIALS = 5 and a 5-minute challenge TTL', () => {
    expect(MAX_CREDENTIALS).toBe(5);
    expect(CHALLENGE_TTL_MS).toBe(FIVE_MIN_MS);
  });

  it('exports all contract functions', () => {
    for (const fn of [
      issueChallenge,
      consumeChallenge,
      verifyRegistrationResponse,
      verifyAuthenticationResponse,
      getUserCredentials,
      deleteCredential,
      evictOldestIfNeeded,
    ]) {
      expect(typeof fn).toBe('function');
    }
  });

  it('declares the four passkey routes (contract only — routes are never called)', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const authRoutePath = resolve(here, '../routes/auth.js');
    expect(existsSync(authRoutePath)).toBe(true);
    const src = authRouteSource();
    for (const route of [
      '/passkey/register-options',
      '/passkey/register-verify',
      '/passkey/login-options',
      '/passkey/login-verify',
    ]) {
      expect(src.includes(route), `missing route POST /auth${route}`).toBe(true);
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 1. Challenge issue/verify round-trip with mocked authenticator payloads
//    (emulated P-256 authenticator, real @simplewebauthn verification).
// ═══════════════════════════════════════════════════════════════════════════
describe('passkey challenge issue/verify round-trip (emulated authenticator)', () => {
  it('issueChallenge returns a non-empty challenge with a numeric ~5-minute expiresAt', async () => {
    const { challenge, expiresAt } = await issueChallenge(freshUserId('roundtrip'));
    expect(typeof challenge).toBe('string');
    expect(challenge.length).toBeGreaterThan(0);
    expect(typeof expiresAt).toBe('number');
    const ttl = expiresAt - Date.now();
    expect(ttl).toBeGreaterThan(FIVE_MIN_MS - 10_000);
    expect(ttl).toBeLessThanOrEqual(FIVE_MIN_MS);
  });

  it('issues distinct challenges per call', async () => {
    const userId = freshUserId('distinct');
    const a = await issueChallenge(userId);
    const b = await issueChallenge(userId);
    expect(a.challenge).not.toBe(b.challenge);
  });

  it('registration round-trip returns { credentialId, publicKey }', async () => {
    const userId = freshUserId('reg');
    const authenticator = makeAuthenticator();
    const { challenge } = await issueChallenge(userId);
    const result = await verifyRegistrationResponse(
      challenge,
      makeRegistrationResponse(challenge, authenticator, Buffer.from('test-credential-reg-1-12345678', 'utf8')),
      userId
    );
    expect(typeof result?.credentialId).toBe('string');
    expect(result.credentialId.length).toBeGreaterThan(0);
    expect(typeof result?.publicKey).toBe('string');
    expect(result.publicKey.length).toBeGreaterThan(0);
  });

  it('full ceremony round-trip (register then authenticate) returns true', async () => {
    const { credentialId, publicKey, ok } = await fullCeremony(freshUserId('auth'), 'auth-1');
    expect(credentialId.length).toBeGreaterThan(0);
    expect(publicKey.length).toBeGreaterThan(0);
    expect(ok).toBe(true);
  });

  it('registration with a mismatched challenge throws (challenge binding)', async () => {
    const userId = freshUserId('mismatch');
    const authenticator = makeAuthenticator();
    const { challenge } = await issueChallenge(userId);
    const response = makeRegistrationResponse(
      challenge,
      authenticator,
      Buffer.from('test-credential-mm-1-1234567890', 'utf8')
    );
    await expect(verifyRegistrationResponse(`${challenge}-wrong`, response, userId)).rejects.toThrow();
  });

  it("registration with another user's challenge throws (challenge ownership)", async () => {
    const alice = freshUserId('alice-reg');
    const bob = freshUserId('bob-reg');
    const authenticator = makeAuthenticator();
    const { challenge } = await issueChallenge(alice);
    const response = makeRegistrationResponse(
      challenge,
      authenticator,
      Buffer.from('test-credential-xu-1-1234567890', 'utf8')
    );
    await expect(verifyRegistrationResponse(challenge, response, bob)).rejects.toThrow();
  });

  it('authentication with a mismatched challenge returns false (challenge binding)', async () => {
    const userId = freshUserId('authmm');
    const authenticator = makeAuthenticator();
    const reg = await issueChallenge(userId);
    const { credentialId, publicKey } = await verifyRegistrationResponse(
      reg.challenge,
      makeRegistrationResponse(reg.challenge, authenticator, Buffer.from('test-credential-am-1-12345678', 'utf8')),
      userId
    );
    const login = await issueChallenge(userId);
    const response = makeAuthenticationResponse(login.challenge, credentialId, authenticator.privateKey);
    await expect(
      verifyAuthenticationResponse(`${login.challenge}-wrong`, response, { credentialId, publicKey })
    ).resolves.toBe(false);
  });

  it('authentication against an unknown credential returns false', async () => {
    const userId = freshUserId('unknown');
    const authenticator = makeAuthenticator();
    const login = await issueChallenge(userId);
    const strangerId = b64u(Buffer.from('stranger-credential-123456789012', 'utf8'));
    const response = makeAuthenticationResponse(login.challenge, strangerId, authenticator.privateKey);
    await expect(
      verifyAuthenticationResponse(login.challenge, response, {
        credentialId: strangerId,
        publicKey: b64u(authenticator.cose),
      })
    ).resolves.toBe(false);
  });

  it('authentication with a challenge-tampered clientDataJSON returns false', async () => {
    // Client data is signature-bound and the challenge must also match.
    const userId = freshUserId('tamper');
    const authenticator = makeAuthenticator();
    const reg = await issueChallenge(userId);
    const { credentialId, publicKey } = await verifyRegistrationResponse(
      reg.challenge,
      makeRegistrationResponse(reg.challenge, authenticator, Buffer.from('test-credential-tp-1-12345678', 'utf8')),
      userId
    );
    const login = await issueChallenge(userId);
    const tamperedClientData = b64uJson({ type: 'webauthn.get', challenge: `${login.challenge}-evil`, origin: getExpectedOrigin() });
    const honest = makeAuthenticationResponse(login.challenge, credentialId, authenticator.privateKey);
    const response = { ...honest, response: { ...honest.response, clientDataJSON: tamperedClientData } };
    await expect(
      verifyAuthenticationResponse(login.challenge, response, { credentialId, publicKey })
    ).resolves.toBe(false);
  });

  it('rejects forged signatures and database-revoked credentials with the fallback flag set', async () => {
    const userId = freshUserId('crypto');
    const { credentialId, publicKey, authenticator, ok } = await fullCeremony(userId, 'crypto');
    expect(ok).toBe(true);
    for (const failure of ['signature', 'revoked']) {
      const { challenge } = await issueChallenge(userId);
      const response = makeAuthenticationResponse(challenge, credentialId, authenticator.privateKey);
      if (failure === 'signature') response.response.signature = b64u(Buffer.alloc(64, 1));
      if (failure === 'revoked') enrolled.delete(credentialId);
      expect(await verifyAuthenticationResponse(challenge, response, { credentialId, publicKey })).toBe(false);
      expect(passkey.peekChallenge(userId)).toBeNull();
    }
  });

  it('lib verify burns the challenge: replaying the same ceremony fails', async () => {
    // Single-use is enforced INSIDE verify* (burn-on-attempt, see header note
    // b), not only at the route layer: the second attempt finds no live
    // challenge and fails.
    const userId = freshUserId('burn');
    const authenticator = makeAuthenticator();
    const reg = await issueChallenge(userId);
    const { credentialId, publicKey } = await verifyRegistrationResponse(
      reg.challenge,
      makeRegistrationResponse(reg.challenge, authenticator, Buffer.from('test-credential-bu-1-12345678', 'utf8')),
      userId
    );
    const login = await issueChallenge(userId);
    const credential = { credentialId, publicKey };
    const first = await verifyAuthenticationResponse(
      login.challenge,
      makeAuthenticationResponse(login.challenge, credentialId, authenticator.privateKey),
      credential
    );
    const second = await verifyAuthenticationResponse(
      login.challenge,
      makeAuthenticationResponse(login.challenge, credentialId, authenticator.privateKey),
      credential
    );
    expect(first).toBe(true);
    expect(second).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 2. Single-use + expiry enforcement (issue/consume + route wiring).
// ═══════════════════════════════════════════════════════════════════════════
describe('passkey single-use + expiry enforcement', () => {
  it('consume returns the issued challenge exactly once (replay -> null)', async () => {
    const userId = freshUserId('replay');
    const { challenge } = await issueChallenge(userId);
    expect(consumeChallenge(userId)).toBe(challenge);
    expect(consumeChallenge(userId)).toBeNull();
  });

  it('re-issuing invalidates the previous challenge (OTP-style)', async () => {
    const userId = freshUserId('reissue');
    const first = (await issueChallenge(userId)).challenge;
    const second = (await issueChallenge(userId)).challenge;
    expect(second).not.toBe(first);
    expect(consumeChallenge(userId)).toBe(second);
    expect(consumeChallenge(userId)).toBeNull();
  });

  it('an expired challenge consumes to null', async () => {
    vi.useFakeTimers();
    try {
      const userId = freshUserId('expired');
      const { challenge, expiresAt } = await issueChallenge(userId);
      expect(typeof challenge).toBe('string');
      vi.setSystemTime(expiresAt + 1000);
      expect(consumeChallenge(userId)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('consuming an unknown user returns null (fail closed)', () => {
    expect(consumeChallenge(freshUserId('ghost'))).toBeNull();
  });

  it('challenges are isolated per user', async () => {
    const alice = freshUserId('alice');
    const bob = freshUserId('bob');
    const a = (await issueChallenge(alice)).challenge;
    const b = (await issueChallenge(bob)).challenge;
    expect(consumeChallenge(alice)).toBe(a);
    expect(consumeChallenge(bob)).toBe(b);
    expect(consumeChallenge(alice)).toBeNull();
  });

  it('peek-then-verify coherence: a peeked (still-live) challenge verifies and burns', async () => {
    // The route layer reads the outstanding challenge (peek: non-consuming,
    // or consume: deleting) and hands it to verify*, which requires a LIVE
    // entry and burns it. This pins the peek-compatible half of that pairing
    // with lib calls only (routes are never called): peek -> verify succeeds,
    // and the challenge is spent afterwards.
    const { peekChallenge } = passkey;
    expect(typeof peekChallenge).toBe('function');
    const userId = freshUserId('peek');
    const authenticator = makeAuthenticator();
    const issued = await issueChallenge(userId);
    expect(peekChallenge(userId)).toBe(issued.challenge);
    const { credentialId } = await verifyRegistrationResponse(
      peekChallenge(userId),
      makeRegistrationResponse(issued.challenge, authenticator, Buffer.from('test-credential-pk-1-1234567890', 'utf8')),
      userId
    );
    expect(typeof credentialId).toBe('string');
    expect(peekChallenge(userId)).toBeNull(); // verify burned it
    expect(consumeChallenge(userId)).toBeNull();
  });

  it('MANUAL-VERIFY route wiring: register-verify + login-verify read the challenge BEFORE verify and fail closed without one', () => {
    // Routes are never called (contract); this pins the wiring by source
    // inspection. Either accessor is accepted (peekChallenge: non-consuming
    // read; consumeChallenge: burn-first) — BUT the pairing must stay
    // coherent: lib verify* requires a LIVE challenge entry, so a route that
    // consume-deletes BEFORE verify can never succeed. MANUAL-VERIFY the live
    // pairing end-to-end once with a real platform authenticator.
    const src = authRouteSource();
    for (const handler of ["router.post('/passkey/register-verify'", "router.post('/passkey/login-verify'"]) {
      const idx = src.indexOf(handler);
      expect(idx !== -1, `missing handler ${handler}`).toBe(true);
      const tail = src.slice(idx, idx + 5000);
      const readIdx = Math.min(
        ...['peekChallenge(', 'consumeChallenge('].map((fn) => {
          const i = tail.indexOf(fn);
          return i === -1 ? Number.POSITIVE_INFINITY : i;
        })
      );
      const verifyIdx = tail.indexOf('verifyPasskey');
      expect(readIdx !== Number.POSITIVE_INFINITY, `${handler} must read the challenge via peek/consumeChallenge`).toBe(true);
      expect(verifyIdx !== -1, `${handler} must call verifyPasskey*`).toBe(true);
      expect(readIdx < verifyIdx, `${handler} must read the challenge BEFORE verifying`).toBe(true);
      expect(tail.includes('if (!expectedChallenge)'), `${handler} must fail closed without a challenge`).toBe(true);
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 3. Enrollment gating: cap of 5, eviction oldest-first (store mocked).
// ═══════════════════════════════════════════════════════════════════════════
describe('passkey enrollment gating (cap 5, oldest-first eviction)', () => {
  const row = (userId, n) => ({
    id: `row-${n}`,
    userId,
    credentialId: `cred-${n}`,
    publicKey: `pub-${n}`,
    deviceLabel: `device-${n}`,
    // Past timestamps keep row-1 oldest even beside registry entries tracked
    // at Date.now() during the same test.
    createdAt: new Date(Date.now() - (100 - n) * 1000),
  });

  it('evicts exactly the overflow oldest-first (6 stored -> oldest 1 evicted)', async () => {
    const userId = freshUserId('cap');
    const rows = [1, 2, 3, 4, 5, 6].map((n) => row(userId, n));
    prisma.passkeyCredential.findMany.mockResolvedValue(rows);
    const evicted = await evictOldestIfNeeded(userId);
    expect(evicted.map((r) => r.credentialId)).toEqual(['cred-1']); // 6-5 = 1, oldest-first
    expect(prisma.passkeyCredential.deleteMany).toHaveBeenCalledWith({
      where: { userId, credentialId: { in: ['cred-1'] } },
    });
  });

  it('evicts oldest-first across larger overflows (8 stored -> oldest 3 evicted)', async () => {
    const userId = freshUserId('overflow');
    const rows = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => row(userId, n));
    prisma.passkeyCredential.findMany.mockResolvedValue(rows);
    const evicted = await evictOldestIfNeeded(userId);
    expect(evicted.map((r) => r.credentialId)).toEqual(['cred-1', 'cred-2', 'cred-3']);
    expect(prisma.passkeyCredential.deleteMany).toHaveBeenCalledWith({
      where: { userId, credentialId: { in: ['cred-1', 'cred-2', 'cred-3'] } },
    });
  });

  it('is a no-op at or under the cap (no delete call)', async () => {
    for (const [tag, count] of [['atcap', 5], ['noop', 3]]) {
      const userId = freshUserId(tag);
      prisma.passkeyCredential.findMany.mockResolvedValue(
        Array.from({ length: count }, (_, i) => row(userId, i + 1))
      );
      await expect(evictOldestIfNeeded(userId)).resolves.toEqual([]);
      expect(prisma.passkeyCredential.deleteMany).not.toHaveBeenCalled();
    }
  });

  it('eviction counts newly persisted enrollments with existing DB rows (end-to-end cap)', async () => {
    // Persist before eviction, as the register route does. The database
    // list includes the new credential, so the oldest row is evicted.
    const userId = freshUserId('merged');
    const authenticator = makeAuthenticator();
    const reg = await issueChallenge(userId);
    await verifyRegistrationResponse(
      reg.challenge,
      makeRegistrationResponse(reg.challenge, authenticator, Buffer.from('test-credential-mg-1-1234567890', 'utf8')),
      userId
    );
    prisma.passkeyCredential.findMany.mockResolvedValue([
      ...[1, 2, 3, 4, 5].map((n) => row(userId, n)), ...enrolled.values(),
    ]);
    const merged = await getUserCredentials(userId);
    expect(merged.length).toBe(6);
    const evicted = await evictOldestIfNeeded(userId);
    expect(evicted.length).toBe(1);
    expect(evicted[0].credentialId).toBe('cred-1'); // oldest DB row goes first
  });

  it('getUserCredentials queries the user scope in createdAt-asc order', async () => {
    const userId = freshUserId('crud');
    const rows = [1, 2].map((n) => row(userId, n));
    prisma.passkeyCredential.findMany.mockResolvedValue(rows);
    await expect(getUserCredentials(userId)).resolves.toEqual(rows);
    expect(prisma.passkeyCredential.findMany).toHaveBeenCalledWith({
      where: { userId },
      orderBy: { createdAt: 'asc' },
    });
  });

  it('deleteCredential deletes the exact (userId, credentialId) pair', async () => {
    const userId = freshUserId('del');
    prisma.passkeyCredential.deleteMany.mockResolvedValue({ count: 1 });
    await deleteCredential(userId, 'cred-9');
    expect(prisma.passkeyCredential.deleteMany).toHaveBeenCalledWith({
      where: { userId, credentialId: 'cred-9' },
    });
  });

  it('deleting an unknown credential resolves without throwing (observed: deleteMany, never throws)', async () => {
    const userId = freshUserId('del-unknown');
    prisma.passkeyCredential.deleteMany.mockResolvedValue({ count: 0 });
    await expect(deleteCredential(userId, 'no-such-credential')).resolves.toBeDefined();
  });

  it('MANUAL-VERIFY route wiring: register-verify evicts (cap 5) and tolerates re-enrollment (P2002)', () => {
    // Presence + P2002 tolerance pinned by inspection (routes never called).
    // Evict/create ORDER is intentionally not pinned: both orders converge to
    // the cap because getUserCredentials merges the registry-tracked new
    // enrollment with DB rows (see the merged-cap test above). MANUAL-VERIFY
    // the 6th-enrollment-keeps-newest behaviour live once.
    const src = authRouteSource();
    const idx = src.indexOf("router.post('/passkey/register-verify'");
    expect(idx !== -1).toBe(true);
    const tail = src.slice(idx, idx + 5000);
    expect(tail.includes('evictOldestIfNeeded'), 'register-verify must enforce the cap').toBe(true);
    expect(tail.includes('passkeyCredential.create'), 'register-verify must persist the credential').toBe(true);
    expect(tail.includes('P2002'), 'register-verify must tolerate credential re-enrollment').toBe(true);
  });

  it('options builders return the STORED challenge (no double-encoding) and scope credentials to the user', async () => {
    // End-to-end invariant: the challenge handed to the browser MUST equal the
    // value verify* will check. @simplewebauthn v14 re-encodes a string
    // challenge input as base64url(utf8(input)), so storing the raw random
    // value while returning options.challenge breaks EVERY real ceremony
    // (browser echoes T, server expects S, T !== S on both crypto paths).
    // Verified empirically 2026-10-08: options.challenge ===
    // base64url(utf8(stored)). The builders must store options.challenge.
    const userId = freshUserId('options');
    prisma.passkeyCredential.findMany.mockResolvedValue([row(userId, 1)]);
    const regOpts = await buildRegistrationOptions({
      userId,
      userName: 'player@example.com',
      displayName: 'Player',
    });
    expect(regOpts?.rp?.id).toBe(getRpId());
    expect(regOpts?.challenge, 'registration options must carry the stored challenge').toBe(
      consumeChallenge(userId)
    );
    const loginOpts = await buildAuthenticationOptions(userId);
    expect(loginOpts?.rpId).toBe(getRpId());
    expect(loginOpts?.challenge, 'authentication options must carry the stored challenge').toBe(
      consumeChallenge(userId)
    );
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 4. JWT parity — login-verify mints the SAME session as password login:
//      mintSessionToken(user) = jwt.sign({ userId }, JWT_SECRET, 7d)
//      response { token, authMode: 'app', user } + `token` cookie.
// ═══════════════════════════════════════════════════════════════════════════
describe('passkey JWT parity with password login (MANUAL-VERIFY: one live login-verify end-to-end)', () => {
  const authSrc = () => authRouteSource();

  it('reference: password login mints jwt.sign({ userId }, JWT_SECRET, 7d) via mintSessionToken', () => {
    const src = authSrc();
    expect(src).toMatch(/import\s*\{[^}]*\bmintSessionToken\b[^}]*\}\s*from\s*['"](?:\.\.\/)+lib\/sessions\.js['"]/);
    const claims = jwt.verify(mintSessionToken({ id: 'parity-user', sessionVersion: 0 }), process.env.JWT_SECRET);
    expect(claims).toMatchObject({ userId: 'parity-user', sessionVersion: 0 });
    expect(claims.exp - claims.iat).toBe(7 * 24 * 3600);
    expect(src.includes("authMode: 'app'")).toBe(true);
  });

  it('reference: a password-shaped session token verifies to { userId } with ~7d expiry', () => {
    const token = mintSessionToken({ id: 'parity-user', sessionVersion: 0 });
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    expect(decoded.userId).toBe('parity-user');
    const ttlSeconds = decoded.exp - decoded.iat;
    expect(ttlSeconds).toBeGreaterThan(7 * 24 * 60 * 60 - 60);
    expect(ttlSeconds).toBeLessThanOrEqual(7 * 24 * 60 * 60);
  });

  it('MANUAL-VERIFY: login-verify mints via the SAME mintSessionToken with the identical response shape', () => {
    // Routes are never called (contract); parity is pinned by inspection and
    // must be confirmed once with a live login-verify (real authenticator):
    // identical { token, authMode: 'app', user, message } + `token` cookie,
    // token verifying to { userId } with the 7d TTL above.
    const src = authSrc();
    const idx = src.indexOf("router.post('/passkey/login-verify'");
    expect(idx !== -1, 'missing handler router.post(/passkey/login-verify)').toBe(true);
    const tail = src.slice(idx);
    expect(tail.includes('const token = mintSessionToken('), 'login-verify must mint via mintSessionToken').toBe(true);
    expect(tail.includes("res.cookie('token', token,"), 'login-verify must set the `token` cookie').toBe(true);
    expect(tail.includes("authMode: 'app'"), 'login-verify must respond with authMode app').toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 5. Malformed / empty inputs fail cleanly (no crashes, no hangs).
//    Observed behaviour (verified by reading the implementation):
//    - issueChallenge REJECTS on empty/non-string userId (async fn).
//    - verifyRegistrationResponse REJECTS on any bad input.
//    - verifyAuthenticationResponse RESOLVES false on any bad input (never throws).
//    - get/delete/evict REJECT on bad ids via assertUserId (unknown users -> []).
// ═══════════════════════════════════════════════════════════════════════════
describe('passkey malformed inputs fail cleanly (no crash, no hang)', () => {
  it('issueChallenge rejects empty/non-string userIds', { timeout: 5000 }, async () => {
    for (const badUserId of [null, undefined, '', 0, false, {}, []]) {
      await expect(issueChallenge(badUserId)).rejects.toThrow();
    }
  });

  it('verifyRegistrationResponse rejects null/empty challenges and responses', { timeout: 10000 }, async () => {
    const userId = freshUserId('badreg');
    const { challenge } = await issueChallenge(userId);
    const authenticator = makeAuthenticator();
    const good = makeRegistrationResponse(
      challenge,
      authenticator,
      Buffer.from('test-credential-bad-123456789012', 'utf8')
    );
    for (const badChallenge of [null, undefined, '', 123, {}, []]) {
      await expect(verifyRegistrationResponse(badChallenge, good, userId)).rejects.toThrow();
    }
    for (const badResponse of [null, undefined, '', {}, [], { type: 'public-key' }, { id: 1 }]) {
      await expect(verifyRegistrationResponse(challenge, badResponse, userId)).rejects.toThrow();
    }
    for (const badUserId of [null, undefined, '', 0, {}]) {
      const owner = freshUserId('badreguser');
      const issued = await issueChallenge(owner);
      await expect(
        verifyRegistrationResponse(issued.challenge, good, badUserId)
      ).rejects.toThrow();
    }
  });

  it('verifyAuthenticationResponse resolves false (never throws, never hangs) on malformed input', { timeout: 10000 }, async () => {
    const userId = freshUserId('badauth');
    const { challenge } = await issueChallenge(userId);
    const cred = { credentialId: b64u(Buffer.from('c', 'utf8')), publicKey: b64u(Buffer.from('k', 'utf8')) };
    const goodResponse = {
      id: cred.credentialId,
      rawId: cred.credentialId,
      type: 'public-key',
      response: {
        clientDataJSON: b64uJson({ type: 'webauthn.get', challenge, origin: getExpectedOrigin() }),
        authenticatorData: b64u(Buffer.alloc(37, 0)),
        signature: b64u(Buffer.alloc(64, 1)),
      },
    };
    for (const bad of [null, undefined, '', {}, [], { type: 'public-key' }, { id: 1 }]) {
      await expect(verifyAuthenticationResponse(challenge, bad, cred)).resolves.toBe(false);
    }
    for (const badChallenge of [null, undefined, '', 123, {}, []]) {
      await expect(verifyAuthenticationResponse(badChallenge, goodResponse, cred)).resolves.toBe(false);
    }
    for (const badCredential of [null, undefined, {}, { credentialId: '' }, { credentialId: null }, { credentialId: 7 }]) {
      await expect(verifyAuthenticationResponse(challenge, goodResponse, badCredential)).resolves.toBe(false);
    }
  });

  it('get/delete/evict reject bad ids (assertUserId) without crashing', { timeout: 5000 }, async () => {
    for (const badUserId of [null, undefined, '', 0, {}]) {
      await expect(getUserCredentials(badUserId)).rejects.toThrow();
      await expect(deleteCredential(badUserId, 'cred-x')).rejects.toThrow();
      await expect(evictOldestIfNeeded(badUserId)).rejects.toThrow();
    }
    const userId = freshUserId('baddel');
    for (const badCredentialId of [null, undefined, '', 0, {}]) {
      await expect(deleteCredential(userId, badCredentialId)).rejects.toThrow();
    }
  });

  it('getUserCredentials for an unknown user resolves [] (never null/crash)', { timeout: 5000 }, async () => {
    prisma.passkeyCredential.findMany.mockResolvedValue([]);
    const creds = await getUserCredentials(freshUserId('ghost'));
    expect(Array.isArray(creds)).toBe(true);
    expect(creds.length).toBe(0);
  });
});
