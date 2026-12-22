-- Purge memberships left behind by an account erasure.
--
-- Erasure ("erase the person, keep the work") deletes every OrganizationMembership
-- row for the account and keeps the User row as a tombstone, because Problem,
-- Exam, DiscussionPost and the revision tables carry required author relations —
-- a literal row delete would destroy the team's content or fail outright.
--
-- Deleting those memberships is a best-effort step in lib/accountErasure.js: each
-- table delete is wrapped, logged and continued past, so one failure cannot abort
-- a deletion the person has already been promised. A deletion that ran before the
-- membership cleanup existed, or whose cleanup failed, therefore left the
-- membership behind — and the tombstone kept appearing in the Members table as a
-- teammate that cannot be managed: every action on it refuses with
-- ACCOUNT_ALREADY_DELETED, it still occupied a seat against the plan, and the
-- manager had no way to remove it. (GET /api/admin/users and
-- GET /api/workspace/members now filter erased accounts as well, so the row is
-- not *listed* either way; this file removes it.)
--
-- The sentinel is lib/security.js `erasedEmailFor`: `erased+<userId>@prose.invalid`,
-- written to the plaintext email column with the ciphertext and the blind index
-- cleared, so no email or HMAC lookup can ever match the row again. Such an account
-- cannot sign in and cannot be re-registered into; its membership can never become
-- live again.
--
-- Idempotent by construction — it deletes rows that can only match once, and a
-- second run matches nothing — so it is safe on every boot. Content is untouched:
-- only membership rows are deleted, and the tombstone User row stays so authored
-- work still resolves to an author.
DELETE FROM "OrganizationMembership"
WHERE "userId" IN (
  SELECT id FROM "User" WHERE email ~* '^erased\+[^@]+@prose\.invalid$'
);
