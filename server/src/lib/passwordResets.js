import crypto from 'crypto';
import { supportMessageSecureData, supportTicketSecureData } from './secureRecords.js';

export const RESET_TOKEN_TTL_MS = 10 * 60 * 1000;

export const createRawResetToken = () => crypto.randomBytes(32).toString('base64url');

export const hashResetToken = (token) =>
  crypto
    .createHash('sha256')
    .update(String(token || ''), 'utf8')
    .digest('hex');

export const requestIp = (req) => req.ip || req.socket?.remoteAddress || '';

const requestBearer = (req) => req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
export const requestSessionHash = (req) => {
  const token = req.cookies?.token || requestBearer(req);
  return token ? hashResetToken(token) : null;
};

export const sameNetwork = (left, right) => {
  if (!left || !right) return false;
  if (left === right) return true;
  const clean = (value) => String(value).replace(/^::ffff:/, '');
  const a = clean(left).split('.');
  const b = clean(right).split('.');
  return a.length === 4 && b.length === 4 && a.slice(0, 3).join('.') === b.slice(0, 3).join('.');
};

export const clientBaseUrl = () => {
  const value = String(process.env.CLIENT_URL || '').trim().replace(/\/+$/, '');
  if (!value) throw new Error('CLIENT_URL is not configured.');
  return value;
};

export const buildResetUrl = (_req, token) =>
  `${clientBaseUrl()}/reset?token=${encodeURIComponent(token)}`;

// The OTP email carries both a 6-digit code and a link. The link opens the
// reset page with the signed challenge and code already filled in, so the
// user only has to choose a new password. The challenge expires with the
// code, and a successful reset clears the code hash so the link cannot be
// replayed.
export const buildOtpResetUrl = (_req, challenge, code) => {
  const url = new URL(`${clientBaseUrl()}/reset-password`);
  if (challenge) url.searchParams.set('challenge', challenge);
  if (code) url.searchParams.set('code', code);
  return url.toString();
};

export const writeSecurityAudit = async (
  prisma,
  {
    organizationId = null,
    actorUserId = null,
    targetUserId = null,
    severity = 'info',
    eventType,
    message,
    metadata = {},
    ipAddress = null,
  }
) =>
  prisma.securityAuditLog.create({
    data: {
      organizationId,
      actorUserId,
      targetUserId,
      severity,
      eventType,
      message,
      metadata,
      ipAddress,
    },
  });

export const createOwnerSecurityAlert = async (prisma, { organizationId, actorUserId, subject, body }) =>
  prisma.supportTicket.create({
    data: {
      organizationId,
      userId: actorUserId || null,
      category: 'security',
      currentPath: '/reset',
      ...supportTicketSecureData({ subject, body }),
      messages: {
        create: {
          authorId: actorUserId || null,
          authorRole: 'security_sentinel',
          ...supportMessageSecureData(body),
        },
      },
    },
  });
