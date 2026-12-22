import {
  decryptValue,
  encryptValue,
  isOwnerTournamentCode,
  normalizeTournamentCode,
  tournamentCodeHash,
} from './security.js';
import { sendError } from './apiError.js';

const CODE_UNAVAILABLE = 'TOURNAMENT_CODE_UNAVAILABLE';
const CODE_INVALID = 'TOURNAMENT_CODE_INVALID';
const UNAVAILABLE_MESSAGE = 'That team code is unavailable. Choose a different code.';
export const TEAM_CODE_CIPHERTEXT_SETTING = 'teamCodeCiphertext';

const publicError = (message, statusCode, code) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.publicCode = code;
  return error;
};

export const availableTournamentCodeHash = async (prisma, code, { excludeOrganizationId = null } = {}) => {
  const normalized = normalizeTournamentCode(code);
  if (!normalized || normalized.length < 6) {
    throw publicError('Team code must be at least 6 characters.', 400, CODE_INVALID);
  }
  if (await isOwnerTournamentCode(prisma, normalized)) {
    throw publicError(UNAVAILABLE_MESSAGE, 409, CODE_UNAVAILABLE);
  }

  const hash = tournamentCodeHash(normalized);
  const existing = await prisma.organization.findUnique({
    where: { tournamentCodeHash: hash },
    select: { id: true },
  });
  if (existing && existing.id !== excludeOrganizationId) {
    throw publicError(UNAVAILABLE_MESSAGE, 409, CODE_UNAVAILABLE);
  }

  return hash;
};

export const isTournamentCodeUniquenessError = (error) => {
  if (error?.publicCode === CODE_UNAVAILABLE || error?.publicCode === CODE_INVALID) return true;
  if (error?.code !== 'P2002') return false;
  const target = Array.isArray(error.meta?.target)
    ? error.meta.target.join(',')
    : String(error.meta?.target || '');
  return target.includes('tournamentCodeHash');
};

export const sendTournamentCodeError = (res, error) => {
  if (error?.publicCode === CODE_INVALID) {
    sendError(res, error.statusCode, error.publicCode, error.message);
    return true;
  }
  if (error?.publicCode === CODE_UNAVAILABLE || isTournamentCodeUniquenessError(error)) {
    sendError(res, 409, CODE_UNAVAILABLE, UNAVAILABLE_MESSAGE);
    return true;
  }
  return false;
};

export const settingsWithTournamentCode = (settings = {}, code) => {
  const normalized = normalizeTournamentCode(code);
  return {
    ...(settings || {}),
    [TEAM_CODE_CIPHERTEXT_SETTING]: encryptValue(normalized),
  };
};

/**
 * Resolves the display copy of a workspace team code.
 *
 * `tournamentCodeHash` is the verifier login/signup/reset use, so it is the only
 * authority on what the code actually is. A candidate value is returned only
 * when the stored hash vouches for it: showing a stale code is worse than
 * showing none, because managers retype what they see and then get locked out.
 */
export const readTournamentCodeFromSettings = (organization) => {
  if (!organization) return '';
  const storedHash = organization.tournamentCodeHash || '';

  const vouchedByHash = (candidate) => {
    const normalized = normalizeTournamentCode(candidate);
    if (!normalized || !storedHash) return '';
    try {
      return storedHash === tournamentCodeHash(normalized) ? normalized : '';
    } catch {
      return '';
    }
  };

  const stored = decryptValue(organization.settings?.[TEAM_CODE_CIPHERTEXT_SETTING], '');
  const storedCode = vouchedByHash(stored);
  if (storedCode) return storedCode;

  // SECURITY: no slug-specific fallback. The team code comes from the stored
  // settings ciphertext, the org's own legacy column, or INVITE_CODE — never
  // from a slug match baked into source. Env/legacy values are only surfaced
  // while the stored hash still vouches for them (a database seeded before the
  // display copy was persisted); once a manager rotates the code the env value
  // stops matching and is ignored.
  return vouchedByHash(organization.inviteCode || process.env.INVITE_CODE || '');
};
