import express from 'express';
import { sendError, prisma, mintSessionToken, authenticate, emailIdentityFilters, isOwnerTournamentCode, normalizeEmail, readEncrypted, tournamentCodeHash, archiveExpiredDeletion, DELETION_STATUS, buildAuthenticationOptions, buildRegistrationOptions, peekChallenge, deviceLabelFromUserAgent, evictOldestIfNeeded, getUserCredentials, verifyPasskeyAuthentication, verifyPasskeyRegistration, COOKIE_OPTS, USER_SELECT, safeUserPayload, ensureMembershipForTeamAccess, activeMembershipFor, pendingAccessMessage } from './shared.js';

const router = express.Router();

// Enrollment is gated on a live password-login session (authenticate — the
// same "current user" signal every neighboring route uses). The express lane
// resolves the account from the identifier and mints the SAME 7-day app JWT
// as password login via the shared mintSessionToken helper. Every failure
// path below answers one generic response so responses never leak whether an
// identifier exists or has credentials. Login-options is a probe, so a
// missing credential is a normal 200 `{ none: true }` no-op (same body for
// every failure) and does not fill the browser console with 401s; the verify
// step still answers one generic 401. Rate limiting rides the mount-level
// authRateLimiter in index.js (app.use('/api/auth', authRateLimiter, ...)),
// exactly like login. WebAuthn verification failures warn server-side
// (possible replay/probe) and stay silent on the wire, degrading to the
// password form per the design spec.
const passkeyFailure = (res) =>
  sendError(res, 401, 'PASSKEY_AUTH_FAILED', 'Passkey authentication failed.');
const passkeyNone = (res) => res.json({ none: true });

// The client posts the WebAuthn credential spread at the top level
// ({ identifier, tournamentCode, id, rawId, response, type, ... }); accept a
// nested { response } envelope too. Either way, return the full credential
// object the SimpleWebAuthn verifiers expect — never the inner response alone.
const passkeyCredentialBody = (body) => {
  if (body && typeof body === 'object' && typeof body.id === 'string' && body.id) return body;
  if (body && typeof body.response === 'object' && body.response && typeof body.response.id === 'string' && body.response.id) {
    return body.response;
  }
  return null;
};

// Login identifier: the client sends `identifier`, older callers `email`.
const passkeyIdentifier = (body) => String(body?.identifier || body?.email || '');

// Optional team context narrows the express lane like password login: an
// unknown code or a missing membership answers the same generic failure.
const passkeyTeamContextOk = async (userId, tournamentCode) => {
  if (!tournamentCode) return true;
  if (await isOwnerTournamentCode(prisma, tournamentCode)) return false;
  const organization = await prisma.organization.findUnique({
    where: { tournamentCodeHash: tournamentCodeHash(tournamentCode) },
    select: { id: true },
  });
  if (!organization) return false;
  const membership = await prisma.organizationMembership.findUnique({
    where: { userId_organizationId: { userId, organizationId: organization.id } },
    select: { id: true },
  });
  return !!membership;
};

// Resolve the login workspace exactly like password login: an explicit team
// code wins, otherwise the account's active membership. Null on any gap so
// callers answer the same generic 401.
const resolvePasskeyWorkspace = async (user, normalizedEmail, tournamentCode) => {
  if (tournamentCode) {
    if (await isOwnerTournamentCode(prisma, tournamentCode)) return null;
    let organization = await prisma.organization.findUnique({
      where: { tournamentCodeHash: tournamentCodeHash(tournamentCode) },
      include: { themeSettings: true },
    });
    if (!organization) return null;
    organization = await archiveExpiredDeletion(prisma, organization, { themeSettings: true });
    if (organization.deletionStatus === DELETION_STATUS.ARCHIVED) return null;
    const membership = await ensureMembershipForTeamAccess(user, organization, normalizedEmail);
    if (!membership) return null;
    return { organization: membership.organization || organization, membership };
  }
  const membership = activeMembershipFor(user);
  const organization = membership?.organization || null;
  if (!membership || !organization) return null;
  return {
    organization: await archiveExpiredDeletion(prisma, organization, { themeSettings: true }),
    membership,
  };
};

// Does this account already hold a passkey? The sign-in screen needs a
// reliable answer before offering enrollment, and it must not infer one from a
// failed login-options probe: that probe answers null for "no credential" and
// for every transient failure alike, so an offer could be skipped forever.
// Owner sessions cannot enroll (see register-options below) and a lookup
// failure answers "unsupported", which suppresses the prompt rather than
// showing it to someone who already trusted this device.
router.get('/passkey/status', authenticate, async (req, res) => {
  try {
    const credentials = await prisma.passkeyCredential.findMany({
      where: { userId: req.userId },
      select: {
        id: true,
        deviceLabel: true,
        createdAt: true,
        lastUsedAt: true,
      },
      orderBy: { lastUsedAt: 'desc' },
    });
    return res.json({ supported: true, count: credentials.length, credentials });
  } catch (error) {
    console.warn('[passkey] status lookup failed:', error?.message || error);
    return res.json({ supported: false, count: 0, credentials: [] });
  }
});

router.delete('/passkey/credentials/:id', authenticate, async (req, res) => {
  try {
    const cred = await prisma.passkeyCredential.findFirst({
      where: { id: req.params.id, userId: req.userId },
    });
    if (!cred) return res.status(404).json({ error: 'Passkey not found.' });
    await prisma.passkeyCredential.delete({ where: { id: cred.id } });
    return res.json({ message: 'Passkey removed.' });
  } catch (error) {
    console.warn('[passkey] credential delete failed:', error?.message || error);
    return res.status(500).json({ error: 'Failed to remove passkey.' });
  }
});

router.post('/passkey/register-options', authenticate, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: {
        id: true,
        email: true,
        emailCiphertext: true,
        firstName: true,
        lastName: true,
        disabled: true,
        emailVerifiedAt: true,
      },
    });
    if (!user || user.disabled || !user.emailVerifiedAt) return passkeyFailure(res);
    const email =
      readEncrypted(user, 'email', 'emailCiphertext', user.email || '') || user.email || user.id;
    const displayName =
      [user.firstName, user.lastName].filter(Boolean).join(' ') || email;
    const options = await buildRegistrationOptions({ userId: user.id, userName: email, displayName });
    return res.json(options);
  } catch (error) {
    console.warn('[passkey] register-options failed:', error?.message || error);
    return passkeyFailure(res);
  }
});

router.post('/passkey/register-verify', authenticate, async (req, res) => {
  try {
    const response = passkeyCredentialBody(req.body);
    if (!response) return passkeyFailure(res);
    // Peek, don't consume: the registration verifier owns the single-use
    // burn (it re-checks the live entry), so consuming here would make every
    // real ceremony fail closed.
    const expectedChallenge = peekChallenge(req.userId);
    if (!expectedChallenge) {
      console.warn('[passkey] register-verify without an active challenge.');
      return passkeyFailure(res);
    }
    let verified;
    try {
      verified = await verifyPasskeyRegistration(expectedChallenge, response, req.userId);
    } catch {
      // verifyPasskeyRegistration already warned server-side.
      return passkeyFailure(res);
    }
    const label =
      String(req.body?.deviceLabel || '').trim().slice(0, 120) ||
      deviceLabelFromUserAgent(req.headers['user-agent']);
    // Persist before enforcing the cap: the database is authoritative.
    let stored = null;
    try {
      stored = await prisma.passkeyCredential.create({
        data: {
          userId: req.userId,
          credentialId: verified.credentialId,
          publicKey: verified.publicKey,
          deviceLabel: label,
        },
      });
    } catch (error) {
      if (error?.code !== 'P2002') throw error;
      // Re-enrollment of an already-trusted authenticator races
      // excludeCredentials — treat a row owned by this user as trusted.
      stored = await prisma.passkeyCredential.findUnique({
        where: { credentialId: verified.credentialId },
      });
      if (!stored || stored.userId !== req.userId) return passkeyFailure(res);
    }
    await evictOldestIfNeeded(req.userId);
    return res.json({ verified: true, credentialId: stored.credentialId });
  } catch (error) {
    console.warn('[passkey] register-verify failed:', error?.message || error);
    return passkeyFailure(res);
  }
});

router.post('/passkey/login-options', async (req, res) => {
  try {
    const normalizedEmail = normalizeEmail(passkeyIdentifier(req.body));
    if (!normalizedEmail) return passkeyNone(res);
    const user = await prisma.user.findFirst({
      where: { OR: emailIdentityFilters(normalizedEmail) },
      select: { id: true, disabled: true, emailVerifiedAt: true },
    });
    if (!user || user.disabled || !user.emailVerifiedAt) return passkeyNone(res);
    if (!(await passkeyTeamContextOk(user.id, String(req.body?.tournamentCode || '').trim()))) {
      return passkeyNone(res);
    }
    const credentials = await getUserCredentials(user.id);
    if (credentials.length === 0) return passkeyNone(res);
    const options = await buildAuthenticationOptions(user.id);
    return res.json(options);
  } catch (error) {
    console.warn('[passkey] login-options failed:', error?.message || error);
    return passkeyNone(res);
  }
});

router.post('/passkey/login-verify', async (req, res) => {
  try {
    const normalizedEmail = normalizeEmail(passkeyIdentifier(req.body));
    const tournamentCode = String(req.body?.tournamentCode || '').trim();
    const response = passkeyCredentialBody(req.body);
    if (!normalizedEmail || !response) return passkeyFailure(res);
    const user = await prisma.user.findFirst({
      where: { OR: emailIdentityFilters(normalizedEmail) },
      select: USER_SELECT,
    });
    if (!user || user.disabled || !user.emailVerifiedAt) return passkeyFailure(res);

    const responseId = String(response?.id || '');
    const credential = responseId
      ? await prisma.passkeyCredential.findFirst({
          where: { userId: user.id, credentialId: responseId },
        })
      : null;
    if (!credential) {
      console.warn('[passkey] login-verify for an unknown credential.');
      return passkeyFailure(res);
    }
    // Peek, don't consume: the authentication verifier owns the single-use
    // burn (it resolves the owner from the live entry), so consuming here
    // would make every real ceremony fail closed.
    const expectedChallenge = peekChallenge(user.id);
    if (!expectedChallenge) {
      console.warn('[passkey] login-verify without an active challenge.');
      return passkeyFailure(res);
    }
    const ok = await verifyPasskeyAuthentication(expectedChallenge, response, credential);
    if (!ok) return passkeyFailure(res);

    // Workspace resolution may create a pending join. It must only run after
    // cryptographic proof; failed assertions may not mutate access.
    const workspace = await resolvePasskeyWorkspace(user, normalizedEmail, tournamentCode);
    if (!workspace || workspace.membership.status === 'disabled') return passkeyFailure(res);
    const { organization } = workspace;
    let { membership } = workspace;

    await prisma.passkeyCredential
      .update({
        where: { id: credential.id },
        data: { lastUsedAt: new Date() },
      })
      .catch(() => {});

    // Same session as password login: the app's own 7-day JWT.
    const refreshed = await prisma.user.update({
      where: { id: user.id },
      data: {
        activeOrganizationId: organization.id,
      },
      select: USER_SELECT,
    });
    membership = activeMembershipFor(refreshed) || membership;
    const token = mintSessionToken(refreshed);
    res.cookie('token', token, COOKIE_OPTS);
    return res.json({
      token,
      authMode: 'app',
      user: safeUserPayload(refreshed, { membership, organization }),
      message: membership.status === 'approved' ? 'Logged in.' : pendingAccessMessage,
    });
  } catch (error) {
    console.warn('[passkey] login-verify failed:', error?.message || error);
    return passkeyFailure(res);
  }
});


export default router;
