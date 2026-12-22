import express from 'express';
import { sendError, bcrypt, jwt, prisma, privilegedDb, mintSessionToken, supabaseConfigured, supabaseBridgeConfigured, bridgeLoginToSupabase, ensureSupabaseIdentity, updateSupabaseEmail, clearBridgeFailure, decodeOptionalUser, BUILT_IN_ANSWER_TYPES, BUILT_IN_ROUND_TYPES, DEFAULT_DARK_THEME, DEFAULT_LIGHT_THEME, DEFAULT_PAGE_ACCESS, DEFAULT_WORKSPACE_TOPICS, serializeOrganization, snapshotRolePolicy, upsertThemeSettingsPrivileged, DEFAULT_ROLE_POLICY, domainIndex, emailIdentityFilters, emailIndex, encryptedJsonWrite, isOwnerTournamentCode, normalizeDomain, normalizeEmail, passwordInput, publicEmailPlaceholder, readEncrypted, shouldUsePepperedPasswords, tournamentCodeHash, userSecureData, archiveExpiredDeletion, DELETION_STATUS, EXPIRED_TEAM_CODE_MESSAGE, availableTournamentCodeHash, sendTournamentCodeError, settingsWithTournamentCode, signupTrialBillingSettings, mailConfigured, verifyOtp, COOKIE_OPTS, USER_SELECT, safeUserPayload, findUserByEmail, issueEmailVerification, issueVerificationChallenge, consumeVerificationChallenge, sendVerificationThrottled, comparePassword, emailAllowedForOrganization, resolveJoinLinkOrganization, activeMembershipFor, genericTournamentAccessError, pendingAccessMessage, normalizeWorkspaceSlug, normalizeList, normalizeAuthorCode, fullManagerPageAccess, otpVerifyLimiter } from './shared.js';
import { createWelcomeNotification } from '../../lib/notificationInbox.js';
import { notifyPendingMemberApproval } from '../../lib/memberApprovalNotifications.js';

const router = express.Router();

router.post('/create-organization', async (req, res) => {
  try {
    const {
      email,
      password,
      firstName,
      lastName,
      initials,
      organizationName,
      shortName,
      slug,
      tournamentCode,
      template = 'math',
      topics = [],
      customRoles = [],
      allowedEmailDomains = [],
      customEmails = [],
    } = req.body;
    const normalizedEmail = normalizeEmail(email);
    const normalizedSlug = normalizeWorkspaceSlug(slug || shortName || organizationName);
    if (!organizationName?.trim() || !shortName?.trim() || !normalizedSlug || !tournamentCode?.trim()) {
      return sendError(
        res,
        400,
        'ORGANIZATION_NAME_SHORT_NAME_SLUG_AND_TEAM_CODE_ARE_REQUIRED',
        'Organization name, short name, slug, and team code are required.'
      );
    }
    if (await isOwnerTournamentCode(prisma, tournamentCode)) {
      return sendError(res, 400, 'CHOOSE_A_DIFFERENT_TEAM_CODE', 'Choose a different team code.');
    }
    const existingSlug = await prisma.organization.findUnique({
      where: { slug: normalizedSlug },
      select: { id: true },
    });
    if (existingSlug) {
      return sendError(
        res,
        400,
        'THAT_SLUG_IS_UNAVAILABLE_CHOOSE_A_DIFFERENT_SLUG',
        'That slug is unavailable. Choose a different slug.'
      );
    }

    // Google-authenticated creators (OAuth flow) arrive with a valid session
    // but no password — the account already exists and is email-verified.
    const sessionIdentity = await decodeOptionalUser(req);
    let user = null;
    let createdNewAccount = false;
    if (sessionIdentity?.userId) {
      user = await prisma.user.findUnique({
        where: { id: sessionIdentity.userId },
        select: USER_SELECT,
      });
    }
    if (user) {
      if (user.disabled) return sendError(res, 403, 'ACCOUNT_DISABLED', 'ACCOUNT_DISABLED');
      if (!user.emailVerifiedAt) {
        return sendError(res, 403, 'EMAIL_VERIFICATION_REQUIRED', 'Verify your email before creating an organization.');
      }
    } else {
      // Email/password path: require the full identity.
      if (!normalizedEmail || !password || !firstName || !lastName) {
        return sendError(
          res,
          400,
          'CREATOR_NAME_EMAIL_AND_PASSWORD_ARE_REQUIRED',
          'Creator name, email, and password are required.'
        );
      }
      if (String(password).length < 8) {
        return sendError(
          res,
          400,
          'PASSWORD_MUST_BE_AT_LEAST_8_CHARACTERS',
          'Password must be at least 8 characters.'
        );
      }
      const existingUser = await findUserByEmail(normalizedEmail);
      if (existingUser) {
        const valid = await comparePassword(existingUser, password);
        if (!valid) {
          return sendError(
            res,
            400,
            'THAT_ACCOUNT_ALREADY_EXISTS_SIGN_IN_WITH_ITS_PASSWORD_TO_CREATE_AN_ORGANIZATION',
            'That account already exists. Sign in with its password to create an organization.'
          );
        }
        if (existingUser.disabled) return sendError(res, 403, 'ACCOUNT_DISABLED', 'ACCOUNT_DISABLED');
        user = existingUser;
      } else {
        const secureUser = userSecureData({
          email: normalizedEmail,
          firstName,
          lastName,
          mathExp: '',
        });
        user = await prisma.user.create({
          data: {
            ...secureUser,
            emailHash: emailIndex(normalizedEmail),
            email:
              secureUser.email === normalizedEmail
                ? normalizedEmail
                : publicEmailPlaceholder(normalizedEmail),
            password: await bcrypt.hash(
              shouldUsePepperedPasswords() ? passwordInput(password) : password,
              10
            ),
            passwordVersion: shouldUsePepperedPasswords() ? 2 : 1,
            initials: normalizeAuthorCode(initials, { firstName, lastName }),
            mathExp: secureUser.mathExp ?? '',
            activeOrganizationId: null,
          },
          select: USER_SELECT,
        });
        createdNewAccount = true;
        // E1 3c: new workspace creators are Supabase-native from the start too.
        if (supabaseConfigured() || supabaseBridgeConfigured()) {
          const authUser = await ensureSupabaseIdentity(prisma, user, password);
          if (authUser?.id) user.supabaseUserId = authUser.id;
        }
        clearBridgeFailure(user.id);
      }
    }

    const domainList = normalizeList(allowedEmailDomains, normalizeDomain);
    const customEmailList = normalizeList(customEmails, normalizeEmail);
    const encryptedDomains = encryptedJsonWrite(domainList);
    const encryptedEmails = encryptedJsonWrite(customEmailList);
    const nextCodeHash = await availableTournamentCodeHash(prisma, tournamentCode);

    const workspaceTopics =
      Array.isArray(topics) && topics.length > 0
        ? topics.map((t) => String(t || '').trim()).filter(Boolean)
        : DEFAULT_WORKSPACE_TOPICS;

    const cleanCustomRoles =
      Array.isArray(customRoles) && customRoles.length > 0
        ? customRoles
            .map((r) =>
              typeof r === 'string'
                ? { name: r.trim(), desc: '' }
                : { name: String(r?.name || '').trim(), desc: String(r?.desc || '').trim() }
            )
            .filter((r) => r.name)
        : [];

    const workspaceRoleNames = cleanCustomRoles.length > 0
      ? cleanCustomRoles.map((r) => r.name)
      : ['Writing', 'Review', 'Logistics', 'Design', 'Engineering', 'Outreach'];

    const organization = await prisma.organization.create({
      data: {
        slug: normalizedSlug,
        name: String(organizationName).trim(),
        shortName: String(shortName).trim(),
        allowedEmailDomains: encryptedDomains.ciphertext ? [] : domainList,
        allowedEmailDomainHashes: domainList.map(domainIndex),
        allowedEmailDomainsCiphertext: encryptedDomains.ciphertext,
        customEmailHashes: customEmailList.map(emailIndex),
        customEmailsCiphertext: encryptedEmails.ciphertext,
        tournamentCodeHash: nextCodeHash,
        topics: workspaceTopics,
        roundTypes: BUILT_IN_ROUND_TYPES,
        answerTypes: BUILT_IN_ANSWER_TYPES,
        tagGroups: {
          subject: workspaceTopics,
          round: BUILT_IN_ROUND_TYPES.map((round) => round.value),
          team: workspaceRoleNames,
          workflow: ['Draft', 'Review', 'Validate', 'Final', 'Archive'],
        },
        theme: DEFAULT_LIGHT_THEME,
        lightTheme: DEFAULT_LIGHT_THEME,
        darkTheme: DEFAULT_DARK_THEME,
        defaultPageAccess: DEFAULT_PAGE_ACCESS,
        minimumAcceptedProblems: 0,
        settings: settingsWithTournamentCode(
          {
            sharpCorners: true,
            creationSource: 'self_serve',
            setupStatus: 'starter',
            template: String(template || 'math').toLowerCase(),
            customRoles: cleanCustomRoles,
            creatorUserId: user.id,
            creatorEmailHash: emailIndex(normalizedEmail),
            rolePolicy: snapshotRolePolicy(DEFAULT_ROLE_POLICY),
            // Signup trial pick (Regional 30d / Consortium 14d); defaults
            // to Regional when the client sends nothing usable.
            billing: signupTrialBillingSettings(req.body?.trialPlan),
          },
          tournamentCode
        ),
      },
    });

    // RLS: the nested themeSettings write must happen on the privileged
    // client — inside the RLS request tx, app_org_write() is still false
    // (the manager membership below doesn't exist yet) and Postgres rejects
    // the insert with 42501.
    await upsertThemeSettingsPrivileged(organization.id, {
      primaryColor: DEFAULT_LIGHT_THEME.primaryColor,
      accentColor: DEFAULT_LIGHT_THEME.accentColor,
      sidebarColor: DEFAULT_LIGHT_THEME.sidebarColor,
      ctaColor: DEFAULT_LIGHT_THEME.ctaColor,
      ctaTextColor: DEFAULT_LIGHT_THEME.ctaTextColor,
      lightTheme: DEFAULT_LIGHT_THEME,
      darkTheme: DEFAULT_DARK_THEME,
    });

    await prisma.organizationMembership.upsert({
      where: { userId_organizationId: { userId: user.id, organizationId: organization.id } },
      update: {
        role: 'prose_manager',
        status: 'approved',
        pageAccess: fullManagerPageAccess,
        manualOverride: true,
        onboardingComplete: false,
        approvedAt: new Date(),
        approvedById: user.id,
      },
      create: {
        userId: user.id,
        organizationId: organization.id,
        role: 'prose_manager',
        status: 'approved',
        pageAccess: fullManagerPageAccess,
        manualOverride: true,
        onboardingComplete: false,
        approvedAt: new Date(),
        approvedById: user.id,
      },
    });

    const hadActiveOrganization = Boolean(user.activeOrganizationId);
    user = await prisma.user.update({
      where: { id: user.id },
      data: {
        activeOrganizationId: organization.id,
      },
      select: USER_SELECT,
    });
    // Creating the first workspace is the moment a new account can actually
    // receive inbox mail. Best-effort: a notification failure must not fail
    // registration after the account and organization already exist.
    if (createdNewAccount || !hadActiveOrganization) {
      await createWelcomeNotification(privilegedDb, {
        userId: user.id,
        organizationId: organization.id,
      }).catch(() => {});
    }

    // ── V2 onboarding gate: no session before email proof ────────────────
    // Google-authenticated creators are verified at OAuth exchange; verified
    // accounts joining/creating another team skip the OTP (spec decision 4).
    // New email creators get a short-lived purpose-bound challenge + OTP —
    // never a session — until POST /auth/verify-create-org consumes it.
    if (user.emailVerifiedAt) {
      // Google-authed or previously verified creator: straight in.
      return completeVerifiedCreateOrg(req, res, user, {
        organizationId: organization.id,
      });
    }

    if (process.env.NODE_ENV === 'production') {
      if (mailConfigured()) {
        // Decision 8: production requires real email proof — fail closed if the
        // provider rejects the send. A throttled send is not a failure: the code
        // from a moment ago is still valid, so the challenge goes out.
        const issued = await issueEmailVerification(prisma, user, normalizedEmail);
        if (!issued.sent && !issued.throttled) {
          return sendError(
            res,
            503,
            'VERIFICATION_TEMPORARILY_UNAVAILABLE',
            'We could not send a verification code right now. Please try again shortly.'
          );
        }
        const challenge = issueVerificationChallenge(user, {
          purpose: 'create-org-verify',
          organizationId: organization.id,
        });
        return res.json({
          challenge,
          organizationId: organization.id,
          verificationRequired: true,
          message: 'Verification code sent to your email.',
        });
      }
      // Decision 8: missing production mail fails closed for new accounts.
      return sendError(
        res,
        503,
        'VERIFICATION_TEMPORARILY_UNAVAILABLE',
        'Email verification is temporarily unavailable. Please try again shortly.'
      );
    }

    // Dev/test fallback (no mail provider, OR a test key that can't actually
    // send): keep the flow usable, exactly like the register endpoint's
    // pre-hookup behavior. A non-functional Resend key in dev is treated as
    // "no mail configured" rather than a hard error.
    user = await prisma.user.update({
      where: { id: user.id },
      data: { emailVerifiedAt: new Date() },
      select: USER_SELECT,
    });
    return completeVerifiedCreateOrg(req, res, user, {
      organizationId: organization.id,
    });
  } catch (error) {
    if (sendTournamentCodeError(res, error)) return;
    if (error?.code === 'P2002') {
      return sendError(
        res,
        400,
        'THAT_SLUG_OR_TEAM_CODE_IS_UNAVAILABLE',
        'That slug or team code is unavailable.'
      );
    }
    console.error('Create organization error:', error);
    sendError(res, 500, 'ORGANIZATION_CREATE_FAILED', 'Failed to create organization.');
  }
});

// Finish a verified create-org: resolve the org + membership, mint the
// session, and return access. Shared by the verify-create-org flow and
// (pre-verified) create-organization responders.
const completeVerifiedCreateOrg = async (req, res, user, challengePayload) => {
  const organizationId = challengePayload?.organizationId || user.activeOrganizationId;
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
    include: { themeSettings: true },
  });
  if (!organization) return sendError(res, 404, 'ORGANIZATION_NOT_FOUND', 'Organization not found.');
  const membership = await prisma.organizationMembership.findUnique({
    where: { userId_organizationId: { userId: user.id, organizationId: organization.id } },
  });
  if (user.disabled || !user.emailVerifiedAt || membership?.status !== 'approved') {
    return sendError(res, 403, 'NOT_ORG_MEMBER', 'Verified, approved access is required.');
  }
  user = await prisma.user.update({
    where: { id: user.id },
    data: { activeOrganizationId: organization.id },
    select: USER_SELECT,
  });
  const activeMembership = activeMembershipFor(user) || membership;

  // The Supabase identity was linked at create time (ensureSupabaseIdentity);
  // ensure it here as well if it was missed or pending.
  if (!user.supabaseUserId && (supabaseConfigured() || supabaseBridgeConfigured())) {
    const authUser = await ensureSupabaseIdentity(prisma, user, null);
    if (authUser?.id) user.supabaseUserId = authUser.id;
  }
  clearBridgeFailure(user.id);
  const token = mintSessionToken(user);
  res.cookie('token', token, COOKIE_OPTS);
  res.json({
    token,
    authMode: 'app',
    user: safeUserPayload(user, { membership: activeMembership, organization }),
    organization: serializeOrganization(organization),
    message: 'Organization created.',
  });
};

// Consume the create-org challenge: OTP proof grants the session.
// Purpose-bound, one-time.
router.post('/verify-create-org', otpVerifyLimiter, async (req, res) => {
  try {
    const { challenge, code } = req.body;
    const codeValue = String(code || '').trim();
    if (!challenge || !codeValue) {
      return sendError(res, 400, 'CHALLENGE_AND_CODE_REQUIRED', 'Verification code is required.');
    }
    let payload;
    try {
      payload = jwt.verify(challenge, process.env.JWT_SECRET);
    } catch {
      return sendError(res, 400, 'CHALLENGE_EXPIRED', 'This verification session has expired. Start again.');
    }
    if (payload?.purpose !== 'create-org-verify') {
      return sendError(res, 400, 'CHALLENGE_EXPIRED', 'This verification session has expired. Start again.');
    }
    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: USER_SELECT,
    });
    if (!user) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');
    if (user.disabled) return sendError(res, 403, 'ACCOUNT_DISABLED', 'Account access is disabled.');
    if (user.emailVerifiedAt) {
      return sendError(res, 409, 'ALREADY_VERIFIED', 'This email is already verified. Sign in instead.');
    }
    if (Number(payload.sessionVersion) !== Number(user.sessionVersion)) {
      return sendError(res, 400, 'CHALLENGE_EXPIRED', 'This verification session has expired. Start again.');
    }
    if (
      !user.emailVerificationCodeHash ||
      !user.emailVerificationCodeExpiresAt ||
      user.emailVerificationCodeExpiresAt <= new Date()
    ) {
      return sendError(res, 400, 'CODE_EXPIRED', 'Verification code has expired. Request a new one.');
    }
    if (!verifyOtp(codeValue, user.emailVerificationCodeHash)) {
      return sendError(res, 400, 'INVALID_CODE', 'Invalid verification code.');
    }
    const consumed = await consumeVerificationChallenge(payload, {
      userId: user.id,
      purpose: 'create-org-verify',
      organizationId: payload.organizationId || null,
      sessionVersion: user.sessionVersion,
    });
    if (!consumed) {
      return sendError(res, 400, 'CHALLENGE_EXPIRED', 'This verification session has already been used. Start again.');
    }
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerifiedAt: new Date(),
        emailVerificationCodeHash: null,
        emailVerificationCodeExpiresAt: null,
      },
      select: USER_SELECT,
    });
    return completeVerifiedCreateOrg(req, res, updated, payload);
  } catch (error) {
    console.error('Verify create-organization error:', error);
    sendError(res, 500, 'VERIFICATION_FAILED', 'Failed to verify email.');
  }
});

// Re-issue the OTP for an in-flight create-org challenge (invalidates the
// previous code by replacing its hash+expiry).
router.post('/resend-create-org', async (req, res) => {
  try {
    const { challenge } = req.body;
    if (!challenge) {
      return sendError(res, 400, 'CHALLENGE_REQUIRED', 'Verification session is required.');
    }
    let payload;
    try {
      payload = jwt.verify(challenge, process.env.JWT_SECRET);
    } catch {
      return sendError(res, 400, 'CHALLENGE_EXPIRED', 'This verification session has expired. Start again.');
    }
    if (payload?.purpose !== 'create-org-verify') {
      return sendError(res, 400, 'CHALLENGE_EXPIRED', 'This verification session has expired. Start again.');
    }
    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: { id: true, email: true, emailCiphertext: true, emailVerifiedAt: true, sessionVersion: true },
    });
    if (!user) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');
    if (user.emailVerifiedAt) return res.json({ verificationRequired: false });
    if (payload.sessionVersion !== undefined && Number(payload.sessionVersion) !== Number(user.sessionVersion)) {
      return sendError(res, 400, 'CHALLENGE_EXPIRED', 'This verification session has expired. Start again.');
    }

    const email = readEncrypted(user, 'email', 'emailCiphertext', user.email || '');

    // Dev/test: a non-functional Resend key (mailConfigured() true but send
    // fails) is treated like "no mail" — the challenge was already issued, so
    // just report ready to verify without a send.
    const issued = mailConfigured() ? await issueEmailVerification(prisma, user, email) : null;
    // A click inside the cooldown sends nothing: the code already in the inbox
    // is the live one, and that is what the caller is told.
    if (issued?.throttled) return sendVerificationThrottled(res, issued.retryAfterMs);
    const sendOk = mailConfigured() && !!issued?.sent;
    if (process.env.NODE_ENV === 'production') {
      if (!mailConfigured()) {
        return sendError(
          res,
          503,
          'VERIFICATION_TEMPORARILY_UNAVAILABLE',
          'We could not send a verification code right now. Please try again shortly.'
        );
      }
      if (!sendOk) {
        return sendError(
          res,
          503,
          'VERIFICATION_TEMPORARILY_UNAVAILABLE',
          'We could not send a verification code right now. Please try again shortly.'
        );
      }
      return res.json({ verificationRequired: true, sent: true });
    }

    // Non-production: never block — the dev auto-verify path on create-org
    // already marked the email verified when it issued the challenge.
    if (!sendOk) return res.json({ verificationRequired: false });
    return res.json({ verificationRequired: true, sent: true });
  } catch (error) {
    console.error('Resend create-organization verification error:', error);
    sendError(res, 500, 'RESEND_VERIFICATION_FAILED', 'Failed to resend verification code.');
  }
});

// Change the email on an in-flight verification challenge (typo at signup).
// Authorized by the challenge JWT (identity) + current password (proof the
// registrant is the one correcting it). Re-targets the pending OTP to the new
// address; the challenge itself stays valid (userId/orgId unchanged).
router.post('/update-registration-email', async (req, res) => {
  try {
    const { challenge, newEmail, confirmEmail, currentPassword } = req.body;
    const normalized = normalizeEmail(newEmail);
    const normalizedConfirm = normalizeEmail(confirmEmail || newEmail);
    if (!challenge || !normalized || !currentPassword) {
      return sendError(
        res,
        400,
        'CHALLENGE_NEW_EMAIL_AND_PASSWORD_ARE_REQUIRED',
        'Verification session, new email, and current password are required.'
      );
    }
    if (confirmEmail && normalized !== normalizedConfirm) {
      return sendError(res, 400, 'EMAILS_DO_NOT_MATCH', 'New email and confirmation do not match.');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      return sendError(res, 400, 'INVALID_EMAIL', 'Enter a valid email address.');
    }
    let payload;
    try {
      payload = jwt.verify(challenge, process.env.JWT_SECRET);
    } catch {
      return sendError(res, 400, 'CHALLENGE_EXPIRED', 'This verification session has expired. Start again.');
    }
    if (payload?.purpose !== 'register-verify' && payload?.purpose !== 'create-org-verify') {
      return sendError(res, 400, 'CHALLENGE_EXPIRED', 'This verification session has expired. Start again.');
    }
    if (!payload.userId) {
      return sendError(res, 400, 'CHALLENGE_EXPIRED', 'This verification session has expired. Start again.');
    }
    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: {
        id: true,
        email: true,
        emailCiphertext: true,
        emailHash: true,
        emailVerifiedAt: true,
        password: true,
        passwordVersion: true,
        sessionVersion: true,
        supabaseUserId: true,
      },
    });
    if (!user) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');
    if (user.emailVerifiedAt) {
      return sendError(res, 409, 'ALREADY_VERIFIED', 'This email is already verified. Sign in instead.');
    }
    if (payload.sessionVersion !== undefined && Number(payload.sessionVersion) !== Number(user.sessionVersion)) {
      return sendError(res, 400, 'CHALLENGE_EXPIRED', 'This verification session has expired. Start again.');
    }
    const valid = await comparePassword(user, currentPassword);
    if (!valid) {
      return sendError(res, 400, 'CURRENT_PASSWORD_IS_INCORRECT', 'Current password is incorrect.');
    }
    const newHash = emailIndex(normalized);
    if (newHash !== user.emailHash) {
      const existing = await prisma.user.findFirst({
        where: { id: { not: user.id }, OR: emailIdentityFilters(normalized) },
        select: { id: true },
      });
      if (existing) return sendError(res, 409, 'EMAIL_IN_USE', 'That email is already in use.');
    }

    const secure = userSecureData({ email: normalized });
    await prisma.user.update({
      where: { id: user.id },
      data: {
        email: secure.email === normalized ? normalized : publicEmailPlaceholder(normalized),
        emailCiphertext: secure.emailCiphertext,
        emailHash: newHash,
        emailVerificationCodeHash: null,
        emailVerificationCodeExpiresAt: null,
      },
    });

    // Re-target the pending OTP to the corrected address. Production fails
    // closed if the provider rejects the send — same contract as resend.
    const fresh = { id: user.id };
    // The stored code was cleared when the address changed, so this send is
    // never throttled; either outcome means a code is on its way to the new
    // address.
    const issued = mailConfigured() ? await issueEmailVerification(prisma, fresh, normalized) : null;
    const sent = !!issued?.sent;
    if (process.env.NODE_ENV === 'production') {
      if (!mailConfigured() || !sent) {
        return sendError(
          res,
          503,
          'VERIFICATION_TEMPORARILY_UNAVAILABLE',
          'We updated your email but could not send a verification code right now. Use "Resend code" in a moment.'
        );
      }
    }

    // E1: keep any linked Supabase credential in sync (best-effort, non-fatal).
    if (user.supabaseUserId) {
      await updateSupabaseEmail(user.supabaseUserId, normalized).catch(() => {});
    }

    return res.json({ updated: true, email: normalized, sent: !!sent });
  } catch (error) {
    console.error('Update registration email error:', error);
    sendError(res, 500, 'FAILED_TO_UPDATE_EMAIL', 'Failed to update email.');
  }
});

// Consume the registration challenge: OTP proof grants the session
router.post('/verify-registration', otpVerifyLimiter, async (req, res) => {
  try {
    const { challenge, code } = req.body;
    const codeValue = String(code || '').trim();
    if (!challenge || !codeValue) {
      return sendError(res, 400, 'CHALLENGE_AND_CODE_REQUIRED', 'Verification code is required.');
    }
    let payload;
    try {
      payload = jwt.verify(challenge, process.env.JWT_SECRET);
    } catch {
      return sendError(res, 400, 'CHALLENGE_EXPIRED', 'This verification session has expired. Start again.');
    }
    if (payload?.purpose !== 'register-verify') {
      return sendError(res, 400, 'CHALLENGE_EXPIRED', 'This verification session has expired. Start again.');
    }
    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: USER_SELECT,
    });
    if (!user) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');
    if (user.disabled) return sendError(res, 403, 'ACCOUNT_DISABLED', 'Account access is disabled.');
    if (user.emailVerifiedAt) {
      return sendError(res, 409, 'ALREADY_VERIFIED', 'This email is already verified. Sign in instead.');
    }
    if (Number(payload.sessionVersion) !== Number(user.sessionVersion)) {
      return sendError(res, 400, 'CHALLENGE_EXPIRED', 'This verification session has expired. Start again.');
    }
    if (!payload.organizationId) {
      return sendError(res, 400, 'CHALLENGE_EXPIRED', 'This verification session has expired. Start again.');
    }
    if (
      !user.emailVerificationCodeHash ||
      !user.emailVerificationCodeExpiresAt ||
      user.emailVerificationCodeExpiresAt <= new Date()
    ) {
      return sendError(res, 400, 'CODE_EXPIRED', 'Verification code has expired. Request a new one.');
    }
    if (!verifyOtp(codeValue, user.emailVerificationCodeHash)) {
      return sendError(res, 400, 'INVALID_CODE', 'Invalid verification code.');
    }

    const organization = await prisma.organization.findUnique({
      where: { id: payload.organizationId },
      include: { themeSettings: true },
    });
    if (!organization) {
      return sendError(res, 404, 'ORGANIZATION_NOT_FOUND', 'Organization not found.');
    }
    const consumed = await consumeVerificationChallenge(payload, {
      userId: user.id,
      purpose: 'register-verify',
      organizationId: organization.id,
      sessionVersion: user.sessionVersion,
    });
    if (!consumed) {
      return sendError(res, 400, 'CHALLENGE_EXPIRED', 'This verification session has already been used. Start again.');
    }

    const updatedUser = await prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerifiedAt: new Date(),
        emailVerificationCodeHash: null,
        emailVerificationCodeExpiresAt: null,
      },
      select: USER_SELECT,
    });

    const membership = await prisma.organizationMembership.findUnique({
      where: { userId_organizationId: { userId: updatedUser.id, organizationId: organization.id } },
      include: { organization: { include: { themeSettings: true } } },
    });

    if (!membership || membership.status === 'disabled') {
      return sendError(res, 403, 'ACCOUNT_DISABLED', 'Account access is disabled.');
    }

    if (membership.status === 'pending') {

      await notifyPendingMemberApproval(privilegedDb, {

        organization,

        pendingUser: updatedUser,

      }).catch(() => {});

    }


    // The identity was linked at registration. If it was missed or pending,
    // ensure it now so the new session is native from the start.
    if (!updatedUser.supabaseUserId && (supabaseConfigured() || supabaseBridgeConfigured())) {
      const authUser = await ensureSupabaseIdentity(prisma, updatedUser, null);
      if (authUser?.id) updatedUser.supabaseUserId = authUser.id;
    }
    clearBridgeFailure(updatedUser.id);
    const token = mintSessionToken(updatedUser);
    res.cookie('token', token, COOKIE_OPTS);
    return res.json({
      token,
      authMode: 'app',
      user: safeUserPayload(updatedUser, { membership, organization }),
      message: membership?.status === 'approved' ? 'Account ready.' : pendingAccessMessage,
    });
  } catch (error) {
    console.error('Verify registration error:', error);
    sendError(res, 500, 'VERIFICATION_FAILED', 'Failed to verify email.');
  }
});

// Re-issue the OTP for an in-flight registration challenge
router.post('/resend-registration', async (req, res) => {
  try {
    const { challenge } = req.body;
    if (!challenge) {
      return sendError(res, 400, 'CHALLENGE_REQUIRED', 'Verification session is required.');
    }
    let payload;
    try {
      payload = jwt.verify(challenge, process.env.JWT_SECRET);
    } catch {
      return sendError(res, 400, 'CHALLENGE_EXPIRED', 'This verification session has expired. Start again.');
    }
    if (payload?.purpose !== 'register-verify') {
      return sendError(res, 400, 'CHALLENGE_EXPIRED', 'This verification session has expired. Start again.');
    }
    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: { id: true, email: true, emailCiphertext: true, emailVerifiedAt: true, sessionVersion: true },
    });
    if (!user) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');
    if (user.emailVerifiedAt) return res.json({ verificationRequired: false });
    if (payload.sessionVersion !== undefined && Number(payload.sessionVersion) !== Number(user.sessionVersion)) {
      return sendError(res, 400, 'CHALLENGE_EXPIRED', 'This verification session has expired. Start again.');
    }

    const email = readEncrypted(user, 'email', 'emailCiphertext', user.email || '');
    const issued = mailConfigured() ? await issueEmailVerification(prisma, user, email) : null;
    // The repeated click that lands inside the cooldown sends nothing, and the
    // client is told that plainly instead of waiting on an email that will not
    // arrive.
    if (issued?.throttled) return sendVerificationThrottled(res, issued.retryAfterMs);
    const sendOk = mailConfigured() && !!issued?.sent;
    if (process.env.NODE_ENV === 'production') {
      if (!mailConfigured() || !sendOk) {
        return sendError(
          res,
          503,
          'VERIFICATION_TEMPORARILY_UNAVAILABLE',
          'We could not send a verification code right now. Please try again shortly.'
        );
      }
    }
    return res.json({ verificationRequired: true, sent: true });
  } catch (error) {
    console.error('Resend registration error:', error);
    sendError(res, 500, 'RESEND_VERIFICATION_FAILED', 'Failed to resend verification code.');
  }
});

// Register: create or attach an account to the requested private team workspace.
router.post('/register', async (req, res) => {
  try {
    const { email, password, firstName, lastName, initials, tournamentCode, joinToken } = req.body;
    const normalizedEmail = normalizeEmail(email);
    const joinTokenValue = String(joinToken || '').trim();
    if (!normalizedEmail || !password || !firstName || !lastName || (!tournamentCode && !joinTokenValue)) {
      return sendError(
        res,
        400,
        'EMAIL_PASSWORD_FIRST_NAME_LAST_NAME_AND_TEAM_CODE_ARE_REQUIRED',
        'Email, password, first name, last name, and workspace access are required.'
      );
    }
    if (password.length < 8) {
      return sendError(
        res,
        400,
        'PASSWORD_MUST_BE_AT_LEAST_8_CHARACTERS',
        'Password must be at least 8 characters.'
      );
    }
    if (!joinTokenValue && (await isOwnerTournamentCode(prisma, tournamentCode))) {
      return sendError(res, 400, 'GENERICTOURNAMENTACCESSERROR', genericTournamentAccessError);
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
        return sendError(res, 404, 'TEAM_CODE_NOT_FOUND', 'This code does not exist.');
      }
    }
    if (!emailAllowedForOrganization(organization, normalizedEmail)) {
      return joinTokenValue
        ? sendError(
            res,
            403,
            'JOIN_EMAIL_NOT_ALLOWED',
            'That email address is not approved for this workspace.'
          )
        : sendError(res, 400, 'GENERICTOURNAMENTACCESSERROR', genericTournamentAccessError);
    }
    organization = await archiveExpiredDeletion(prisma, organization, { themeSettings: true });
    if (organization.deletionStatus === DELETION_STATUS.ARCHIVED) {
      return sendError(res, 410, 'TEAM_CODE_EXPIRED', EXPIRED_TEAM_CODE_MESSAGE);
    }

    let user = await findUserByEmail(normalizedEmail);
    // True only when the row already existed AND this request proved its
    // password. The duplicate-signup answer below must never fire for an
    // account this request just created.
    let existingAccount = false;
    let createdNewAccount = false;
    if (user) {
      const valid = await comparePassword(user, password);
      if (!valid) return sendError(res, 400, 'GENERICTOURNAMENTACCESSERROR', genericTournamentAccessError);
      if (user.disabled) return sendError(res, 403, 'ACCOUNT_DISABLED', 'ACCOUNT_DISABLED');
      existingAccount = true;
    } else {
      const secureUser = userSecureData({
        email: normalizedEmail,
        firstName,
        lastName,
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
          initials: normalizeAuthorCode(initials, { firstName, lastName }),
          mathExp: secureUser.mathExp ?? '',
          activeOrganizationId: null,
        },
        select: USER_SELECT,
      });
      createdNewAccount = true;
      // E1 3c: new accounts are Supabase-native from the start when configured.
      if (supabaseConfigured() || supabaseBridgeConfigured()) {
        const authUser = await ensureSupabaseIdentity(prisma, user, password);
        if (authUser?.id) user.supabaseUserId = authUser.id;
      }
      clearBridgeFailure(user.id);
      // In dev/test without mail configured, mark verified so verification
      // never blocks anyone pre-hookup. When mail is configured, OTP verification
      // will be issued once below.
      if (!mailConfigured() && process.env.NODE_ENV !== 'production') {
        user = await prisma.user.update({
          where: { id: user.id },
          data: { emailVerifiedAt: new Date() },
          select: USER_SELECT,
        });
      }
    }

    let membership = await prisma.organizationMembership.findUnique({
      where: { userId_organizationId: { userId: user.id, organizationId: organization.id } },
      include: { organization: { include: { themeSettings: true } } },
    });
    // Remembered before the heal-path create below: the duplicate-signup answer
    // must describe a membership that already existed, never the pending row
    // this very request just queued (that is a legitimate first join).
    const membershipExisted = Boolean(membership);
    if (!membership) {
      membership = await prisma.organizationMembership.create({
        data: {
          userId: user.id,
          organizationId: organization.id,
          role: 'contributor',
          status: 'pending',
          pageAccess: organization.defaultPageAccess || DEFAULT_PAGE_ACCESS,
          onboardingComplete: false,
        },
        include: { organization: { include: { themeSettings: true } } },
      });
    }
    if (membership.status === 'disabled') {
      return sendError(res, 403, 'ACCOUNT_DISABLED', 'Account access is disabled.');
    }

    // An existing, password-proven account that already belongs to this
    // workspace is a duplicate signup, not a new join. Say so plainly instead
    // of silently re-pointing the session at the workspace (or queueing a
    // second approval request for a member who is still pending). Nothing is
    // written here.
    if (existingAccount && membershipExisted) {
      return sendError(
        res,
        409,
        'ACCOUNT_ALREADY_MEMBER',
        'You already have an account in this workspace. Sign in instead.',
        {
          alreadyMember: true,
          status: membership.status,
          organizationName: organization.name || null,
        }
      );
    }

    user = await prisma.user.update({
      where: { id: user.id },
      data: {
        activeOrganizationId: organization.id,
      },
      select: USER_SELECT,
    });
    if (createdNewAccount) {
      await createWelcomeNotification(privilegedDb, {
        userId: user.id,
        organizationId: organization.id,
      }).catch(() => {});
    }
    if (membership.status === 'pending' && user.emailVerifiedAt) {
      await notifyPendingMemberApproval(privilegedDb, {
        organization,
        pendingUser: user,
      }).catch(() => {});
    }
    membership = activeMembershipFor(user) || membership;

    if (!user.emailVerifiedAt) {
      if (mailConfigured()) {
        const issued = await issueEmailVerification(prisma, user, normalizedEmail);
        if (!issued.sent && !issued.throttled) {
          if (process.env.NODE_ENV === 'production') {
            return sendError(
              res,
              503,
              'VERIFICATION_TEMPORARILY_UNAVAILABLE',
              'We could not send a verification code right now. Please try again shortly.'
            );
          }
        }
        const challenge = issueVerificationChallenge(user, {
          purpose: 'register-verify',
          organizationId: organization.id,
        });
        return res.json({
          challenge,
          organizationId: organization.id,
          verificationRequired: true,
          email: normalizedEmail,
          message: 'Verification code sent to your email.',
        });
      }

      if (process.env.NODE_ENV === 'production') {
        return sendError(
          res,
          503,
          'VERIFICATION_TEMPORARILY_UNAVAILABLE',
          'Email verification is temporarily unavailable. Please try again shortly.'
        );
      }
    }

    // Best-effort Supabase credential sync; the session is the app JWT.
    if (supabaseConfigured()) {
      await bridgeLoginToSupabase(prisma, user, password).catch(() => {});
    }
    const token = mintSessionToken(user);
    res.cookie('token', token, COOKIE_OPTS);
    res.json({
      token,
      authMode: 'app',
      user: safeUserPayload(user, { membership, organization }),
      message: membership.status === 'approved' ? 'Account ready.' : pendingAccessMessage,
    });
  } catch (error) {
    console.error('Register error:', error);
    sendError(res, 500, 'REGISTER_FAILED', 'Failed to register.');
  }
});

// Login: team code selects a private workspace.

export default router;
