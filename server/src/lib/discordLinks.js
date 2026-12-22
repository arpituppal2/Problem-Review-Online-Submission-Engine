import { createHash, createHmac, timingSafeEqual } from 'crypto';

/*
  Discord link buttons cannot run a bot check. They carry a signed token that
  names the workspace and the internal page to open. The click lands on
  /discord/go, where the server checks that the signed-in account belongs to
  that workspace before the page opens.
*/
export const DISCORD_GO_TTL_DAYS = 30;
const DISCORD_GO_TTL_MS = DISCORD_GO_TTL_DAYS * 24 * 60 * 60 * 1000;
const DISCORD_GO_TOKEN_VERSION = 1;

const secret = () =>
  process.env.DISCORD_LINK_SECRET || process.env.JOIN_LINK_SECRET || process.env.JWT_SECRET || '';

const deriveKey = (purpose) =>
  createHash('sha256').update(`prose:${purpose}:v1:${secret()}`).digest();

const sign = (encoded) =>
  createHmac('sha256', deriveKey('discord-go')).update(encoded).digest('base64url');

export const isSafeDiscordGoPath = (value) => {
  if (typeof value !== 'string') return false;
  const path = value.trim();
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return false;
  try {
    const parsed = new URL(path, 'https://prose.local');
    if (parsed.origin !== 'https://prose.local') return false;
    if (parsed.pathname === '/login' || parsed.pathname === '/discord/go') return false;
    return true;
  } catch {
    return false;
  }
};

export const mintDiscordGoToken = ({
  organizationId,
  path,
  organizationName = '',
  now = Date.now(),
} = {}) => {
  if (!organizationId) throw new Error('An organization is required to mint a Discord link.');
  if (!isSafeDiscordGoPath(path)) throw new Error('A safe internal path is required for a Discord link.');
  const payload = {
    v: DISCORD_GO_TOKEN_VERSION,
    org: String(organizationId),
    name: String(organizationName || '').slice(0, 120),
    path: String(path).trim(),
    exp: now + DISCORD_GO_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${encoded}.${sign(encoded)}`;
};

export const readDiscordGoToken = (token, now = Date.now()) => {
  try {
    const raw = String(token || '').trim();
    const [encoded, signature, extra] = raw.split('.');
    if (!encoded || !signature || extra !== undefined) return null;
    const expected = sign(encoded);
    const givenBuffer = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expected);
    if (givenBuffer.length !== expectedBuffer.length) return null;
    if (!timingSafeEqual(givenBuffer, expectedBuffer)) return null;
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (payload?.v !== DISCORD_GO_TOKEN_VERSION || !payload.org) return null;
    if (!isSafeDiscordGoPath(payload.path)) return null;
    if (!Number.isFinite(payload.exp) || payload.exp <= now) return null;
    return {
      v: payload.v,
      org: String(payload.org),
      name: String(payload.name || ''),
      path: payload.path,
      exp: payload.exp,
    };
  } catch {
    return null;
  }
};

export const discordGoPath = ({
  organizationId,
  path,
  organizationName = '',
} = {}) => {
  const token = mintDiscordGoToken({ organizationId, path, organizationName });
  return `/discord/go?token=${encodeURIComponent(token)}`;
};

export const discordGoUrl = ({
  organizationId,
  path,
  organizationName = '',
  baseUrl = process.env.CLIENT_URL || 'http://localhost:5173',
} = {}) => {
  const origin = String(baseUrl || 'http://localhost:5173').replace(/\/+$/, '');
  return `${origin}${discordGoPath({ organizationId, path, organizationName })}`;
};
