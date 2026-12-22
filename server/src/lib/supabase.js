import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY } from '../config/env.js';
import {
  emailIndex,
  getEmailAliases,
  isErasedEmail,
  normalizeEmail,
  publicEmailPlaceholder,
  readEncrypted,
} from './security.js';

// A random placeholder password for identities created outside a password
// login (middleware self-heal). The next password login syncs the real one.
const randomSecret = () => randomBytes(32).toString('base64url');

export const isPlaceholderEmail = (email) => /@prose\.local$/i.test(String(email || ''));

// Resolves the REAL email for a bridge operation. Emails are encrypted at
// rest (masked plaintext `user-<hash>@prose.local` + ciphertext column), so
// reading `user.email` directly would hand Supabase a fake address and break
// the whole bridge (lookups miss, sign-ins fail, new auth users get bogus
// emails). Decrypt via the ciphertext column, falling back to plaintext when
// the field key is not configured. A masked placeholder means the real
// address is unrecoverable here — callers must treat it as "no email" rather
// than create an auth user under a fake address.
//
// An erased account is the same case: its email is an undeliverable sentinel,
// so provisioning an identity for it would resurrect a deleted person in
// Supabase Auth (and a later sign-in could re-link the tombstone).
export const realEmailOf = (user) => {
  if (!user) return '';
  const email = readEncrypted(user, 'email', 'emailCiphertext', user.email || '');
  if (!email || email === '__encrypted__' || isPlaceholderEmail(email)) return '';
  if (isErasedEmail(email)) return '';
  return email;
};

// Null-safe Supabase access (E1 migration). Everything here returns null when
// Supabase is not configured (local dev, pre-hookup) so the app keeps working
// on legacy app JWTs. The Supabase variables in server/.env.example fill these.

export const supabaseConfigured = () => Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

// `supabaseConfigured` only proves the browser-facing pair (URL + anon key).
// Linking or administering identities additionally needs the service-role key,
// and the difference is not cosmetic: with an anon-only configuration every
// call site believed Supabase was wired, `ensureSupabaseIdentity` quietly
// returned null, and each new account stayed unbridged — which in production
// means every request rejected its token (see middleware/auth.js). Anything
// that creates or administers an auth identity must gate on this predicate.
export const supabaseBridgeConfigured = () => Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY);

// Which half of the Supabase configuration is present, for the startup check
// and diagnostics surfaces. Names only — never a value.
export const supabaseBridgeStatus = () => ({
  configured: supabaseBridgeConfigured(),
  hasUrl: Boolean(SUPABASE_URL),
  hasAnonKey: Boolean(SUPABASE_ANON_KEY),
  hasServiceRoleKey: Boolean(SUPABASE_SERVICE_ROLE_KEY),
});

export const getSupabaseAdmin = () => {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return null;
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    realtime: { createClient: false },
  });
};

// Verifies a Supabase access token (JWT issued by Supabase Auth) and returns
// the parsed user payload, or null when Supabase is unconfigured / the token
// is invalid. Uses getUser (network verify against the auth server + JWKS)
// rather than naive local decoding so revoked sessions are rejected.
export const verifySupabaseToken = async (token) => {
  if (!supabaseConfigured() || !token) return null;
  try {
    const { data, error } = await createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
      realtime: { createClient: false },
    }).auth.getUser(token);
    if (error || !data?.user) return null;
    return data.user; // { id: <auth.users uuid>, email, ... }
  } catch {
    return null;
  }
};

// Bounded page walk of the auth user list, alias-aware.
//
// supabase-js v2 (2.112 here) exposes admin.listUsers / getUserById /
// createUser but NOT getUserByEmail — the alias-aware lookup used to call it,
// so it threw "getUserByEmail is not a function" on EVERY attempt. The lookup
// then fell through to createUser, which fails with "already registered"
// whenever an identity exists, so those accounts could never be linked and
// kept a NULL supabaseUserId. GoTrue offers no by-email admin method in this
// client, so we page through the list; the cap keeps a large auth table from
// stalling a request.
const AUTH_USER_LOOKUP_MAX_PAGES = 10;
const AUTH_USER_LOOKUP_PAGE_SIZE = 1000;

const findAuthUserByEmail = async (admin, email) => {
  // Direct single-identity lookup via generateLink: avoids walking the full user
  // table, works in O(1), and succeeds even when listUsers encounters GoTrue DB errors.
  if (typeof admin.auth?.admin?.generateLink === 'function') {
    for (const candidate of getEmailAliases(email)) {
      try {
        const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
          type: 'magiclink',
          email: normalizeEmail(candidate),
        });
        if (!linkError && linkData?.user?.id) {
          return linkData.user;
        }
      } catch {}
    }
  }

  const wanted = getEmailAliases(email).map((candidate) => normalizeEmail(candidate));
  for (let page = 1; page <= AUTH_USER_LOOKUP_MAX_PAGES; page += 1) {
    let users;
    try {
      const { data, error } = await admin.auth.admin.listUsers({
        page,
        perPage: AUTH_USER_LOOKUP_PAGE_SIZE,
      });
      if (error) {
        console.warn(
          `[auth] Supabase user list failed on page ${page}: ${error?.message || error}`
        );
        return null;
      }
      users = data?.users || [];
    } catch (error) {
      console.warn(
        `[auth] Supabase user list threw on page ${page}: ${error?.message || error}`
      );
      return null;
    }
    const match = users.find((candidate) =>
      wanted.includes(normalizeEmail(candidate?.email || ''))
    );
    if (match) return match;
    if (users.length < AUTH_USER_LOOKUP_PAGE_SIZE) return null; // exhausted
  }
  return null; // capped — treat as not found rather than walking forever
};

// A createUser rejection that means "this email already has an identity".
// Those are exactly the accounts the lookup above must recover, so the caller
// re-looks-up instead of giving up and leaving the row unbridged.
const isEmailAlreadyRegisteredError = (error) => {
  if (!error) return false;
  const status = Number(error.status || error.statusCode || 0);
  if (status === 422 || status === 409) return true;
  const code = String(error.code || error.error_code || '').toLowerCase();
  if (code.includes('email_exists') || code.includes('user_already_exists') || code.includes('conflict')) return true;
  const message = String(error.message || '').toLowerCase();
  return (
    message.includes('already been registered') ||
    message.includes('already registered') ||
    message.includes('user already exists') ||
    message.includes('email exists') ||
    message.includes('email address is already registered') ||
    message.includes('duplicate key')
  );
};

export const ensureDirectDatabaseIdentity = async (prisma, email) => {
  if (!prisma || typeof prisma.$queryRaw !== 'function') return null;
  const normalized = normalizeEmail(email);
  const aliases = getEmailAliases(normalized).map((candidate) => normalizeEmail(candidate));

  // 1. Look up existing in auth.users
  for (const candidate of aliases) {
    try {
      const rows = await prisma.$queryRaw`
        SELECT id::text as id, email
        FROM auth.users
        WHERE LOWER(email) = LOWER(${candidate})
        LIMIT 1
      `;
      if (rows?.[0]?.id) {
        return { id: rows[0].id, email: rows[0].email };
      }
    } catch {
      // Table might not exist, raw queries unsupported, or prepared statement collision — continue to insert
      break;
    }
  }

  // 2. Insert into auth.users directly
  try {
    const inserted = await prisma.$queryRaw`
      INSERT INTO auth.users (
        id,
        instance_id,
        aud,
        role,
        email,
        email_confirmed_at,
        raw_app_meta_data,
        raw_user_meta_data,
        created_at,
        updated_at
      ) VALUES (
        gen_random_uuid(),
        '00000000-0000-0000-0000-000000000000'::uuid,
        'authenticated',
        'authenticated',
        ${normalized},
        NOW(),
        '{"provider":"email","providers":["email"]}'::jsonb,
        jsonb_build_object('email', ${normalized})::jsonb,
        NOW(),
        NOW()
      ) RETURNING id::text as id, email
    `;
    const authUser = inserted?.[0] || null;
    if (authUser?.id) {
      if (typeof prisma.$executeRaw === 'function') {
        await prisma.$executeRaw`
          INSERT INTO auth.identities (
            id,
            user_id,
            provider_id,
            identity_data,
            provider,
            last_sign_in_at,
            created_at,
            updated_at
          ) VALUES (
            gen_random_uuid(),
            ${authUser.id}::uuid,
            ${authUser.id}::text,
            jsonb_build_object('sub', ${authUser.id}::text, 'email', ${normalized}, 'email_verified', true, 'phone_verified', false),
            'email',
            NOW(),
            NOW(),
            NOW()
          ) ON CONFLICT DO NOTHING
        `.catch(() => {});
      }
      return authUser;
    }
  } catch (insertErr) {
    // If concurrent insert raced, re-check auth.users
    for (const candidate of aliases) {
      try {
        const rows = await prisma.$queryRaw`
          SELECT id::text as id, email
          FROM auth.users
          WHERE LOWER(email) = LOWER(${candidate})
          LIMIT 1
        `;
        if (rows?.[0]?.id) {
          return { id: rows[0].id, email: rows[0].email };
        }
      } catch {}
    }
    console.warn(`[auth] Direct auth.users insert failed for ${normalized}: ${insertErr?.message || insertErr}`);
  }

  return null;
};

// Creates a Supabase auth user for an app user (if missing) and links the
// bridge column. Used at registration so new accounts are Supabase-native
// from the start, at login for pre-migration accounts, and by the auth
// middleware as a self-heal when a valid app JWT arrives for an unbridged
// row. Returns the auth user or null on failure.
//
// `password` may be null when the caller has no plaintext credential
// (middleware repair, OTP flows); the identity is then created with a random
// secret and the next password login syncs the real one. Failures are logged
// with the reason: a silent null here is exactly what leaves a user with a
// NULL supabaseUserId and, in production, a permanent "Invalid token".
export const ensureSupabaseIdentity = async (prisma, user, password, options = {}) => {
  const admin = getSupabaseAdmin();
  const rawEmail = options.email || realEmailOf(user);
  const email = isPlaceholderEmail(rawEmail) ? '' : normalizeEmail(rawEmail);
  if (!email) {
    console.warn(
      `[auth] Supabase identity not linked for user ${user?.id || '?'}: no readable email on the account`
    );
    return null;
  }
  if (!admin && (!prisma || typeof prisma.$queryRaw !== 'function')) {
    console.warn(
      `[auth] Supabase identity not linked for user ${user?.id || '?'}: SUPABASE_SERVICE_ROLE_KEY is not configured`
    );
    return null;
  }

  let authUser = null;

  // 1. Try GoTrue Admin API when client is configured
  if (admin) {
    try {
      authUser = await findAuthUserByEmail(admin, email);
      if (!authUser) {
        let creationError = null;
        try {
          const { data, error } = await admin.auth.admin.createUser({
            email,
            password: password || randomSecret(),
            email_confirm: true,
          });
          authUser = data?.user || null;
          creationError = error || null;
          if (!authUser && error) {
            console.warn(`[auth] Supabase createUser failed for ${email}: ${error.message || error}`);
          }
        } catch (error) {
          creationError = error;
          console.warn(`[auth] Supabase createUser threw for ${email}: ${error?.message || error}`);
        }
        if (!authUser && isEmailAlreadyRegisteredError(creationError)) {
          if (typeof admin.auth?.admin?.generateLink === 'function') {
            for (const candidate of getEmailAliases(email)) {
              try {
                const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
                  type: 'magiclink',
                  email: normalizeEmail(candidate),
                });
                if (!linkError && linkData?.user?.id) {
                  authUser = linkData.user;
                  break;
                }
              } catch {}
            }
          }
          if (!authUser) {
            authUser = await findAuthUserByEmail(admin, email);
          }
          if (authUser && password && typeof admin.auth?.admin?.updateUserById === 'function') {
            admin.auth.admin
              .updateUserById(authUser.id, { password, email_confirm: true })
              .catch(() => {});
          }
        }
      }
    } catch (adminErr) {
      console.warn(`[auth] Supabase admin API error for ${email}: ${adminErr?.message || adminErr}`);
    }
  }

  // 2. Resilient fallback: direct PostgreSQL database lookup & insert
  if (!authUser && prisma && typeof prisma.$queryRaw === 'function') {
    authUser = await ensureDirectDatabaseIdentity(prisma, email);
  }

  if (!authUser) return null;

  if (user.supabaseUserId !== authUser.id) {
    try {
      await prisma.user.update({
        where: { id: user.id },
        data: { supabaseUserId: authUser.id },
      });
      user.supabaseUserId = authUser.id;
    } catch (error) {
      // Non-fatal: the email fallback in resolveSupabaseUser keeps working.
      console.warn(`[auth] Supabase bridge write failed for user ${user.id}: ${error?.message || error}`);
    }
  }
  return authUser;
};

// Mints a live Supabase session for a user WITHOUT a password — used at
// OTP-verification time (create-org challenge), where the creator has proven
// email ownership but no plaintext password exists on the verify request.
// Uses the admin generateLink magic-link flow: token_hash + verifyOtp gives a
// session without sending any email. Returns the session or null.
export const mintSupabaseSessionNoPassword = async (prisma, user) => {
  const admin = getSupabaseAdmin();
  const email = normalizeEmail(realEmailOf(user));
  if (!admin || !email) return null;
  try {
    const { data, error } = await admin.auth.admin.generateLink({
      type: 'magiclink',
      email,
      options: { redirectTo: `${(process.env.CLIENT_URL || '').replace(/\/+$/, '')}/auth/callback` },
    });
    const tokenHash = data?.properties?.token_hash || data?.properties?.hashed_token;
    if (error || !tokenHash) return null;
    const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
      realtime: { createClient: false },
    });
    const { data: sessionData, error: sessionError } = await client.auth.verifyOtp({
      token_hash: tokenHash,
      type: 'email',
    });
    if (sessionError || !sessionData?.session) return null;
    if (user.supabaseUserId !== sessionData.user?.id) {
      try {
        await prisma.user.update({
          where: { id: user.id },
          data: { supabaseUserId: sessionData.user.id },
        });
      } catch {
        // Non-fatal: the email fallback in resolveSupabaseUser keeps working.
      }
    }
    return sessionData.session;
  } catch {
    return null;
  }
};
const signInWithSupabasePassword = async (email, password) => {
  try {
    const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
      realtime: { createClient: false },
    });
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (!error && data?.session) return data.session;
  } catch {
    // A provider outage or a rejected credential is not an app-login failure.
  }
  return null;
};

export const bridgeLoginToSupabase = async (prisma, user, password) => {
  const admin = getSupabaseAdmin();
  const email = normalizeEmail(realEmailOf(user));
  if (!admin || !email) return null;

  // Already linked: the app JWT proved the account and the provider session is
  // only best-effort credential sync. Do not walk the auth directory first —
  // that generated a magic link and cost a second Supabase round trip on every
  // password login. A stale link simply returns null and the app session still
  // succeeds; password changes repair Supabase through updateSupabasePassword.
  if (user.supabaseUserId) {
    return signInWithSupabasePassword(email, password);
  }

  // Unlinked account: find the existing provider identity before creating or
  // relinking. Same lookup as ensureSupabaseIdentity — see findAuthUserByEmail
  // for why this cannot be admin.getUserByEmail (it does not exist in v2).
  let authUser = await findAuthUserByEmail(admin, email);
  if (!authUser && typeof admin.auth?.admin?.generateLink === 'function') {
    try {
      const { data: linkData } = await admin.auth.admin.generateLink({
        type: 'magiclink',
        email,
      });
      if (linkData?.user?.id) authUser = linkData.user;
    } catch {}
  }
  if (!authUser) return null;

  if (user.supabaseUserId !== authUser.id) {
    try {
      await prisma.user.update({
        where: { id: user.id },
        data: { supabaseUserId: authUser.id },
      });
      user.supabaseUserId = authUser.id;
    } catch {
      // Non-fatal: the email fallback in resolveSupabaseUser keeps working.
    }
  }

  // A rejected password is not authorization to reset it or mint a magic
  // session. Only explicit, credential/OTP-proven password-change flows sync.
  return signInWithSupabasePassword(email, password);
};

// Verifies a user's password directly against Supabase Auth, returning the Supabase user if valid.
export const verifyPasswordWithSupabase = async (email, password) => {
  if (!supabaseConfigured() || !email || !password) return null;
  try {
    const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
      realtime: { createClient: false },
    });
    const { data, error } = await client.auth.signInWithPassword({
      email: normalizeEmail(email),
      password,
    });
    if (error || !data?.user) return null;
    return data.user;
  } catch {
    return null;
  }
};

const describeSupabaseError = (error) => {
  if (!error) return 'unknown error';
  const status = error.status || error.statusCode || '';
  const code = error.code || error.error_code || '';
  const message = error.message || String(error);
  return [status, code, message].filter(Boolean).join(' ');
};

const isSamePasswordError = (error) => {
  const code = String(error?.code || error?.error_code || '').toLowerCase();
  const message = String(error?.message || '').toLowerCase();
  return (
    code === 'same_password' ||
    message.includes('different from the old password') ||
    message.includes('same password')
  );
};

const isMissingAuthUserError = (error) => {
  const status = Number(error?.status || error?.statusCode || 0);
  const code = String(error?.code || error?.error_code || '').toLowerCase();
  const message = String(error?.message || '').toLowerCase();
  return status === 404 || code.includes('user_not_found') || message.includes('user not found');
};

const isWeakPasswordError = (error) => {
  const code = String(error?.code || error?.error_code || '').toLowerCase();
  const message = String(error?.message || '').toLowerCase();
  return (
    code === 'weak_password' ||
    message.includes('weak') ||
    message.includes('easy to guess') ||
    message.includes('password should be at least')
  );
};

const updateAuthPassword = async (admin, supabaseUserId, password) => {
  try {
    const { data, error } = await admin.auth.admin.updateUserById(supabaseUserId, { password });
    return { user: data?.user || null, error: error || null };
  } catch (error) {
    return { user: null, error };
  }
};

const linkSupabaseUser = async (prisma, user, authUser) => {
  if (!user?.id || !authUser?.id) return false;
  if (user.supabaseUserId === authUser.id) return true;
  if (!prisma?.user?.update) return false;
  try {
    await prisma.user.update({
      where: { id: user.id },
      data: { supabaseUserId: authUser.id },
    });
    user.supabaseUserId = authUser.id;
    return true;
  } catch (error) {
    console.warn(`[auth] Supabase bridge write failed for user ${user.id}: ${error?.message || error}`);
    return false;
  }
};

// Updates the bridged provider password. A null result means synchronization
// failed; password-mutation callers must not commit their local change.
export const updateSupabasePassword = async (supabaseUserId, password) => {
  const admin = getSupabaseAdmin();
  if (!admin) {
    console.warn('[auth] Supabase password update skipped: SUPABASE_SERVICE_ROLE_KEY is not configured');
    return null;
  }
  if (!supabaseUserId || !password) return null;
  const { user, error } = await updateAuthPassword(admin, supabaseUserId, password);
  if (error) {
    console.warn(
      `[auth] Supabase password update failed for ${supabaseUserId}: ${describeSupabaseError(error)}`
    );
    return null;
  }
  return user;
};

// Sets the provider password for an app user and repairs a stale or missing
// bridge id by resolving the auth identity through the account email. Password
// reset already proved mailbox ownership, so this is the one place allowed to
// relink and set the provider credential. Returns { user, reason } so callers
// can distinguish a weak password from a provider outage.
export const syncSupabasePassword = async (prisma, user, password, options = {}) => {
  const admin = getSupabaseAdmin();
  if (!admin) {
    console.warn(
      `[auth] Supabase password not synced for user ${user?.id || '?'}: SUPABASE_SERVICE_ROLE_KEY is not configured`
    );
    return { user: null, reason: 'not_configured' };
  }
  if (!password) return { user: null, reason: 'missing_password' };

  let lastError = null;
  if (user?.supabaseUserId) {
    const { user: updated, error } = await updateAuthPassword(admin, user.supabaseUserId, password);
    if (updated) return { user: updated, reason: null };
    if (isSamePasswordError(error)) {
      return { user: { id: user.supabaseUserId }, reason: null };
    }
    lastError = error;
    console.warn(
      `[auth] Supabase password update failed for user ${user.id} (${user.supabaseUserId}): ${describeSupabaseError(error)}`
    );
    if (!isMissingAuthUserError(error)) {
      return { user: null, reason: isWeakPasswordError(error) ? 'weak_password' : 'update_failed' };
    }
  }

  const rawEmail = options.email || realEmailOf(user);
  const email = isPlaceholderEmail(rawEmail) ? '' : normalizeEmail(rawEmail);
  if (!email) {
    console.warn(`[auth] Supabase password not synced for user ${user?.id || '?'}: no readable email`);
    return { user: null, reason: 'missing_email' };
  }

  let authUser = await findAuthUserByEmail(admin, email);
  if (!authUser) {
    try {
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });
      if (data?.user) {
        authUser = data.user;
      } else {
        lastError = error;
        if (isEmailAlreadyRegisteredError(error)) {
          authUser = await findAuthUserByEmail(admin, email);
        }
      }
    } catch (error) {
      lastError = error;
      if (isEmailAlreadyRegisteredError(error)) {
        authUser = await findAuthUserByEmail(admin, email);
      }
    }
    if (!authUser) {
      console.warn(
        `[auth] Supabase password sync could not create identity for ${email}: ${describeSupabaseError(lastError)}`
      );
      return { user: null, reason: isWeakPasswordError(lastError) ? 'weak_password' : 'update_failed' };
    }
    if (!(await linkSupabaseUser(prisma, user, authUser))) {
      return { user: null, reason: 'link_failed' };
    }
    return { user: authUser, reason: null };
  }

  const { user: updated, error } = await updateAuthPassword(admin, authUser.id, password);
  if (!updated && !isSamePasswordError(error)) {
    console.warn(
      `[auth] Supabase password sync failed for ${email} (${authUser.id}): ${describeSupabaseError(error)}`
    );
    return { user: null, reason: isWeakPasswordError(error) ? 'weak_password' : 'update_failed' };
  }
  if (!(await linkSupabaseUser(prisma, user, authUser))) {
    return { user: null, reason: 'link_failed' };
  }
  return { user: authUser, reason: null };
};

// Updates the Supabase auth email for a bridged user. Best-effort and
// non-fatal: the app DB (encrypted email + blind index) stays the source of
// truth, so a Supabase failure never corrupts login. Mirrors
// updateSupabasePassword so the Settings change-email flow can't silently
// drift the two credentials apart.
export const updateSupabaseEmail = async (supabaseUserId, email) => {
  const admin = getSupabaseAdmin();
  if (!admin || !supabaseUserId || !email) return null;
  try {
    const { data, error } = await admin.auth.admin.updateUserById(supabaseUserId, {
      email: normalizeEmail(email),
      email_confirm: true,
    });
    if (error) return null;
    return data?.user || null;
  } catch {
    return null;
  }
};

// Initiates a Supabase password-recovery flow for a legacy user who has no
// Supabase identity yet (forced reset). Returns the recovery action link (the
// app has no SMTP provider; the HOOKUP doc wires Supabase email). Null when
// Supabase is unconfigured or the link could not be generated.
export const initiateSupabasePasswordReset = async (email) => {
  const admin = getSupabaseAdmin();
  if (!admin || !email) return null;
  try {
    const { data, error } = await admin.auth.admin.generateLink({
      type: 'recovery',
      email: normalizeEmail(email),
    });
    if (error) return null;
    return data?.properties?.action_link || null;
  } catch {
    return null;
  }
};

// Sends a real password-recovery email through Supabase (OTP-style reset).
// This is the fast path for /forgot-password: Supabase emails the reset link
// when its SMTP provider is configured, so users recover their own password
// without a manager. Returns true when Supabase accepted the send, false when
// unconfigured / rate-limited / no such user — callers fall back to the
// manager support-ticket flow on false.
export const sendSupabasePasswordResetEmail = async (email, redirectTo) => {
  if (!supabaseConfigured() || !email) return false;
  try {
    const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
      realtime: { createClient: false },
    });
    const { error } = await client.auth.resetPasswordForEmail(normalizeEmail(email), {
      redirectTo: redirectTo || undefined,
    });
    return !error;
  } catch {
    return false;
  }
};

// Resolves a Supabase auth.users identity to our app User id through the
// bridge columns, falling back to the blind-indexed email lookup used by the
// legacy auth flow. Returns null when no app user maps to this identity.
export const resolveSupabaseUser = async (prisma, supabaseUser) => {
  if (!supabaseUser?.id) return null;
  const byBridge = await prisma.user.findUnique({
    where: { supabaseUserId: supabaseUser.id },
    select: { id: true },
  });
  if (byBridge) return byBridge.id;

  const email = supabaseUser.email || supabaseUser.user_metadata?.email;
  if (email) {
    const hash = emailIndex(email);
    const byEmail = await prisma.user.findFirst({
      where: { OR: [{ emailHash: hash }, { email }, { email: publicEmailPlaceholder(email) }] },
      select: { id: true },
    });
    if (byEmail) {
      // Persist the bridge mapping so the next request is a single indexed lookup.
      try {
        await prisma.user.update({ where: { id: byEmail.id }, data: { supabaseUserId: supabaseUser.id } });
      } catch {
        // Non-fatal: email fallback keeps working if the write races.
      }
      return byEmail.id;
    }
  }
  return null;
};
