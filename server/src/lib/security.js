import crypto from 'crypto';
import {
  PROSE_EMAIL_INDEX_KEY,
  PROSE_FIELD_ENCRYPTION_KEY,
  PROSE_OWNER_EMAILS,
  PROSE_OWNER_TOURNAMENT_CODE,
  PROSE_PASSWORD_PEPPER,
  PROSE_TOURNAMENT_CODE_KEY,
} from '../config/env.js';

const ENC_PREFIX = 'enc:v1:';
const PLACEHOLDER = '__encrypted__';

const normalize = (value) => String(value || '').trim();
export const normalizeEmail = (email) => normalize(email).toLowerCase();
export const normalizeDomain = (domain) => normalize(domain).replace(/^@/, '').toLowerCase();
export const normalizeTournamentCode = (code) => normalize(code).toUpperCase();

/**
 * Returns canonical email and known institutional / Google Workspace aliases.
 * E.g., user@g.ucla.edu <-> user@ucla.edu, user@g.harvard.edu <-> user@harvard.edu,
 * user@bmail.berkeley.edu <-> user@berkeley.edu
 */
export const getEmailAliases = (email) => {
  const normalized = normalizeEmail(email);
  if (!normalized || !normalized.includes('@')) return [normalized];
  const aliases = new Set([normalized]);

  // University specific Google Workspace aliases
  if (normalized.endsWith('@g.ucla.edu')) {
    aliases.add(normalized.replace('@g.ucla.edu', '@ucla.edu'));
  } else if (normalized.endsWith('@ucla.edu')) {
    aliases.add(normalized.replace('@ucla.edu', '@g.ucla.edu'));
  }

  if (normalized.endsWith('@g.harvard.edu')) {
    aliases.add(normalized.replace('@g.harvard.edu', '@harvard.edu'));
  } else if (normalized.endsWith('@harvard.edu')) {
    aliases.add(normalized.replace('@harvard.edu', '@g.harvard.edu'));
  }

  if (normalized.endsWith('@bmail.berkeley.edu')) {
    aliases.add(normalized.replace('@bmail.berkeley.edu', '@berkeley.edu'));
  } else if (normalized.endsWith('@berkeley.edu')) {
    aliases.add(normalized.replace('@berkeley.edu', '@bmail.berkeley.edu'));
  }

  if (normalized.endsWith('@g.clemson.edu')) {
    aliases.add(normalized.replace('@g.clemson.edu', '@clemson.edu'));
  } else if (normalized.endsWith('@clemson.edu')) {
    aliases.add(normalized.replace('@clemson.edu', '@g.clemson.edu'));
  }

  // Generic Google Workspace subdomain pattern: user@g.school.edu <-> user@school.edu
  const gMatch = normalized.match(/^([^@]+)@g\.([a-zA-Z0-9-]+\.[a-zA-Z]{2,})$/);
  if (gMatch) {
    aliases.add(`${gMatch[1]}@${gMatch[2]}`);
  }
  const mailMatch = normalized.match(/^([^@]+)@mail\.([a-zA-Z0-9-]+\.[a-zA-Z]{2,})$/);
  if (mailMatch) {
    aliases.add(`${mailMatch[1]}@${mailMatch[2]}`);
  }

  return Array.from(aliases);
};

const keyMaterial = (value, label) => {
  const source = value || (process.env.NODE_ENV === 'production' ? '' : `dev-${label}-replace-in-railway`);
  if (!source) return null;
  return crypto.createHash('sha256').update(source).digest();
};

const fieldKey = () => keyMaterial(PROSE_FIELD_ENCRYPTION_KEY, 'field-encryption');

const hmac = (value, key, label) => {
  const material = keyMaterial(key, label);
  if (!material) {
    throw new Error(`Missing ${label} key`);
  }
  return crypto.createHmac('sha256', material).update(String(value)).digest('hex');
};

export const emailIndex = (email) => hmac(normalizeEmail(email), PROSE_EMAIL_INDEX_KEY, 'email-index');
export const domainIndex = (domain) => hmac(normalizeDomain(domain), PROSE_EMAIL_INDEX_KEY, 'email-index');
export const tournamentCodeHash = (code) =>
  hmac(normalizeTournamentCode(code), PROSE_TOURNAMENT_CODE_KEY, 'tournament-code');

export const isOwnerEmail = (email) => PROSE_OWNER_EMAILS.includes(normalizeEmail(email));

// D6: owner tournament code can be rotated in the owner panel. The
// override lives in PlatformSetting('ownerTournamentCode'); when absent the
// env var is the fallback. The check is async because the override is DB-
// backed — call sites await it (auth hot path stays fast: one indexed key
// lookup, memoized per process until the panel rotates it).
let ownerCodeOverride = null;
let ownerCodeOverrideLoaded = false;

export const loadOwnerCodeOverride = async (prisma) => {
  try {
    const row = await prisma.platformSetting.findUnique({
      where: { key: 'ownerTournamentCode' },
      select: { value: true },
    });
    ownerCodeOverride = row ? String(row.value).trim() || null : null;
  } catch {
    ownerCodeOverride = null;
  }
  ownerCodeOverrideLoaded = true;
  return ownerCodeOverride;
};

export const setOwnerCodeOverride = async (prisma, code) => {
  const value = normalizeTournamentCode(code);
  if (!value) return null;
  await prisma.platformSetting.upsert({
    where: { key: 'ownerTournamentCode' },
    create: { key: 'ownerTournamentCode', value },
    update: { value },
  });
  ownerCodeOverride = value;
  ownerCodeOverrideLoaded = true;
  return value;
};

export const isOwnerTournamentCode = async (prisma, code) => {
  if (!ownerCodeOverrideLoaded) await loadOwnerCodeOverride(prisma);
  // Fallback semantics: accept EITHER the DB override or the env baseline so a
  // stale/rotated override can never lock the founder out of the owner panel.
  const codes = [ownerCodeOverride, PROSE_OWNER_TOURNAMENT_CODE].filter(Boolean);
  const input = normalizeTournamentCode(code);
  return codes.some((expected) => input === normalizeTournamentCode(expected));
};

export const passwordInput = (password) =>
  `${password || ''}${PROSE_PASSWORD_PEPPER ? `:${PROSE_PASSWORD_PEPPER}` : ''}`;

export const shouldUsePepperedPasswords = () => Boolean(PROSE_PASSWORD_PEPPER);

export const encryptValue = (value) => {
  if (value === undefined || value === null) return null;
  const key = fieldKey();
  if (!key) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Missing PROSE_FIELD_ENCRYPTION_KEY');
    }
    return null;
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('base64url')}:${tag.toString('base64url')}:${ciphertext.toString('base64url')}`;
};

export const decryptValue = (ciphertext, fallback = '') => {
  if (!ciphertext) return fallback;
  if (!String(ciphertext).startsWith(ENC_PREFIX)) return ciphertext;
  const key = fieldKey();
  if (!key) return fallback === PLACEHOLDER ? '' : fallback;
  try {
    const payload = String(ciphertext).slice(ENC_PREFIX.length);
    const [ivRaw, tagRaw, dataRaw] = payload.split(':');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivRaw, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagRaw, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(dataRaw, 'base64url')), decipher.final()]).toString(
      'utf8'
    );
  } catch {
    return fallback === PLACEHOLDER ? '' : fallback;
  }
};

export const encryptedWrite = (
  value,
  { placeholder = PLACEHOLDER, allowPlaintextWithoutKey = true } = {}
) => {
  const ciphertext = encryptValue(value);
  if (ciphertext) return { plaintext: placeholder, ciphertext };
  return { plaintext: allowPlaintextWithoutKey ? (value ?? '') : placeholder, ciphertext: null };
};

export const encryptedNullableWrite = (value, options = {}) => {
  if (value === undefined) return { plaintext: undefined, ciphertext: undefined };
  if (value === null || value === '') return { plaintext: null, ciphertext: null };
  return encryptedWrite(value, options);
};

export const readEncrypted = (record, field, cipherField, fallback = '') =>
  decryptValue(record?.[cipherField], record?.[field] ?? fallback);

/**
 * Decrypt a pinnedContent snapshot ({ latex, solution, answer }). Each value
 * may be an `enc:v1:` ciphertext (written by the version-pin helper) or a
 * legacy plaintext string. Returns the same object with decrypted values.
 */
export const decryptPinnedContent = (pinned) => {
  if (!pinned || typeof pinned !== 'object') return pinned;
  const out = { ...pinned };
  for (const field of ['latex', 'solution', 'answer']) {
    if (out[field] != null) out[field] = decryptValue(out[field], '');
  }
  return out;
};

/**
 * The exam freeze rule: prefer the content pinned onto an ExamProblem when the
 * problem was slotted, and fall back to the live row only for assignments that
 * predate pinning. Every surface that shows a slotted problem to a competitor
 * or grades it must read through here, or an edit mid-round silently changes
 * what is being asked / what the answer is.
 *
 * Presence, not truthiness: a pinned empty string is a real pinned value
 * ("this problem has no answer key"), so it must not fall through to a live
 * row that has since grown one.
 */
export const pinnedOrLive = (pinnedContent, record, field, cipherField, fallback = '') => {
  const pinned = decryptPinnedContent(pinnedContent);
  if (pinned && pinned[field] != null) return pinned[field];
  return readEncrypted(record, field, cipherField, fallback);
};

export const encryptedJsonWrite = (value) => encryptedWrite(JSON.stringify(value || []));
export const readEncryptedJson = (ciphertext, fallback = []) => {
  const raw = decryptValue(ciphertext, null);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
};

export const publicEmailPlaceholder = (email) => `user-${emailIndex(email).slice(0, 16)}@prose.local`;

/**
 * Prisma `where` arms that find a user row by email across every era of the
 * User table: the HMAC blind index (`emailHash`), the legacy plaintext column,
 * and the placeholder that plaintext is rewritten into once encrypted.
 *
 * Anything that decides "whose account is this address?" must use this. An
 * emailHash-only lookup cannot see a pre-encryption row, so the legacy person
 * whose address it is would read as absent — which is exactly how a duplicate
 * account gets created on top of a real one.
 */
export const emailIdentityFilters = (email) => {
  const aliases = getEmailAliases(email);
  return [
    ...aliases.map((alias) => ({ emailHash: emailIndex(alias) })),
    ...aliases.map((alias) => ({ email: alias })),
    ...aliases.map((alias) => ({ email: publicEmailPlaceholder(alias) })),
  ];
};

/**
 * Account-erasure sentinel.
 *
 * A deleted account keeps its User row so the team content it authored still
 * has a valid author (problems, posts and revision history carry required
 * author relations), but every identifying field is destroyed. The email is
 * rewritten to an undeliverable address built from the row id: the original
 * address is freed for re-registration, the unique index still holds, and no
 * email/HMAC lookup can ever match the row again.
 */
const ERASED_EMAIL_RE = /^erased\+[^@]+@prose\.invalid$/i;
export const erasedEmailFor = (userId) => `erased+${userId}@prose.invalid`;
export const isErasedEmail = (email) => ERASED_EMAIL_RE.test(normalizeEmail(email));

export const maskedEncrypted = PLACEHOLDER;
