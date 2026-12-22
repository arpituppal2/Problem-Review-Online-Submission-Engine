import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'crypto';

/*
  Workspace join links are bearer credentials, so they must never carry the
  team code. The payload holds only the workspace id, a join-link version and a
  fingerprint of the current code hash; AES-256-GCM hides all of it and
  authenticates the token, so a modified token is rejected rather than read.

  No database column is needed. Rotating the code changes its hash and rotating
  the link bumps settings.joinLinkVersion, which invalidates every old token.
*/
export const JOIN_LINK_TTL_DAYS = 30;
const JOIN_LINK_TTL_MS = JOIN_LINK_TTL_DAYS * 24 * 60 * 60 * 1000;
const JOIN_LINK_TOKEN_VERSION = 1;

const secret = () => process.env.JOIN_LINK_SECRET || process.env.JWT_SECRET || '';

const deriveKey = (purpose) =>
  createHash('sha256').update(`prose:${purpose}:v1:${secret()}`).digest();

export const joinLinkVersion = (organization) => {
  const value = Number.parseInt(organization?.settings?.joinLinkVersion, 10);
  return Number.isFinite(value) && value > 0 ? value : 0;
};

const codeFingerprint = (organization) =>
  createHmac('sha256', deriveKey('join-link-code'))
    .update(String(organization?.tournamentCodeHash || ''))
    .digest('base64url')
    .slice(0, 22);

export const settingsWithRotatedJoinLink = (settings = {}) => ({
  ...(settings || {}),
  joinLinkVersion: joinLinkVersion({ settings }) + 1,
});

export const mintJoinLinkToken = (organization) => {
  if (!organization?.id) throw new Error('An organization is required to mint a join link.');
  const payload = JSON.stringify({
    v: JOIN_LINK_TOKEN_VERSION,
    org: organization.id,
    ver: joinLinkVersion(organization),
    ck: codeFingerprint(organization),
    exp: Date.now() + JOIN_LINK_TTL_MS,
  });
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey('join-link'), iv);
  const ciphertext = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
};

export const readJoinLinkToken = (token) => {
  try {
    const raw = Buffer.from(String(token || '').trim(), 'base64url');
    if (raw.length < 30) return null;
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const ciphertext = raw.subarray(28);
    const decipher = createDecipheriv('aes-256-gcm', deriveKey('join-link'), iv);
    decipher.setAuthTag(tag);
    const payload = JSON.parse(
      Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
    );
    if (payload?.v !== JOIN_LINK_TOKEN_VERSION || !payload.org) return null;
    if (!Number.isFinite(payload.exp) || payload.exp <= Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
};

export const joinLinkMatchesOrganization = (payload, organization) =>
  Boolean(payload && organization) &&
  payload.org === organization.id &&
  payload.ver === joinLinkVersion(organization) &&
  payload.ck === codeFingerprint(organization);

export const joinLinkExpiresAt = (from = Date.now()) => new Date(from + JOIN_LINK_TTL_MS);
