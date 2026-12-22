// Auth edge-case helpers — pure, DB-less, and the tested source of truth for
// the classification tables the auth UI mirrors inline (client cannot import
// server modules, so ResetPassword/Login/CreateOrganization carry tiny local
// copies; keep them in sync with this file).

// Password-reset sessions stay alive across field/credential mistakes so one
// typo does not force a restart. Only these codes prove the session itself is
// dead (expired, already used, or consumed by a different session) and must
// be dropped client-side.
export const RESET_SESSION_DEAD_CODES = new Set([
  'INVALIDRESETLINKMESSAGE',
  'FAILED_TO_VALIDATE_RESET_LINK',
]);

export const shouldClearResetSession = (code) =>
  RESET_SESSION_DEAD_CODES.has(String(code || ''));

// A reset link tolerates a few wrong identity guesses (typos) before the
// session is burned. `attempts` is failedAttempts AFTER including the current
// failure. Five keeps typo recovery humane while keeping brute force of the
// email/initials/code triple infeasible inside the link TTL.
export const MAX_RESET_IDENTITY_ATTEMPTS = 5;

export const resetIdentityAttemptsExhausted = (
  attempts,
  max = MAX_RESET_IDENTITY_ATTEMPTS
) => Number(attempts || 0) >= max;

// Join links from workspace setup carry ?code=. Normalize exactly like the
// login gate does (trim + uppercase); empty stays empty.
export const normalizeJoinTeamCode = (value) =>
  String(value || '')
    .trim()
    .toUpperCase();

// Workspace slugs are capped for URLs. slugTruncationInfo reports whether the
// cap cut anything so the setup flow can warn instead of silently slicing.
export const SLUG_MAX_LENGTH = 60;

const slugifyFull = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export const slugifyWorkspace = (value, maxLength = SLUG_MAX_LENGTH) =>
  slugifyFull(value).slice(0, maxLength);

export const slugTruncationInfo = (value, maxLength = SLUG_MAX_LENGTH) => {
  const full = slugifyFull(value);
  return { slug: full.slice(0, maxLength), truncated: full.length > maxLength };
};
