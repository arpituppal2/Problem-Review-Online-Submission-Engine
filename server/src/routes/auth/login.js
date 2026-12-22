import express from 'express';
import { sendError, bcrypt, prisma, mintSessionToken, resolveAppSession, supabaseConfigured, supabaseBridgeConfigured, bridgeLoginToSupabase, ensureSupabaseIdentity, verifyPasswordWithSupabase, verifySupabaseToken, clearBridgeFailure, emailIdentityFilters, emailIndex, isOwnerEmail, isOwnerTournamentCode, normalizeEmail, passwordInput, publicEmailPlaceholder, readEncrypted, shouldUsePepperedPasswords, tournamentCodeHash, userSecureData, writeSecurityAudit, archiveExpiredDeletion, DELETION_STATUS, EXPIRED_TEAM_CODE_MESSAGE, mailConfigured, verifyOtp, otpRetryAfterSeconds, COOKIE_OPTS, CLEAR_COOKIE_OPTS, USER_SELECT, safeUserPayload, findUserByEmail, issueEmailVerification, issueVerificationChallenge, comparePassword, emailAllowedForOrganization, resolveJoinLinkOrganization, ensureMembershipForTeamAccess, activeMembershipFor, teamCodeMissingMessage, noUserForTeamCodeMessage, invalidLoginMessage, pendingAccessMessage, normalizeAuthorCode } from './shared.js';

const router = express.Router();

router.post('/login', async (req, res) => {
  try {
    const { email, password, tournamentCode, joinToken } = req.body;
    const joinTokenValue = String(joinToken || '').trim();
    if (!email || !password || (!tournamentCode && !joinTokenValue)) {
      return sendError(
        res,
        400,
        'EMAIL_PASSWORD_AND_TEAM_CODE_ARE_REQUIRED',
        'Email, password, and workspace access are required.'
      );
    }
    const normalizedEmail = normalizeEmail(email);

    if (!joinTokenValue && (await isOwnerTournamentCode(prisma, tournamentCode))) {
      if (!isOwnerEmail(normalizedEmail)) {
        return sendError(
          res,
          403,
          'OWNER_CODE_DENIED',
          'That door is ornamental unless your name is on the tiny brass plaque.'
        );
      }
      let user = await findUserByEmail(normalizedEmail);
      if (!user) {
        const secureUser = userSecureData({
          email: normalizedEmail,
          firstName: 'Arpit',
          lastName: 'Uppal',
          mathExp: '',
        });
        user = await prisma.user.create({
          data: {
            ...secureUser,
            emailHash: emailIndex(normalizedEmail),
            email:
              secureUser.email === normalizedEmail ? normalizedEmail : publicEmailPlaceholder(normalizedEmail),
            password: await bcrypt.hash(shouldUsePepperedPasswords() ? passwordInput(password) : password, 10),
            passwordVersion: shouldUsePepperedPasswords() ? 2 : 1,
            initials: 'AU',
            mathExp: '',
            emailVerifiedAt: new Date(),
          },
          select: USER_SELECT,
        });
      } else {
        let valid = await comparePassword(user, password);
        if (!valid && supabaseConfigured()) {
          const sbUser = await verifyPasswordWithSupabase(normalizedEmail, password);
          if (sbUser?.id) {
            valid = true;
            const hashed = await bcrypt.hash(
              shouldUsePepperedPasswords() ? passwordInput(password) : password,
              10
            );
            await prisma.user.update({
              where: { id: user.id },
              data: {
                password: hashed,
                passwordVersion: shouldUsePepperedPasswords() ? 2 : 1,
                supabaseUserId: sbUser.id,
              },
            });
            user.supabaseUserId = sbUser.id;
          }
        }
        if (!valid) {
          // SECURITY: signal in the audit log — repeated failures against the
          // owner email are a targeted attack, not noise.
          await writeSecurityAudit(prisma, {
            actorUserId: user.id,
            severity: 'warning',
            eventType: 'owner.login.failed',
            message: 'Failed owner-panel login (bad password) with the owner code.',
          }).catch(() => {});
          return sendError(res, 400, 'INVALIDLOGINMESSAGE', invalidLoginMessage);
        }
      }
      if ((supabaseConfigured() || supabaseBridgeConfigured()) && !user.supabaseUserId) {
        const authUser = await ensureSupabaseIdentity(prisma, user, password);
        if (authUser?.id) user.supabaseUserId = authUser.id;
      }
      clearBridgeFailure(user.id);
      // SECURITY: short-lived owner token — the owner panel is re-entered per
      // working session, not held for a week.
      const token = mintSessionToken(user, { ownerMode: true });
      res.cookie('token', token, COOKIE_OPTS);
      return res.json({ token, user: safeUserPayload(user, { ownerMode: true }) });
    }

    let organization;
    if (joinTokenValue) {
      organization = await resolveJoinLinkOrganization(joinTokenValue);
      if (!organization) {
        return sendError(res, 404, 'JOIN_LINK_INVALID', 'This join link is invalid or has expired.');
      }
    } else {
      organization = await prisma.organization.findUnique({
        where: { tournamentCodeHash: tournamentCodeHash(tournamentCode) },
        include: { themeSettings: true },
      });
      if (!organization) {
        return sendError(res, 404, 'TEAM_CODE_NOT_FOUND', teamCodeMissingMessage);
      }
    }
    organization = await archiveExpiredDeletion(prisma, organization, { themeSettings: true });
    if (organization.deletionStatus === DELETION_STATUS.ARCHIVED) {
      return sendError(res, 410, 'TEAM_CODE_EXPIRED', EXPIRED_TEAM_CODE_MESSAGE);
    }

    let user = await findUserByEmail(normalizedEmail);
    if (!user) return sendError(res, 404, 'NO_USER_FOR_TEAM_CODE', noUserForTeamCodeMessage);

    let valid = await comparePassword(user, password);
    if (!valid && supabaseConfigured()) {
      const sbUser = await verifyPasswordWithSupabase(normalizedEmail, password);
      if (sbUser?.id) {
        valid = true;
        const hashed = await bcrypt.hash(
          shouldUsePepperedPasswords() ? passwordInput(password) : password,
          10
        );
        await prisma.user.update({
          where: { id: user.id },
          data: {
            password: hashed,
            passwordVersion: shouldUsePepperedPasswords() ? 2 : 1,
            supabaseUserId: sbUser.id,
          },
        });
        user.supabaseUserId = sbUser.id;
      }
    }
    // Fail closed before membership repair, account updates, or Supabase
    // credential sync. A failed password check must never mint a session.
    if (!valid) return sendError(res, 400, 'INVALIDLOGINMESSAGE', invalidLoginMessage);

    if (user.disabled) return sendError(res, 403, 'ACCOUNT_DISABLED', 'Account access is disabled.');
    if (!user.emailVerifiedAt) {
      // The password is proven; the mailbox is not. Hand back the same
      // purpose-bound challenge registration uses so the ordinary code pair
      // (/resend-registration + /verify-registration) can finish the sign-in.
      // Automatically dispatch the verification email on this initial login attempt
      // so the user does not have to click "Resend code".
      let issued = null;
      if (mailConfigured()) {
        issued = await issueEmailVerification(prisma, user, normalizedEmail);
      }
      const challenge = issueVerificationChallenge(user, {
        purpose: 'register-verify',
        organizationId: organization.id,
      });
      return sendError(res, 403, 'EMAIL_VERIFICATION_REQUIRED', 'Verify your email before signing in.', {
        challenge,
        email: normalizedEmail,
        sent: !!issued?.sent,
        throttled: !!issued?.throttled,
        retryAfterSeconds: issued?.retryAfterMs ? otpRetryAfterSeconds(issued.retryAfterMs) : 0,
      });
    }

    if (joinTokenValue && !emailAllowedForOrganization(organization, normalizedEmail)) {
      return sendError(
        res,
        403,
        'JOIN_EMAIL_NOT_ALLOWED',
        'That email address is not approved for this workspace.'
      );
    }

    // Reattach / create membership after password proof — mirrors register so
    // typo-corrected and Google-created accounts are not stuck as "user not found".
    let membership = await ensureMembershipForTeamAccess(user, organization, normalizedEmail);
    if (!membership) {
      return sendError(res, 404, 'NO_USER_FOR_TEAM_CODE', noUserForTeamCodeMessage);
    }

    if (membership.status === 'disabled') {
      return sendError(res, 403, 'ACCOUNT_DISABLED', 'Account access is disabled.');
    }

    // E1 auth bridge: if Supabase is configured and the user has no Supabase
    // identity yet, link it now. The typed email is passed as a fallback for
    // accounts whose stored email cannot be decrypted (field-key rotation):
    // the account was just found by the blind index of exactly this address,
    // so it is provably the account's email.
    if ((supabaseConfigured() || supabaseBridgeConfigured()) && !user.supabaseUserId) {
      const authUser = await ensureSupabaseIdentity(prisma, user, password, { email: normalizedEmail });
      if (authUser?.id) {
        user.supabaseUserId = authUser.id;
      }
    }
    clearBridgeFailure(user.id);

    user = await prisma.user.update({
      where: { id: user.id },
      data: {
        activeOrganizationId: organization.id,
      },
      select: USER_SELECT,
    });
    membership = activeMembershipFor(user) || membership;

    // Unlinked accounts still get the repair fallback: if identity linking
    // above failed but a matching provider user exists, bridgeLogin can find
    // and link it. A linked account needs neither a directory lookup nor a
    // provider sign-in — the returned Supabase session is discarded and the
    // app JWT is the session the API actually accepts. Password changes and
    // resets already sync Supabase through updateSupabasePassword.
    if (supabaseConfigured() && !user.supabaseUserId) {
      await bridgeLoginToSupabase(prisma, user, password).catch(() => {});
    }
    const token = mintSessionToken(user);
    res.cookie('token', token, COOKIE_OPTS);
    res.json({
      token,
      authMode: 'app',
      user: safeUserPayload(user, { membership, organization }),
      message: membership.status === 'approved' ? 'Logged in.' : pendingAccessMessage,
    });
  } catch (error) {
    console.error('Login error:', error);
    sendError(res, 500, 'LOGIN_FAILED', 'Failed to log in.');
  }
});

// OAuth callback: the client completes the Supabase OAuth dance (Google, GitHub)
// and presents the access token here. The token is verified against the auth
// server, verified email is checked, resolved to (or created as) the app user,
// and a normal app session is issued.
router.post('/supabase-session', async (req, res) => {
  try {
    const accessToken = String(req.body?.accessToken || '');
    const tournamentCode = String(req.body?.tournamentCode || '').trim();
    const linkOtp = String(req.body?.otp || '').trim();
    if (!accessToken) return sendError(res, 400, 'ACCESS_TOKEN_REQUIRED', 'Access token is required.');
    const supabaseUser = await verifySupabaseToken(accessToken);
    if (!supabaseUser?.id) return sendError(res, 401, 'INVALID_TOKEN', 'Invalid token.');

    const normalizedEmail = normalizeEmail(supabaseUser.email || '');
    const emailVerified = Boolean(
      supabaseUser.email_confirmed_at ||
      supabaseUser.user_metadata?.email_verified ||
      supabaseUser.app_metadata?.email_verified
    );
    if (!normalizedEmail || !emailVerified) {
      return sendError(res, 403, 'EMAIL_VERIFICATION_REQUIRED', 'Verify your email with your OAuth provider before signing in.');
    }

    let user = await prisma.user.findFirst({
      where: {
        OR: [{ supabaseUserId: supabaseUser.id }, ...emailIdentityFilters(normalizedEmail)],
      },
      select: USER_SELECT,
    });

    if (!user) {
      const email = normalizedEmail;
      const meta = supabaseUser.user_metadata || {};
      const firstName = String(meta.given_name || meta.full_name?.split(' ')[0] || meta.user_name || '').slice(0, 60);
      const lastName = String(meta.family_name || meta.full_name?.split(' ').slice(1).join(' ') || '').slice(
        0,
        60
      );
      const secureUser = userSecureData({ email, firstName, lastName, mathExp: '' });
      user = await prisma.user.create({
        data: {
          ...secureUser,
          emailHash: emailIndex(email),
          email: secureUser.email === email ? email : publicEmailPlaceholder(email),
          supabaseUserId: supabaseUser.id,
          password: await bcrypt.hash(
            Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2),
            10
          ),
          passwordVersion: 0, // no recoverable password — OAuth identity only
          initials: normalizeAuthorCode(undefined, { firstName, lastName }) || 'U',
          mathExp: secureUser.mathExp ?? '',
          activeOrganizationId: null,
          emailVerifiedAt: new Date(),
        },
        select: USER_SELECT,
      });
    } else if (!user.supabaseUserId) {
      // Hardened linking: if user has a password-based account, require email OTP proof.
      if (user.passwordVersion > 0) {
        if (!mailConfigured()) {
          return sendError(
            res,
            503,
            'LINKING_VERIFICATION_UNAVAILABLE',
            'Email confirmation is unavailable. Sign in with your password instead.'
          );
        }
        if (!linkOtp) {
          const issued = await issueEmailVerification(prisma, user, normalizedEmail);
          if (!issued?.sent && !issued?.throttled) {
            return sendError(
              res,
              503,
              'LINKING_VERIFICATION_UNAVAILABLE',
              'We could not send a confirmation code right now. Try again shortly.'
            );
          }
          return res.status(200).json({
            linkingRequired: true,
            email: normalizedEmail,
            message: 'An existing password account was found with this email. We sent a 6-digit confirmation code to verify ownership before linking.',
            retryAfter: issued?.retryAfter || 0,
          });
        }
        const expired =
          !user.emailVerificationCodeHash ||
          !user.emailVerificationCodeExpiresAt ||
          new Date(user.emailVerificationCodeExpiresAt).getTime() <= Date.now();
        if (expired || !verifyOtp(linkOtp, user.emailVerificationCodeHash)) {
          return sendError(res, 400, 'INVALID_OTP', 'Invalid or expired confirmation code.');
        }
      }
      user = await prisma.user.update({
        where: { id: user.id },
        data: {
          supabaseUserId: supabaseUser.id,
          emailVerifiedAt: user.emailVerifiedAt || new Date(),
          emailVerificationCodeHash: null,
          emailVerificationCodeExpiresAt: null,
        },
        select: USER_SELECT,
      });
    }

    if (user.disabled) return sendError(res, 403, 'ACCOUNT_DISABLED', 'Account access is disabled.');
    if (!user.emailVerifiedAt) {
      user = await prisma.user.update({
        where: { id: user.id },
        data: { emailVerifiedAt: new Date() },
        select: USER_SELECT,
      });
    }

    // SECURITY (post-breach hardening): this endpoint mints a full app JWT.
    // It used to do so for ANY valid Supabase identity with no team code, and
    // combined with the default-org fallback in getCurrentOrganization, an
    // attacker with ANY Google account could read the default workspace's
    // entire content library. Now the endpoint REQUIRES a team code: without
    // one it only returns an existing, verifiable workspace membership (and
    // never mints access to the default workspace).
    if (tournamentCode && (await isOwnerTournamentCode(prisma, tournamentCode))) {
      return sendError(res, 403, 'FORBIDDEN', 'Use email sign-in for owner access.');
    }
    if (tournamentCode) {
      const orgByCode = await prisma.organization.findUnique({
        where: { tournamentCodeHash: tournamentCodeHash(tournamentCode) },
        select: { id: true },
      });
      if (!orgByCode) return sendError(res, 403, 'TEAM_CODE_NOT_FOUND', 'Unknown team code.');
    }
    if (!tournamentCode && !user?.organizationMemberships?.some((m) => m.status === 'approved')) {
      return sendError(
        res,
        403,
        'TEAM_CODE_REQUIRED',
        'Team code required — sign in through your team’s join flow.'
      );
    }
    // The team code carries the login/register context. Reattach membership if
    // the account exists but the org link was missing (typo correction / Google
    // first-touch), then activate approved memberships.
    let membership = activeMembershipFor(user);
    let organization = membership?.organization || null;
    if (tournamentCode && !(await isOwnerTournamentCode(prisma, tournamentCode))) {
      const org = await prisma.organization.findUnique({
        where: { tournamentCodeHash: tournamentCodeHash(tournamentCode) },
        include: { themeSettings: true },
      });
      if (org) {
        const email = normalizeEmail(
          readEncrypted(user, 'email', 'emailCiphertext', user.email || '') || normalizedEmail
        );
        const ensured = await ensureMembershipForTeamAccess(user, org, email);
        if (ensured) {
          membership = ensured;
          organization = ensured.organization || org;
          if (ensured.status === 'approved') {
            user = await prisma.user.update({
              where: { id: user.id },
              data: { activeOrganizationId: org.id },
              select: USER_SELECT,
            });
            membership = activeMembershipFor(user) || ensured;
            organization = membership?.organization || org;
          }
        }
      }
    }

    if (membership?.status === 'disabled') {
      return sendError(res, 403, 'ACCOUNT_DISABLED', 'Account access is disabled.');
    }
    const token = mintSessionToken(user);
    res.cookie('token', token, COOKIE_OPTS);
    res.json({
      token,
      authMode: 'supabase',
      user: safeUserPayload(user, { membership, organization }),
      message:
        membership?.status === 'approved'
          ? 'Signed in.'
          : membership
            ? pendingAccessMessage
            : 'Signed in.',
    });
  } catch (error) {
    console.error('Google session exchange error:', error);
    sendError(res, 500, 'SUPABASE_SESSION_EXCHANGE_FAILED', 'Failed to complete sign-in.');
  }
});

router.post('/logout', async (req, res) => {
  // Two scopes, both meaning "this browser is done":
  //
  //  • default (the Sign out button, authenticated): revoke the account's
  //    sessions and clear the cookie, so a captured bearer token dies with the
  //    sign-out.
  //  • scope:'device' (sent by the client on every document load): clear THIS
  //    browser's cookie and nothing else. Reloading a page or opening a new tab
  //    must start signed out, but must not knock the person out of their other
  //    devices — sessionVersion is account-wide, not per-device.
  //
  // The device scope is intentionally unauthenticated (it runs before any
  // session exists) and idempotent.
  const deviceOnly = String(req.body?.scope || '') === 'device';
  if (deviceOnly) {
    res.clearCookie('token', CLEAR_COOKIE_OPTS);
    return res.json({ message: 'Signed out on this device', success: true });
  }
  try {
    const bearer = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    const identity = bearer ? await resolveAppSession(prisma, bearer) : null;
    if (identity) {
      await prisma.user.update({
        where: { id: identity.userId },
        data: { sessionVersion: { increment: 1 } },
      });
    }
    res.clearCookie('token', CLEAR_COOKIE_OPTS);
    res.json({ message: 'Logged out', success: true });
  } catch (error) {
    sendError(res, 503, 'SESSION_REVOCATION_FAILED', 'Could not revoke the session. Try signing out again.');
  }
});

// Request deletion of your own account. The endpoint never accepts a target
// id: the only account it can touch is the one proved by the session. It does
// not erase anything. It revokes every session, signs the account out, and
// starts a server-owned 14-day recovery window. The returned restore token is
// purpose-bound to this user and cannot be used to restore anyone else.

export default router;
