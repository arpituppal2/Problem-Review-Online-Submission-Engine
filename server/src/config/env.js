import dotenv from 'dotenv';

dotenv.config();

// Central config — all org-specific values come from Railway environment variables.
// Set these in your Railway service's Variables tab.

export const ALLOWED_EMAIL_DOMAIN = process.env.ALLOWED_EMAIL_DOMAIN || null; // e.g. "uni.edu"

export const ADMIN_EMAILS = process.env.ADMIN_EMAILS
  ? process.env.ADMIN_EMAILS.split(',')
      .map((e) => e.trim())
      .filter(Boolean)
  : [];

// SECURITY: no default owner emails. The old hardcoded list meant any deploy
// without the env var silently trusted those two addresses. Now empty by
// default — the owner panel is unreachable until PROSE_OWNER_EMAILS is set.
export const PROSE_OWNER_EMAILS = process.env.PROSE_OWNER_EMAILS
  ? process.env.PROSE_OWNER_EMAILS.split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean)
  : [];

// SECURITY: no owner code exists in source, period. The value comes only from
// the environment. Unset → the owner-code door is disabled (fails closed) with
// a startup warning; set it in Railway (prod) or server/.env (dev).
export const PROSE_OWNER_TOURNAMENT_CODE = process.env.PROSE_OWNER_TOURNAMENT_CODE || '';
if (!PROSE_OWNER_TOURNAMENT_CODE) {
  console.warn(
    '[SECURITY] PROSE_OWNER_TOURNAMENT_CODE is not set — owner-panel code login is DISABLED. ' +
      'Set it in the environment to restore owner access.'
  );
}

export const PROSE_SETUP_CONTACT_EMAIL = process.env.PROSE_SETUP_CONTACT_EMAIL || '';

export const PROSE_FIELD_ENCRYPTION_KEY = process.env.PROSE_FIELD_ENCRYPTION_KEY || '';

export const PROSE_EMAIL_INDEX_KEY = process.env.PROSE_EMAIL_INDEX_KEY || '';

export const PROSE_TOURNAMENT_CODE_KEY = process.env.PROSE_TOURNAMENT_CODE_KEY || '';

export const PROSE_PASSWORD_PEPPER = process.env.PROSE_PASSWORD_PEPPER || '';

export const GUEST_EMAIL = process.env.GUEST_EMAIL || null; // e.g. "guest@yourdomain.edu"

export const TOPICS = process.env.TOPICS
  ? process.env.TOPICS.split(',')
      .map((t) => t.trim())
      .filter(Boolean)
  : ['Writing', 'Design', 'Engineering', 'Strategy', 'Operations', 'Research'];

// --- Supabase (E1 migration) ---
// Empty in dev until a Supabase project is hooked up; the auth bridge (E1)
// falls back to the legacy JWT path when these are absent.
export const SUPABASE_URL = process.env.SUPABASE_URL || '';
export const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || '';
export const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

// A half-configured Supabase is worse than an unconfigured one:
// supabaseConfigured() only needs the URL + anon key, but linking identities
// (and therefore authenticating unbridged accounts in production) additionally
// requires the service-role key. Without it the bridge fails silently and
// users see "Invalid token" — so fail loudly at boot instead.
if (SUPABASE_URL && SUPABASE_ANON_KEY && !SUPABASE_SERVICE_ROLE_KEY) {
  console.error(
    '[AUTH] SUPABASE_URL/SUPABASE_ANON_KEY are set but SUPABASE_SERVICE_ROLE_KEY is missing — ' +
      'Supabase identity linking is disabled, and production requests from unbridged accounts will be rejected with "Invalid token".'
  );
}

// Resend transactional email (message notifications, account verification).
// No key => all sends no-op gracefully so flows keep working pre-hookup.
export const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
export const RESEND_FROM = process.env.RESEND_FROM || 'PROSE <onboarding@resend.dev>';
