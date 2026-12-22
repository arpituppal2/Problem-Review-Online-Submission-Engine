import jwt from 'jsonwebtoken';
import { isOwnerEmail, readEncrypted } from './security.js';

export const mintSessionToken = (user, { ownerMode = false } = {}) => {
  if (!Number.isInteger(user.sessionVersion)) throw new Error('Account session version is unavailable.');
  return jwt.sign(
    { userId: user.id, sessionVersion: user.sessionVersion, ...(ownerMode ? { ownerMode: true } : {}) },
    process.env.JWT_SECRET,
    { expiresIn: ownerMode ? '12h' : '7d', algorithm: 'HS256' }
  );
};

// Raw provider access tokens are exchanged at /auth/supabase-session, never
// accepted as an API session: otherwise they bypass app logout/revocation.
export const resolveAppSession = async (db, token) => {
  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    return null;
  }
  if (decoded.demoMode || decoded.purpose || typeof decoded.userId !== 'string' ||
      !Number.isInteger(decoded.sessionVersion)) return null;
  const user = await db.user.findUnique({
    where: { id: decoded.userId },
    select: { id: true, email: true, emailCiphertext: true, disabled: true,
      accountDeletionStatus: true, emailVerifiedAt: true, sessionVersion: true, supabaseUserId: true,
      lastActiveAt: true },
  });
  if (
    !user ||
    user.disabled ||
    (user.accountDeletionStatus && user.accountDeletionStatus !== 'active') ||
    user.sessionVersion !== decoded.sessionVersion
  ) return null;
  const realEmail = readEncrypted(user, 'email', 'emailCiphertext', user.email || '');
  const ownerMode = decoded.ownerMode === true;
  if (ownerMode && !isOwnerEmail(realEmail)) return null;
  const supabaseUserId = ownerMode ? null : user.supabaseUserId;
  return { userId: user.id, ownerMode, supabaseUserId, lastActiveAt: user.lastActiveAt,
    emailVerified: !!user.emailVerifiedAt, authMode: ownerMode ? 'owner' : 'app',
    // Published so the auth middleware can LINK an account that has no Supabase
    // identity instead of refusing its valid token. In production an unlinked
    // account cannot run under RLS, and refusing used to read as "Invalid
    // token" — the client then treated a healthy session as dead and signed the
    // person out, which is the sign-in loop users reported.
    bridgeEmail: realEmail || null,
    needsSupabaseBridge: !ownerMode && !supabaseUserId };
};
