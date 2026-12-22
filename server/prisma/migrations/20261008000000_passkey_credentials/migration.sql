-- Passkey (WebAuthn) credentials for express device login.
--
-- One row per enrolled authenticator: credential ID (unique), public key
-- (base64url COSE key — nothing biometric ever reaches the server), an
-- auto-derived device label, and a last-used timestamp. Cap of 5 per user
-- (oldest evicted on enroll past cap); see server/src/lib/passkey.js.
--
-- Served only through the authenticated /api/auth/passkey routes, never
-- PostgREST — the RLS policy below denies reads outside the owning user.
-- The Prisma service connection bypasses RLS, so the app is unaffected by
-- its own reads/writes; the policies constrain every other surface
-- (PostgREST/anon, direct SQL sessions).
--
-- Idempotent: db-setup.js re-runs every file on each deploy/boot.

CREATE TABLE IF NOT EXISTS "PasskeyCredential" (
  "id"           TEXT NOT NULL,
  "userId"       TEXT NOT NULL,
  "credentialId" TEXT NOT NULL,
  "publicKey"    TEXT NOT NULL,
  "deviceLabel"  TEXT NOT NULL,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastUsedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PasskeyCredential_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PasskeyCredential_credentialId_key" UNIQUE ("credentialId")
);

CREATE INDEX IF NOT EXISTS "PasskeyCredential_userId_idx"
  ON "PasskeyCredential"("userId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PasskeyCredential_userId_fkey') THEN
    ALTER TABLE "PasskeyCredential"
      ADD CONSTRAINT "PasskeyCredential_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "PasskeyCredential" ENABLE ROW LEVEL SECURITY;

-- Passkeys are strictly per-user (never shared across an org), so every
-- policy is owner-only plus the global-admin escape hatch.
DROP POLICY IF EXISTS "passkeycredential_select" ON "PasskeyCredential";
CREATE POLICY "passkeycredential_select" ON "PasskeyCredential"
  FOR SELECT USING (
    app_current_user_id() = "userId"
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "passkeycredential_insert" ON "PasskeyCredential";
CREATE POLICY "passkeycredential_insert" ON "PasskeyCredential"
  FOR INSERT WITH CHECK (
    app_current_user_id() = "userId"
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "passkeycredential_update" ON "PasskeyCredential";
CREATE POLICY "passkeycredential_update" ON "PasskeyCredential"
  FOR UPDATE USING (
    app_current_user_id() = "userId"
    OR app_is_global_admin()
  )
  WITH CHECK (
    app_current_user_id() = "userId"
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "passkeycredential_delete" ON "PasskeyCredential";
CREATE POLICY "passkeycredential_delete" ON "PasskeyCredential"
  FOR DELETE USING (
    app_current_user_id() = "userId"
    OR app_is_global_admin()
  );
