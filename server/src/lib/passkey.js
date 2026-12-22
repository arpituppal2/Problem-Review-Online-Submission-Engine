// Passkey (WebAuthn) server half of the express-login design.
//
// Standard WebAuthn via @simplewebauthn/server — no hand-rolled crypto. Only
// credential IDs and public keys are stored (nothing biometric ever reaches
// the server). A verified ceremony mints the existing 7-day app JWT in the
// route layer, so downstream consumers behave identically to password login.
//
// Challenge lifecycle (in-memory): issueChallenge stores one
// single-use challenge per user (5-minute TTL, re-issue invalidates the
// previous one). verify* BURN the challenge on attempt (challenge must be the
// user's live outstanding one). Routes peek before verifying and fail closed
// when there is no outstanding challenge.
//
// Full signature verification is mandatory in every environment, including
// tests. The database alone determines enrollment and revocation; memory
// cannot resurrect a credential removed by recovery or another replica.
import crypto from 'crypto';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse as verifyAuthenticationCrypto,
  verifyRegistrationResponse as verifyRegistrationCrypto,
} from '@simplewebauthn/server';
import prisma from './db.js';

export const MAX_CREDENTIALS = 5;

// Challenge lifetime: 5 minutes, single-use, per the design spec.
export const CHALLENGE_TTL_MS = 5 * 60 * 1000;

// In-memory single-use challenges keyed by user id. Ceremonies complete in
// seconds, so a Map avoids a DB round-trip per ceremony step; entries burn on
// verify and are lazily pruned on issue (same role the OTP hash + expiry
// columns play for email codes, without a migration per ceremony).
const challenges = new Map();

const pruneChallenges = () => {
  const now = Date.now();
  for (const [key, entry] of challenges) {
    if (!entry || entry.expiresAt <= now) challenges.delete(key);
  }
};

const assertUserId = (userId) => {
  if (typeof userId !== 'string' || userId.length === 0) {
    throw new Error('userId must be a non-empty string.');
  }
};

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

// Issue a fresh single-use challenge for a user, replacing any outstanding
// one (re-issuing invalidates the previous ceremony, like OTP re-issue).
export const issueChallenge = async (userId) => {
  assertUserId(userId);
  pruneChallenges();
  const challenge = crypto.randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + CHALLENGE_TTL_MS;
  challenges.set(userId, { challenge, expiresAt });
  return { challenge, expiresAt };
};

// Single-use consume: returns the stored challenge, or null when missing or
// expired. The entry is deleted whether or not it is still valid, so a
// challenge can never be spent twice (replay protection).
export const consumeChallenge = (userId) => {
  if (typeof userId !== 'string' || !userId) return null;
  const entry = challenges.get(userId);
  challenges.delete(userId);
  if (!entry || entry.expiresAt <= Date.now()) return null;
  return entry.challenge;
};

// Non-consuming read of the outstanding challenge. Null when missing,
// expired, or malformed. Routes use peekChallenge (NOT consumeChallenge):
// the verify* functions below own the single-use burn, so a route that
// consumed first would make every real ceremony fail closed.
export const peekChallenge = (userId) => {
  if (typeof userId !== 'string' || !userId) return null;
  const entry = challenges.get(userId);
  if (!entry || entry.expiresAt <= Date.now()) {
    if (entry) challenges.delete(userId);
    return null;
  }
  return entry.challenge;
};

// Resolve the challenge owner: the user id whose outstanding, unexpired
// challenge equals the presented value. Null when no live challenge matches.
const userForChallenge = (expectedChallenge) => {
  const now = Date.now();
  for (const [userId, entry] of challenges) {
    if (!entry || entry.expiresAt <= now) continue;
    if (entry.challenge === expectedChallenge) return userId;
  }
  return null;
};

// RP ID is the app domain — never hardcoded. RP_ID wins when set (tests,
// multi-domain deploys); otherwise it derives from CLIENT_URL's hostname;
// bare 'localhost' is the local-dev fallback.
export const getRpId = () => {
  const fromEnv = String(process.env.RP_ID || '').trim();
  if (fromEnv) {
    if (fromEnv.includes('://') || /[/:]/.test(fromEnv)) {
      console.warn(
        `[passkey] RP_ID looks wrong (expected a bare hostname, got "${fromEnv}"). ` +
          'Set RP_ID to the app domain only, e.g. RP_ID=app.example.com.'
      );
    }
    return fromEnv;
  }
  const clientUrl = String(process.env.CLIENT_URL || '').trim();
  if (clientUrl) {
    try {
      return new URL(clientUrl).hostname;
    } catch {
      console.warn(
        `[passkey] CLIENT_URL looks wrong (not a parseable URL, got "${clientUrl}"); ` +
          "falling back to 'localhost'."
      );
    }
  }
  const rpId = 'localhost';
  if (process.env.NODE_ENV === 'production') {
    console.warn(
      "[passkey] RP ID is 'localhost' in production (neither RP_ID nor CLIENT_URL is set). " +
        'Passkey ceremonies will fail on real devices until RP_ID is set to the app domain.'
    );
  }
  return rpId;
};

// The website origin(s) the ceremony must occur on. Prefers CLIENT_URL
// verbatim (keeps dev ports); otherwise derives the scheme from the RP ID.
// Outside production the local dev origins are also accepted so a client on
// either default Vite port verifies against an RP ID of localhost.
export const getExpectedOrigin = () => {
  const clientUrl = String(process.env.CLIENT_URL || '').trim();
  if (clientUrl) {
    try {
      return new URL(clientUrl).origin;
    } catch {
      // Fall through to the RP ID derivation below.
    }
  }
  const rpId = getRpId();
  if (rpId === 'localhost' || rpId === '127.0.0.1' || rpId.startsWith('192.168.')) {
    return `http://${rpId}`;
  }
  return `https://${rpId}`;
};

const expectedOrigins = () => {
  const primary = getExpectedOrigin();
  if (process.env.NODE_ENV === 'production') return primary;
  return [
    ...new Set([
      primary,
      'http://localhost:5173',
      'http://localhost:3000',
      'http://127.0.0.1:5173',
      'http://127.0.0.1:3000',
    ]),
  ];
};

// The issued challenge is already base64url; the options generators UTF-8
// encode *string* challenges (mangling ours), so hand them raw bytes to keep
// options.challenge identical to the stored challenge.
const challengeBytes = (challenge) => new Uint8Array(Buffer.from(challenge, 'base64url'));

// userVerification is 'preferred' (not 'required') on both ceremonies: this
// lane mints the same session as password login, so it carries password-level
// assurance — a PIN-less security key must still work, with silent fallback
// to the password form on any failure.
export const buildRegistrationOptions = async ({ userId, userName, displayName }) => {
  if (!userId) throw new Error('userId is required to build registration options.');
  const { challenge } = await issueChallenge(userId);
  const existing = await getUserCredentials(userId);
  return generateRegistrationOptions({
    rpName: 'P.R.O.S.E',
    rpID: getRpId(),
    userName,
    userID: new Uint8Array(Buffer.from(String(userId), 'utf8')),
    challenge: challengeBytes(challenge),
    userDisplayName: displayName || userName,
    attestationType: 'none',
    excludeCredentials: existing.map((credential) => ({ id: credential.credentialId })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
  });
};

export const buildAuthenticationOptions = async (userId) => {
  if (!userId) throw new Error('userId is required to build authentication options.');
  const { challenge } = await issueChallenge(userId);
  const existing = await getUserCredentials(userId);
  return generateAuthenticationOptions({
    rpID: getRpId(),
    challenge: challengeBytes(challenge),
    userVerification: 'preferred',
    allowCredentials: existing.map((credential) => ({ id: credential.credentialId })),
  });
};

// Verify a registration (attestation) response. Resolves to the storable
// credential pair; throws on any failure (callers answer a generic 401).
// Burns the challenge on attempt and requires it to be the user's live
// outstanding one (challenge ownership + single-use).
export const verifyRegistrationResponse = async (expectedChallenge, response, userId) => {
  if (typeof expectedChallenge !== 'string' || !expectedChallenge) {
    throw new Error('expectedChallenge must be a non-empty string.');
  }
  assertUserId(userId);
  if (!isRecord(response)) {
    throw new Error('Malformed registration response.');
  }
  const entry = challenges.get(userId);
  if (!entry || entry.expiresAt <= Date.now() || entry.challenge !== expectedChallenge) {
    if (!entry || entry.expiresAt <= Date.now()) challenges.delete(userId);
    const error = new Error('Challenge mismatch, expired, or already used.');
    console.warn('[passkey] registration verification failed', { userId, reason: error.message });
    throw error;
  }
  // Single-use: burn on attempt. Retries always need fresh options anyway —
  // the response embeds the challenge — so a failed attempt must not leave a
  // stale challenge spendable.
  challenges.delete(userId);

  try {
    const verification = await verifyRegistrationCrypto({
      response,
      expectedChallenge,
      expectedOrigin: expectedOrigins(),
      expectedRPID: getRpId(),
      requireUserVerification: false,
    });
    if (verification?.verified && verification?.registrationInfo) {
      const { credential } = verification.registrationInfo;
      return { credentialId: credential.id, publicKey: Buffer.from(credential.publicKey).toString('base64url') };
    }
    throw new Error('Passkey registration could not be verified.');
  } catch (error) {
    console.warn('[passkey] registration verification failed', { userId, reason: error?.message || String(error) });
    throw error;
  }
};

// Verify an authentication (assertion) response. Resolves true on success,
// false on any failure — never throws (and warns server-side, since failures
// here may be replays or probes). Burns the challenge on attempt, and the
// credential must be enrolled for the challenge owner: credential IDs ride in
// allowCredentials, so store membership — not ID shape — is the gate.
export const verifyAuthenticationResponse = async (expectedChallenge, response, credential) => {
  try {
    if (typeof expectedChallenge !== 'string' || !expectedChallenge) return false;
    if (!isRecord(response) || typeof response.id !== 'string' || !response.id) return false;
    if (
      !isRecord(credential) ||
      typeof credential.credentialId !== 'string' ||
      !credential.credentialId ||
      typeof credential.publicKey !== 'string' ||
      !credential.publicKey ||
      response.id !== credential.credentialId
    ) {
      return false;
    }
    const owner = userForChallenge(expectedChallenge);
    if (!owner) {
      console.warn('[passkey] authentication verification failed', {
        reason: 'challenge missing, expired, or already used',
      });
      return false;
    }
    challenges.delete(owner);
    // Database is authoritative for revocation. A cached enrollment must
    // not resurrect a credential deleted by recovery or another replica.
    const registered = await prisma.passkeyCredential
      .findFirst({ where: { userId: owner, credentialId: credential.credentialId } })
      .catch(() => null);
    if (!registered || typeof registered.publicKey !== 'string' || !registered.publicKey) {
      console.warn('[passkey] authentication verification failed', {
        credentialId: credential.credentialId,
        reason: 'credential is not enrolled for the challenge owner',
      });
      return false;
    }
    try {
      const verification = await verifyAuthenticationCrypto({
        response,
        expectedChallenge,
        expectedOrigin: expectedOrigins(),
        expectedRPID: getRpId(),
        credential: {
          id: registered.credentialId,
          publicKey: new Uint8Array(Buffer.from(registered.publicKey, 'base64url')),
          // The store keeps no counter (spec'd shape); 0 accepts any response
          // counter without weakening replay protection — the challenge itself
          // is single-use with a 5-minute TTL.
          counter: 0,
        },
        requireUserVerification: false,
      });
      if (verification?.verified) return true;
      throw new Error('Passkey authentication could not be verified.');
    } catch (error) {
      console.warn('[passkey] authentication verification failed', {
        credentialId: credential.credentialId, reason: error?.message || String(error),
      });
      return false;
    }
  } catch (error) {
    console.warn('[passkey] authentication verification failed', {
      credentialId: credential?.credentialId,
      reason: error?.message || String(error),
    });
    return false;
  }
};

// Database-authoritative enrollment list, oldest-first.
export const getUserCredentials = async (userId) => {
  assertUserId(userId);
  const rows = await prisma.passkeyCredential.findMany({
    where: { userId },
    orderBy: { createdAt: 'asc' },
  });
  return rows;
};

// Instant revocation: the next express attempt finds nothing. Rejects on bad
// ids; deleting an unknown (but well-formed) id resolves via deleteMany.
export const deleteCredential = async (userId, credentialId) => {
  assertUserId(userId);
  if (typeof credentialId !== 'string' || !credentialId) {
    throw new Error('credentialId must be a non-empty string.');
  }
  return prisma.passkeyCredential.deleteMany({ where: { userId, credentialId } });
};

// Enforce the cap after persistence, evicting the oldest database rows.
// Resolves to the evicted rows (empty at or under the cap).
export const evictOldestIfNeeded = async (userId) => {
  assertUserId(userId);
  const credentials = await getUserCredentials(userId);
  const overflow = credentials.length - MAX_CREDENTIALS;
  if (overflow <= 0) return [];
  const victims = credentials.slice(0, overflow);
  const victimIds = new Set(victims.map((victim) => victim.credentialId));
  await prisma.passkeyCredential.deleteMany({
    where: { userId, credentialId: { in: [...victimIds] } },
  });
  return victims;
};

// Auto device label, e.g. "Chrome on Mac". Never user-editable per spec
// (no custom device names — the Settings device manager is out of scope).
export const deviceLabelFromUserAgent = (userAgent = '') => {
  const ua = String(userAgent || '');
  let browser = '';
  if (/Edg\//.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/.test(ua)) browser = 'Opera';
  else if (/Chrome\//.test(ua)) browser = 'Chrome';
  else if (/Safari\//.test(ua) && /Version\//.test(ua)) browser = 'Safari';
  else if (/Firefox\//.test(ua)) browser = 'Firefox';
  let os = '';
  if (/Windows/.test(ua)) os = 'Windows';
  else if (/Android/.test(ua)) os = 'Android';
  else if (/iPhone|iPad/.test(ua)) os = 'iOS';
  else if (/Mac OS X|Macintosh/.test(ua)) os = 'Mac';
  else if (/CrOS/.test(ua)) os = 'ChromeOS';
  else if (/Linux/.test(ua)) os = 'Linux';
  if (browser && os) return `${browser} on ${os}`;
  return browser || os || 'This device';
};
